import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { isValidIsoDate } from '../lib/dates.js';
import { ApiError } from '../lib/errors.js';
import { containsPattern } from '../lib/sql.js';
import { isUuid } from '../lib/validation.js';
import type { AuthGuards } from '../plugins/auth.js';

export interface AuditRoutesDeps {
  pool: Pool;
  guards: AuthGuards;
}

interface AuditRow {
  id: string;
  actor_user_id: string | null;
  actor_username: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  details: unknown;
  document_reference: string | null;
  document_title: string | null;
  department_name: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: Date;
  total_count?: number;
}

interface AuditQuery {
  q?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  actorUserId?: string;
  dateFrom?: string;
  dateTo?: string;
  page: number;
  pageSize: number;
}

const AUDIT_ACTION_KEYWORDS: Record<string, string> = {
  'auth.login.success': 'تسجيل دخول ناجح إلى النظام login success',
  'auth.login.failed': 'محاولة تسجيل دخول فاشلة login failed',
  'auth.logout': 'تسجيل الخروج من النظام logout',
  'auth.password.changed': 'تغيير كلمة المرور password changed',
  'document.created': 'تسجيل معاملة جديدة document created',
  'document.updated': 'تعديل بيانات المعاملة تعديل معاملة document updated',
  'document.edit_restored': 'استعادة تعديل سابق استعادة نسخة تعديل document edit restored',
  'document.linked': 'ربط معاملة الدورة المستندية document linked',
  'document.unlinked': 'فصل ربط الدورة المستندية document unlinked',
  'file_type.batch_updated': 'تحديث صيغ الملفات المسموحة file types batch',
  'document.deleted': 'حذف المعاملة سلة المحذوفات حذف معاملة document deleted',
  'document.restored': 'استعادة المعاملة من سلة المحذوفات document restored',
  'document.purged': 'حذف نهائي للمعاملة purge',
  'document.purged_all': 'تفريغ سلة المحذوفات حذف جميع المعاملات purge all',
  'file.uploaded': 'رفع ملف مرفق جديد مرفق file uploaded',
  'file.downloaded': 'تنزيل ملف مرفق file downloaded',
  'file.viewed': 'عرض أو معاينة ملف مرفق file viewed',
  'file.deleted': 'حذف ملف مرفق file deleted',
  'file.archived': 'أرشفة نسخة سابقة مرفق file archived',
  'file.replaced': 'استبدال ملف مرفق file replaced',
  'file.restored': 'استعادة نسخة سابقة مرفق file restored',
  'file.purged': 'حذف مرفق نهائياً file purged',
  'user.created': 'إنشاء حساب مستخدم user created',
  'user.updated': 'تعديل بيانات المستخدم user updated',
  'user.password_reset': 'إعادة تعيين كلمة المرور للمستخدم password reset',
  'department.created': 'إضافة إدارة أو قسم department created',
  'department.updated': 'تعديل إدارة أو قسم صلاحيات department updated',
  'department.deleted': 'حذف إدارة أو قسم department deleted',
  'setting.updated': 'تحديث إعدادات المنظومة setting updated',
  'ticket.created': 'فتح تذكرة دعم فني ticket created',
  'ticket.status_updated': 'تحديث حالة تذكرة الدعم ticket status',
  'ticket.message_added': 'إضافة رد تذكرة دعم ticket message',
  'notification.broadcast_sent': 'إرسال إشعار جماعي broadcast notification sent',
  'notification.broadcast_deleted': 'حذف إشعار جماعي broadcast notification deleted',
  'notification.broadcast_batch_deleted': 'حذف جماعي للإشعارات broadcast batch delete',
};

function matchingAuditActions(search: string): string[] {
  const needle = search.toLowerCase();
  const matched: string[] = [];
  for (const [action, label] of Object.entries(AUDIT_ACTION_KEYWORDS)) {
    if (action.toLowerCase().includes(needle) || label.toLowerCase().includes(needle)) {
      matched.push(action);
    }
  }
  return matched;
}

const AUDIT_FROM_JOIN = `
  FROM audit_log a
  LEFT JOIN documents doc
    ON doc.id = CASE
      WHEN a.entity_type = 'document'
        AND a.entity_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN a.entity_id::uuid
      WHEN a.entity_type = 'document_file'
        AND (a.details->>'documentId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (a.details->>'documentId')::uuid
      ELSE NULL
    END
  LEFT JOIN departments dep
    ON dep.id = CASE
      WHEN a.entity_type = 'department'
        AND a.entity_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN a.entity_id::uuid
      ELSE NULL
    END`;

export function registerAuditRoutes(app: FastifyInstance, deps: AuditRoutesDeps): void {
  const { pool, guards } = deps;

  app.get(
    '/audit',
    {
      preHandler: guards.requireAdmin,
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            q: { type: 'string', maxLength: 200 },
            action: { type: 'string', maxLength: 100 },
            entityType: { type: 'string', maxLength: 50 },
            entityId: { type: 'string', maxLength: 100 },
            actorUserId: { type: 'string', maxLength: 64 },
            dateFrom: { type: 'string', maxLength: 10 },
            dateTo: { type: 'string', maxLength: 10 },
            page: { type: 'integer', minimum: 1, default: 1 },
            pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          },
        },
      },
    },
    async (request) => {
      const query = request.query as AuditQuery;
      if (query.dateFrom && !isValidIsoDate(query.dateFrom)) {
        throw ApiError.badRequest('invalid_date_from', 'تاريخ البداية غير صالح.');
      }
      if (query.dateTo && !isValidIsoDate(query.dateTo)) {
        throw ApiError.badRequest('invalid_date_to', 'تاريخ النهاية غير صالح.');
      }
      if (query.actorUserId && !isUuid(query.actorUserId)) {
        throw ApiError.badRequest('invalid_actor', 'معرّف المستخدم غير صالح.');
      }

      const conditions: string[] = [];
      const params: unknown[] = [];
      const addParam = (value: unknown): string => {
        params.push(value);
        return `$${params.length}`;
      };
      const q = (query.q ?? '').trim();
      if (q) {
        const pattern = addParam(containsPattern(q));
        const actionMatches = matchingAuditActions(q);
        const searchOrParts = [
          `coalesce(a.actor_username, '') ILIKE ${pattern} ESCAPE '\\'`,
          `a.action ILIKE ${pattern} ESCAPE '\\'`,
          `coalesce(a.entity_type, '') ILIKE ${pattern} ESCAPE '\\'`,
          `coalesce(a.ip, '') ILIKE ${pattern} ESCAPE '\\'`,
          `coalesce(a.details::text, '') ILIKE ${pattern} ESCAPE '\\'`,
          `coalesce(doc.reference, '') ILIKE ${pattern} ESCAPE '\\'`,
          `coalesce(doc.title, '') ILIKE ${pattern} ESCAPE '\\'`,
          `coalesce(dep.name, '') ILIKE ${pattern} ESCAPE '\\'`,
        ];
        if (actionMatches.length > 0) {
          searchOrParts.push(`a.action = ANY(${addParam(actionMatches)})`);
        }
        conditions.push(`(${searchOrParts.join(' OR ')})`);
      }
      if (query.action) conditions.push(`a.action = ${addParam(query.action)}`);
      if (query.entityType) conditions.push(`a.entity_type = ${addParam(query.entityType)}`);
      if (query.entityId) conditions.push(`a.entity_id = ${addParam(query.entityId)}`);
      if (query.actorUserId) conditions.push(`a.actor_user_id = ${addParam(query.actorUserId)}`);
      if (query.dateFrom) conditions.push(`a.created_at >= ${addParam(query.dateFrom)}::date`);
      if (query.dateTo) conditions.push(`a.created_at < (${addParam(query.dateTo)}::date + interval '1 day')`);

      const whereParams = params.slice();
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const limit = addParam(query.pageSize);
      const offset = addParam((query.page - 1) * query.pageSize);

      const [countResult, rowsResult] = await Promise.all([
        pool.query<{ total: number }>(`SELECT count(*)::int AS total ${AUDIT_FROM_JOIN} ${where}`, whereParams),
        pool.query<AuditRow>(
          `SELECT a.id, a.actor_user_id, a.actor_username, a.action, a.entity_type, a.entity_id,
                  a.details, doc.reference AS document_reference, doc.title AS document_title,
                  dep.name AS department_name, a.ip, a.user_agent, a.created_at
             ${AUDIT_FROM_JOIN}
             ${where}
            ORDER BY a.created_at DESC, a.id DESC
            LIMIT ${limit} OFFSET ${offset}`,
          params,
        ),
      ]);

      const rows = rowsResult.rows;
      const total = countResult.rows[0]?.total ?? 0;

      return {
        items: rows.map((row) => ({
          id: row.id,
          actorUserId: row.actor_user_id,
          actorUsername: row.actor_username,
          action: row.action,
          entityType: row.entity_type,
          entityId: row.entity_id,
          details: row.details,
          documentReference: row.document_reference,
          documentTitle: row.document_title,
          departmentName: row.department_name,
          ip: row.ip,
          userAgent: row.user_agent,
          createdAt: row.created_at,
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
      };
    },
  );
}
