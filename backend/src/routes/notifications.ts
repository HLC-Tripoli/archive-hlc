import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { ApiError } from '../lib/errors.js';
import { isUuid } from '../lib/validation.js';
import type { AuthGuards } from '../plugins/auth.js';
import { writeAudit } from '../services/audit.js';
import {
  clearAllNotifications,
  createBroadcast,
  deleteBroadcast,
  deleteBroadcastsBatch,
  deleteNotification,
  dismissPopupNotification,
  getUnreadCount,
  listBroadcastTargets,
  listBroadcasts,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type BroadcastAudience,
} from '../services/notifications.js';

export interface NotificationRoutesDeps {
  pool: Pool;
  guards: AuthGuards;
}

export function registerNotificationRoutes(
  app: FastifyInstance,
  deps: NotificationRoutesDeps,
): void {
  const { pool, guards } = deps;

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
            body: { type: 'string', minLength: 1, maxLength: 4000 },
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
      };
      const title = body.title.trim();
      const messageBody = body.body.trim();
      if (!title || !messageBody) {
        throw ApiError.badRequest('missing_fields', 'عنوان الإشعار ونص الرسالة مطلوبان.');
      }
      const departmentIds = Array.from(new Set(body.departmentIds ?? []));
      const userIds = Array.from(new Set(body.userIds ?? []));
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
