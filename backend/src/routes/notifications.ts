import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import sharp from 'sharp';
import type { AppConfig } from '../config.js';
import { ApiError } from '../lib/errors.js';
import { isUuid } from '../lib/validation.js';
import type { AuthGuards } from '../plugins/auth.js';
import { writeAudit } from '../services/audit.js';
import {
  clearAllNotifications,
  createBroadcast,
  createBroadcastAttachmentDraft,
  deleteBroadcast,
  deleteBroadcastsBatch,
  deleteDraftBroadcastAttachment,
  deleteNotification,
  dismissPopupNotification,
  getBroadcastAttachmentForUser,
  getUnreadCount,
  listBroadcastTargets,
  listBroadcasts,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type BroadcastAudience,
} from '../services/notifications.js';
import type { StorageProvider } from '../services/storage/types.js';

export interface NotificationRoutesDeps {
  pool: Pool;
  guards: AuthGuards;
  storage: StorageProvider;
  config: AppConfig;
}

const ALLOWED_BROADCAST_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function resolveImageExtension(mime: string, filename: string): string {
  const ext = path.extname(filename).toLowerCase().replace('.', '');
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  return 'jpg';
}

async function readLimitedImageBuffer(
  stream: NodeJS.ReadableStream,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      if (typeof (stream as { resume?: () => void }).resume === 'function') {
        (stream as { resume: () => void }).resume();
      }
      throw ApiError.badRequest('file_too_large', 'حجم الصورة يتجاوز الحد الأقصى المسموح.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, totalBytes);
}

export function registerNotificationRoutes(
  app: FastifyInstance,
  deps: NotificationRoutesDeps,
): void {
  const { pool, guards, storage, config } = deps;

  // استرجاع إشعارات المستخدم الحالي مع إجمالي غير المقروء
  app.get(
    '/notifications',
    { preHandler: guards.requireAuth },
    async (request) => {
      const user = request.authUser!;
      const query = request.query as {
        limit?: string;
        offset?: string;
        unreadOnly?: string;
      };

      const limit = query.limit ? parseInt(query.limit, 10) : 20;
      const offset = query.offset ? parseInt(query.offset, 10) : 0;
      const unreadOnly = query.unreadOnly === 'true' || query.unreadOnly === '1';

      const result = await listUserNotifications(pool, user.id, {
        limit,
        offset,
        unreadOnly,
      });

      return result;
    },
  );

  // استرجاع عدد الإشعارات غير المقروءة فقط (فحص سريع وخفيف للمتصفح)
  app.get(
    '/notifications/unread-count',
    { preHandler: guards.requireAuth },
    async (request) => {
      const user = request.authUser!;
      const unreadCount = await getUnreadCount(pool, user.id);
      return { unreadCount };
    },
  );

  // تحديد إشعار معين كمقروء
  app.patch(
    '/notifications/:id/read',
    { preHandler: guards.requireAuth },
    async (request) => {
      const user = request.authUser!;
      const { id } = request.params as { id: string };

      if (!isUuid(id)) {
        throw new ApiError(400, 'invalid_id', 'معرف الإشعار غير صحيح');
      }

      const updated = await markNotificationRead(pool, user.id, id);
      if (!updated) {
        throw new ApiError(404, 'not_found', 'الإشعار غير موجود');
      }

      const unreadCount = await getUnreadCount(pool, user.id);
      return { success: true, unreadCount };
    },
  );

  // تحديد كافة الإشعارات كمقروءة للمستخدم الحالي
  app.post(
    '/notifications/read-all',
    { preHandler: guards.requireAuth },
    async (request) => {
      const user = request.authUser!;
      const markedCount = await markAllNotificationsRead(pool, user.id);
      return { success: true, markedCount, unreadCount: 0 };
    },
  );

  // حذف إشعار معين للمستخدم الحالي
  app.delete(
    '/notifications/:id',
    { preHandler: guards.requireAuth },
    async (request) => {
      const user = request.authUser!;
      const { id } = request.params as { id: string };

      if (!isUuid(id)) {
        throw new ApiError(400, 'invalid_id', 'معرف الإشعار غير صحيح');
      }

      const deleted = await deleteNotification(pool, user.id, id);
      if (!deleted) {
        throw new ApiError(404, 'not_found', 'الإشعار غير موجود');
      }

      const unreadCount = await getUnreadCount(pool, user.id);
      return { success: true, unreadCount };
    },
  );

  // مسح كافة إشعارات المستخدم الحالي
  app.delete(
    '/notifications',
    { preHandler: guards.requireAuth },
    async (request) => {
      const user = request.authUser!;
      const deletedCount = await clearAllNotifications(pool, user.id);
      return { success: true, deletedCount, unreadCount: 0 };
    },
  );

  // إغلاق/تجاهل إعلان منبثق كبير للمستخدم الحالي وتحديده كمقروء
  app.post(
    '/notifications/:id/dismiss-popup',
    { preHandler: guards.requireAuth },
    async (request) => {
      const user = request.authUser!;
      const { id } = request.params as { id: string };
      if (!isUuid(id)) {
        throw ApiError.badRequest('invalid_id', 'معرف الإشعار غير صحيح');
      }
      const ok = await dismissPopupNotification(pool, user.id, id);
      if (!ok) {
        throw ApiError.notFound('الإشعار غير موجود');
      }
      const unreadCount = await getUnreadCount(pool, user.id);
      return { success: true, unreadCount };
    },
  );

  // --- إدارة الإشعارات الجماعية (للمدير فقط) ---

  app.get(
    '/notifications/broadcast-targets',
    { preHandler: guards.requireAdmin },
    async (request) => {
      return listBroadcastTargets(pool, request.authUser!.id);
    },
  );

  app.post(
    '/notifications/broadcast-images',
    { preHandler: guards.requireAdmin },
    async (request, reply) => {
      const part = await request.file();
      if (!part) {
        throw ApiError.badRequest('missing_file', 'يرجى اختيار صورة لرفعها.');
      }
      const mime = (part.mimetype || '').toLowerCase();
      if (!ALLOWED_BROADCAST_IMAGE_MIMES.has(mime)) {
        part.file.resume();
        throw ApiError.badRequest('invalid_file_type', 'يُسمح فقط برفع الصور (PNG, JPG, WebP, GIF).');
      }
      const maxBytes = Math.min(config.uploadMaxMb, 20) * 1024 * 1024;
      const buffer = await readLimitedImageBuffer(part.file, maxBytes);
      if (buffer.length === 0) {
        throw ApiError.badRequest('empty_file', 'ملف الصورة فارغ.');
      }
      try {
        const meta = await sharp(buffer, { limitInputPixels: 268402689, failOn: 'error' }).metadata();
        if (!meta.format || !['jpeg', 'png', 'webp', 'gif'].includes(meta.format)) {
          throw ApiError.badRequest('invalid_file_type', 'نوع الصورة غير مدعوم أو تالف.');
        }
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw ApiError.badRequest('invalid_file_type', 'ملف الصورة غير صالح أو تالف.');
      }
      const id = randomUUID();
      const originalName = (part.filename || `image.${resolveImageExtension(mime, '')}`).slice(0, 200);
      const ext = resolveImageExtension(mime, originalName);
      const storageKey = `broadcasts/${id}.${ext}`;
      await storage.putObject(storageKey, buffer, { contentType: mime });
      const record = await createBroadcastAttachmentDraft(pool, {
        id,
        originalName,
        mimeType: mime,
        sizeBytes: buffer.length,
        storageKey,
        uploadedBy: request.authUser!.id,
      });
      reply.code(201);
      return record;
    },
  );

  app.get(
    '/notifications/broadcast-images/:id',
    { preHandler: guards.requireAuth },
    async (request, reply) => {
      const user = request.authUser!;
      const { id } = request.params as { id: string };
      if (!isUuid(id)) {
        throw ApiError.badRequest('invalid_id', 'معرّف الصورة غير صالح.');
      }
      const record = await getBroadcastAttachmentForUser(pool, id, user.id, user.role === 'admin');
      if (!record) {
        throw ApiError.notFound('الصورة غير موجودة.');
      }
      const obj = await storage.getObject(record.storageKey);
      reply.header('Content-Type', record.mimeType);
      reply.header('Content-Disposition', 'inline');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Cache-Control', 'private, max-age=86400');
      return reply.send(obj.body);
    },
  );

  app.delete(
    '/notifications/broadcast-images/:id',
    { preHandler: guards.requireAdmin },
    async (request) => {
      const { id } = request.params as { id: string };
      if (!isUuid(id)) {
        throw ApiError.badRequest('invalid_id', 'معرّف الصورة غير صالح.');
      }
      const result = await deleteDraftBroadcastAttachment(pool, id);
      if (!result.deleted) {
        throw ApiError.notFound('الصورة غير موجودة أو مرتبطة بإشعار مرسل.');
      }
      if (result.storageKey) {
        await storage.deleteObject(result.storageKey).catch(() => {});
      }
      return { success: true };
    },
  );

  app.get(
    '/notifications/broadcasts',
    {
      preHandler: guards.requireAdmin,
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            q: { type: 'string', maxLength: 200 },
            page: { type: 'integer', minimum: 1, default: 1 },
            pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
          },
        },
      },
    },
    async (request) => {
      const query = request.query as { q?: string; page?: number; pageSize?: number };
      return listBroadcasts(pool, {
        q: query.q,
        page: query.page,
        pageSize: query.pageSize,
      });
    },
  );

  app.post(
    '/notifications/broadcasts',
    {
      preHandler: guards.requireAdmin,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['title', 'body', 'audience'],
          properties: {
            title: { type: 'string', minLength: 1, maxLength: 255 },
            body: { type: 'string', minLength: 1, maxLength: 20000 },
            audience: {
              type: 'string',
              enum: ['all', 'employees', 'admins', 'departments', 'users'],
            },
            isPopup: { type: 'boolean', default: false },
            departmentIds: {
              type: 'array',
              maxItems: 100,
              items: { type: 'string', format: 'uuid' },
            },
            userIds: {
              type: 'array',
              maxItems: 500,
              items: { type: 'string', format: 'uuid' },
            },
            attachmentIds: {
              type: 'array',
              maxItems: 50,
              items: { type: 'string', format: 'uuid' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const user = request.authUser!;
      const body = request.body as {
        title: string;
        body: string;
        audience: BroadcastAudience;
        isPopup?: boolean;
        departmentIds?: string[];
        userIds?: string[];
        attachmentIds?: string[];
      };
      const title = body.title.trim();
      const messageBody = body.body.trim();
      if (!title || !messageBody) {
        throw ApiError.badRequest('missing_fields', 'عنوان الإشعار ونص الرسالة مطلوبان.');
      }
      const departmentIds = Array.from(new Set(body.departmentIds ?? []));
      const userIds = Array.from(new Set(body.userIds ?? []));
      const attachmentIds = Array.from(new Set(body.attachmentIds ?? []));
      if (
        (body.audience === 'departments' || body.audience === 'users') &&
        departmentIds.length === 0 &&
        userIds.length === 0
      ) {
        throw ApiError.badRequest(
          'missing_targets',
          'يرجى اختيار إدارة واحدة أو مستخدم واحد على الأقل لإرسال الإشعار.',
        );
      }

      const created = await createBroadcast(pool, {
        title,
        body: messageBody,
        audience: body.audience,
        isPopup: Boolean(body.isPopup),
        departmentIds,
        userIds,
        attachmentIds,
        actorUserId: user.id,
      });

      await writeAudit(
        pool,
        {
          actorUserId: user.id,
          actorUsername: user.username,
          action: 'notification.broadcast_sent',
          entityType: 'notification_broadcast',
          entityId: created.id,
          details: {
            title: created.title,
            audience: created.audience,
            isPopup: created.isPopup,
            targetDepartmentCount: created.targetDepartmentIds.length,
            targetUserCount: created.targetUserIds.length,
            recipientCount: created.recipientCount,
          },
        },
        {
          ip: request.ip,
          userAgent: (request.headers['user-agent'] ?? '') || null,
        },
      );

      reply.code(201);
      return created;
    },
  );

  app.post(
    '/notifications/broadcasts/batch-delete',
    {
      preHandler: guards.requireAdmin,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['ids'],
          properties: {
            ids: {
              type: 'array',
              minItems: 1,
              maxItems: 200,
              items: { type: 'string', format: 'uuid' },
            },
          },
        },
      },
    },
    async (request) => {
      const user = request.authUser!;
      const { ids } = request.body as { ids: string[] };
      const uniqueIds = Array.from(new Set(ids));
      const result = await deleteBroadcastsBatch(pool, uniqueIds);
      for (const key of result.storageKeys) {
        await storage.deleteObject(key).catch(() => {});
      }

      if (result.deletedCount > 0) {
        await writeAudit(
          pool,
          {
            actorUserId: user.id,
            actorUsername: user.username,
            action: 'notification.broadcast_batch_deleted',
            entityType: 'notification_broadcast',
            details: {
              deletedCount: result.deletedCount,
              titles: result.titles.slice(0, 10),
            },
          },
          {
            ip: request.ip,
            userAgent: (request.headers['user-agent'] ?? '') || null,
          },
        );
      }

      return { success: true, deletedCount: result.deletedCount };
    },
  );

  app.delete(
    '/notifications/broadcasts/:id',
    { preHandler: guards.requireAdmin },
    async (request) => {
      const user = request.authUser!;
      const { id } = request.params as { id: string };
      if (!isUuid(id)) {
        throw ApiError.badRequest('invalid_id', 'معرف الإشعار غير صحيح');
      }

      const result = await deleteBroadcast(pool, id);
      if (!result.deleted) {
        throw ApiError.notFound('الإشعار غير موجود');
      }
      for (const key of result.storageKeys) {
        await storage.deleteObject(key).catch(() => {});
      }

      await writeAudit(
        pool,
        {
          actorUserId: user.id,
          actorUsername: user.username,
          action: 'notification.broadcast_deleted',
          entityType: 'notification_broadcast',
          entityId: id,
          details: {
            title: result.title,
            recipientCount: result.recipientCount,
          },
        },
        {
          ip: request.ip,
          userAgent: (request.headers['user-agent'] ?? '') || null,
        },
      );

      return { success: true };
    },
  );
}
