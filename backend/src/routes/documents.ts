import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withTransaction } from '../db/pool.js';
import { resolveDocumentAccessScope } from '../lib/access.js';
import { isValidIsoDate } from '../lib/dates.js';
import { ApiError } from '../lib/errors.js';
import {
  assertDepartmentPermission,
  assertPermission,
  docTypeToDeptPerm,
  hasDepartmentPermission,
  hasPermission,
  type DepartmentPermission,
} from '../lib/permissions.js';
import type { SessionUserInfo } from '../services/sessions.js';
import { isUuid } from '../lib/validation.js';
import type { AuthGuards } from '../plugins/auth.js';
import { writeAudit, type AuditContext } from '../services/audit.js';
import { getDepartmentById } from '../services/departments.js';
import {
  createDocumentLink,
  deleteDocumentLink,
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
  findExactDuplicateDocument,
  findLinkCandidates,
  findReferenceHints,
  getDocumentById,
  getDocumentHistory,
  getDocumentHistoryEventById,
  getDocumentHistoryEventsAfter,
  getDocumentHistoryEventsFrom,
  listDocumentParties,
  getDocumentWorkflow,
  insertDocument,
  listDocuments,
  normalizeSequenceNumber,
  restoreDocument,
  SEQUENCE_NUMBER_MAX_LENGTH,
  softDeleteDocument,
  updateDocument,
  purgeDeletedDocument,
  purgeAllDeletedDocuments,
  batchSoftDeleteDocuments,
  batchRestoreDocuments,
  batchPurgeDocuments,
  type DocumentInput,
  type DocumentPatch,
  type DocumentTypeDb,
} from '../services/documents.js';
import type { StorageProvider } from '../services/storage/types.js';

export interface DocumentRoutesDeps {
  pool: Pool;
  guards: AuthGuards;
  storage: StorageProvider;
}

const BATCH_IDS_SCHEMA = {
  type: 'object',
  required: ['ids'],
  additionalProperties: false,
  properties: {
    ids: {
      type: 'array',
      minItems: 1,
      maxItems: 100,
      items: { type: 'string', maxLength: 64 },
    },
  },
} as const;

const BODY_PROPERTIES = {
  reference: { type: ['string', 'null'], maxLength: 200 },
  title: { type: ['string', 'null'], maxLength: 500 },
  type: { type: 'string', enum: DOCUMENT_TYPES as unknown as string[] },
  date: { type: ['string', 'null'], maxLength: 10 },
  sender: { type: 'string', maxLength: 200 },
  recipient: { type: 'string', maxLength: 200 },
  deliveredTo: { type: ['string', 'null'], maxLength: 200 },
  // نسمح بفراغات زائدة في المخطط ثم نطبّق الحد بعد التشذيب في الخدمة.
  sequenceNumber: { type: ['string', 'null'], maxLength: SEQUENCE_NUMBER_MAX_LENGTH + 200 },
  // ملاحظة: استخدام مصفوفة الأنواع (بدل anyOf) ضروري لأن Fastify/Ajv مع coerceTypes
  // يحوّل null إلى "" عند مطابقة فرع string في anyOf، فيفشل إدراج uuid لفارغ.
  departmentId: { type: ['string', 'null'], maxLength: 64 },
  // حالة المعاملة متقاعدة من واجهة المستخدم. يبقى قبولها في المخطط للتوافق مع
  // عملاء API القدامى، لكنها تُهمَل ولا تُعاد في أي استجابة أو تصدير.
  status: { type: 'string', enum: DOCUMENT_STATUSES as unknown as string[] },
  notes: { type: 'string', maxLength: 4000 },
} as const;

const LIST_QUERY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', maxLength: 200 },
    type: { type: 'string', enum: DOCUMENT_TYPES as unknown as string[] },
    types: { type: 'string', maxLength: 100 },
    // مرشِّح متقاعد: يُقبل للتوافق ولا يؤثر في النتائج.
    status: { type: 'string', enum: DOCUMENT_STATUSES as unknown as string[] },
    departmentId: { type: 'string', maxLength: 64 },
    sender: { type: 'string', maxLength: 200 },
    recipient: { type: 'string', maxLength: 200 },
    dateFrom: { type: 'string', maxLength: 10 },
    dateTo: { type: 'string', maxLength: 10 },
    includeDeleted: { type: 'boolean', default: false },
    deletedOnly: { type: 'boolean', default: false },
    sort: {
      type: 'string',
      enum: ['date', 'createdAt', 'updatedAt', 'reference', 'sequenceNumber', 'title'],
      default: 'createdAt',
    },
    order: { type: 'string', enum: ['asc', 'desc'], default: 'desc' },
    page: { type: 'integer', minimum: 1, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  },
} as const;

const ID_PARAMS_SCHEMA = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', maxLength: 64 } },
} as const;

interface DocumentListQuery {
  q?: string;
  type?: DocumentTypeDb;
  types?: string;
  departmentId?: string;
  sender?: string;
  recipient?: string;
  dateFrom?: string;
  dateTo?: string;
  includeDeleted: boolean;
  deletedOnly: boolean;
  sort: 'date' | 'createdAt' | 'updatedAt' | 'reference' | 'sequenceNumber' | 'title';
  order: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

function auditContextOf(request: {
  ip: string;
  headers: Record<string, unknown>;
}): AuditContext {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip,
    userAgent: typeof userAgent === 'string' && userAgent.length > 0 ? userAgent.slice(0, 500) : null,
  };
}

function allowedDocTypesForUser(user: SessionUserInfo): DocumentTypeDb[] | undefined {
  if (user.role === 'admin') return undefined;
  return DOCUMENT_TYPES.filter(
    (t) => t !== 'custody' && hasDepartmentPermission(user, docTypeToDeptPerm(t)),
  );
}

export function registerDocumentRoutes(app: FastifyInstance, deps: DocumentRoutesDeps): void {
  const { pool, guards, storage } = deps;

  app.get(
    '/documents',
    { preHandler: guards.requireAuth, schema: { querystring: LIST_QUERY_SCHEMA } },
    async (request) => {
      assertPermission(request.authUser!, 'view');
      const query = request.query as DocumentListQuery;
      // نطاق الوصول أولاً: الموظف غير المعيّن/ذي الإدارة المعطّلة يحصل على
      // رسالة الحجب الواضحة حتى لو أرسل مرشِّحات غير صالحة.
      const access = resolveDocumentAccessScope(request.authUser!);
      if (query.dateFrom && !isValidIsoDate(query.dateFrom)) {
        throw ApiError.badRequest('invalid_date_from', 'تاريخ البداية غير صالح.');
      }
      if (query.dateTo && !isValidIsoDate(query.dateTo)) {
        throw ApiError.badRequest('invalid_date_to', 'تاريخ النهاية غير صالح.');
      }
      if (query.departmentId && !isUuid(query.departmentId)) {
        throw ApiError.badRequest('invalid_department', 'معرّف الإدارة غير صالح.');
      }
      const includeDeleted = access.isAdmin ? query.includeDeleted : false;
      const deletedOnly = access.isAdmin ? query.deletedOnly : false;

      if (query.type) {
        assertDepartmentPermission(request.authUser!, docTypeToDeptPerm(query.type));
      }

      let parsedTypes: DocumentTypeDb[] | undefined;
      if (query.types) {
        const candidateTypes = query.types
          .split(',')
          .map((s) => s.trim())
          .filter((s) => (DOCUMENT_TYPES as readonly string[]).includes(s)) as DocumentTypeDb[];
        const permittedTypes = access.isAdmin
          ? candidateTypes
          : candidateTypes.filter((t) => hasDepartmentPermission(request.authUser!, docTypeToDeptPerm(t)));
        parsedTypes = permittedTypes;
      }

      const result = await listDocuments(
        pool,
        {
          q: query.q?.trim() || undefined,
          type: query.type,
          types: parsedTypes,
          allowedTypes: allowedDocTypesForUser(request.authUser!),
          departmentId: query.departmentId,
          sender: query.sender?.trim() || undefined,
          recipient: query.recipient?.trim() || undefined,
          dateFrom: query.dateFrom,
          dateTo: query.dateTo,
          includeDeleted,
          deletedOnly,
          sort: query.sort,
          order: query.order,
          page: query.page,
          pageSize: query.pageSize,
        },
        access,
      );
      return { items: result.items, total: result.total, page: query.page, pageSize: query.pageSize };
    },
  );

  app.get(
    '/documents/reference-hints',
    {
      preHandler: guards.requireAuth,
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            q: { type: 'string', maxLength: 200 },
            excludeId: { type: 'string', maxLength: 64 },
            year: { type: 'integer', minimum: 1900, maximum: 2200 },
          },
        },
      },
    },
    async (request) => {
      assertPermission(request.authUser!, 'view');
      const access = resolveDocumentAccessScope(request.authUser!);
      const query = request.query as { q?: string; excludeId?: string; year?: number };
      const q = (query.q ?? '').trim();
      if (!q) return { hints: [], exactNormalizedMatch: null };
      const excludeId = query.excludeId && isUuid(query.excludeId) ? query.excludeId : undefined;
      return findReferenceHints(pool, q, access, excludeId, query.year);
    },
  );

  app.get(
    '/documents/link-candidates',
    {
      preHandler: guards.requireAuth,
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            q: { type: 'string', maxLength: 200 },
            excludeId: { type: 'string', maxLength: 64 },
          },
        },
      },
    },
    async (request) => {
      assertPermission(request.authUser!, 'view');
      const access = resolveDocumentAccessScope(request.authUser!);
      const query = request.query as { q?: string; excludeId?: string };
      const excludeId = query.excludeId && isUuid(query.excludeId) ? query.excludeId : undefined;
      const items = await findLinkCandidates(
        pool,
        query.q ?? '',
        access,
        excludeId,
        allowedDocTypesForUser(request.authUser!),
      );
      return { items };
    },
  );

  app.get(
    '/documents/:id',
    { preHandler: guards.requireAuth, schema: { params: ID_PARAMS_SCHEMA } },
    async (request) => {
      assertPermission(request.authUser!, 'view');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { id } = request.params as { id: string };
      if (!isUuid(id)) throw ApiError.notFound('المعاملة غير موجودة.');
      const document = await getDocumentById(pool, id, access);
      if (!document) throw ApiError.notFound('المعاملة غير موجودة.');
      assertDepartmentPermission(request.authUser!, docTypeToDeptPerm(document.type));
      return { document };
    },
  );

  app.get(
    '/documents/party-options',
    { preHandler: guards.requireAuth },
    async (request) => {
      assertPermission(request.authUser!, 'view');
      const access = resolveDocumentAccessScope(request.authUser!);
      const allowedTypes = allowedDocTypesForUser(request.authUser!);
      return listDocumentParties(pool, access, allowedTypes);
    },
  );

  app.get(
    '/documents/:id/history',
    { preHandler: guards.requireAuth, schema: { params: ID_PARAMS_SCHEMA } },
    async (request) => {
      assertPermission(request.authUser!, 'view');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { id } = request.params as { id: string };
      if (!isUuid(id)) throw ApiError.notFound('المعاملة غير موجودة.');
      const history = await getDocumentHistory(pool, id, access);
      if (!history) throw ApiError.notFound('المعاملة غير موجودة.');
      return history;
    },
  );

  app.post(
    '/documents/:id/history/:auditId/restore',
    {
      preHandler: guards.requireAuth,
      schema: {
        params: {
          type: 'object',
          required: ['id', 'auditId'],
          properties: {
            id: { type: 'string', maxLength: 64 },
            auditId: { type: 'string', pattern: '^[0-9]{1,20}$' },
          },
        },
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            target: { type: 'string', enum: ['before', 'after', 'point'], default: 'before' },
          },
        },
      },
    },
    async (request) => {
      const user = request.authUser!;
      assertPermission(user, 'edit');
      const access = resolveDocumentAccessScope(user);
      const { id, auditId } = request.params as { id: string; auditId: string };
      const body = (request.body ?? {}) as { target?: 'before' | 'after' | 'point' };
      const target: 'before' | 'after' | 'point' =
        body.target === 'after' ? 'after' : body.target === 'point' ? 'point' : 'before';
      if (!isUuid(id)) throw ApiError.notFound('المعاملة غير موجودة.');

      const existing = await getDocumentById(pool, id, access);
      if (!existing) throw ApiError.notFound('المعاملة غير موجودة.');
      if (existing.deletedAt) {
        throw ApiError.conflict('deleted_document', 'لا يمكن استعادة تعديل لمعاملة محذوفة. استعد المعاملة أولاً.');
      }
      assertDepartmentPermission(user, docTypeToDeptPerm(existing.type));

      const event = await getDocumentHistoryEventById(pool, id, auditId, target === 'point');
      if (!event) throw ApiError.notFound('سجل التعديل المطلوب غير موجود.');

      // في وضع point: نعيد المعاملة إلى حالتها عند هذه النقطة بعكس التعديلات الأحدث منها فقط.
      // في الوضع التقليدي before/after: نجمع التعديلات من الأحدث حتى الحدث المستهدف نفسه.
      const eventsToRewind =
        target === 'point'
          ? await getDocumentHistoryEventsAfter(pool, id, event)
          : await getDocumentHistoryEventsFrom(pool, id, event);
      if (target === 'point' && eventsToRewind.length === 0) {
        return {
          status: 'no_change',
          document: existing,
          changedFields: [],
          changes: [],
          deletedEventsCount: 0,
        };
      }
      const patch: DocumentPatch = {};
      for (const ev of eventsToRewind) {
        const details = ev.details as {
          changes?: Array<{
            field?: string;
            before?: string | null;
            after?: string | null;
            beforeId?: string | null;
            afterId?: string | null;
          }>;
        } | null;
        const rawChanges = Array.isArray(details?.changes) ? details.changes : [];
        for (const ch of rawChanges) {
          const field = ch?.field;
          if (!field) continue;
          const val = target === 'after' ? ch.after : ch.before;
          if (field === 'departmentId') {
            const explicitId = target === 'after' ? ch.afterId : ch.beforeId;
            let resolvedDeptId: string | null = null;
            if (explicitId !== undefined) {
              resolvedDeptId = explicitId;
            } else if (val && typeof val === 'string') {
              const deptVal = val.trim();
              if (isUuid(deptVal)) {
                resolvedDeptId = deptVal;
              } else {
                const depRes = await pool.query<{ id: string }>(
                  'SELECT id FROM departments WHERE lower(name) = lower($1) LIMIT 1',
                  [deptVal],
                );
                if (!depRes.rows[0]) {
                  throw ApiError.badRequest(
                    'department_not_found',
                    `تعذّر العثور على الإدارة «${deptVal}» لاستعادة التعديل.`,
                  );
                }
                resolvedDeptId = depRes.rows[0].id;
              }
            }
            if (!access.isAdmin && resolvedDeptId !== access.departmentId) {
              throw new ApiError(
                403,
                'department_forbidden',
                'لا يمكنك نقل المعاملة إلى إدارة أخرى عند استعادة التعديل.',
              );
            }
            patch.departmentId = resolvedDeptId;
          } else if (field === 'reference') {
            patch.reference = typeof val === 'string' && val.trim() ? val.trim() : null;
          } else if (field === 'sequenceNumber') {
            const seq = normalizeSequenceNumber(typeof val === 'string' ? val : null);
            if (seq && seq.length > SEQUENCE_NUMBER_MAX_LENGTH) {
              throw ApiError.badRequest(
                'sequence_number_too_long',
                `رقم التسلسل أطول من الحد المسموح (${SEQUENCE_NUMBER_MAX_LENGTH} حرفاً).`,
              );
            }
            patch.sequenceNumber = seq;
          } else if (field === 'title') {
            patch.title = typeof val === 'string' && val.trim() ? val.trim() : null;
          } else if (field === 'type') {
            if (typeof val === 'string' && (DOCUMENT_TYPES as readonly string[]).includes(val)) {
              patch.type = val as DocumentTypeDb;
            }
          } else if (field === 'date') {
            if (typeof val === 'string' && val.trim()) {
              if (!isValidIsoDate(val.trim())) {
                throw ApiError.badRequest('invalid_date', 'التاريخ المسجل في النسخة غير صالح.');
              }
              patch.date = val.trim();
            }
          } else if (field === 'sender') {
            patch.sender = typeof val === 'string' ? val.trim() : '';
          } else if (field === 'recipient') {
            patch.recipient = typeof val === 'string' ? val.trim() : '';
          } else if (field === 'deliveredTo') {
            patch.deliveredTo = typeof val === 'string' && val.trim() ? val.trim() : null;
          } else if (field === 'notes') {
            patch.notes = typeof val === 'string' ? val.trim() : '';
          }
        }
        // عند اختيار target = 'after' نطبّق الحدث المستهدف فقط (للتوافق الخلفي).
        if (target === 'after') break;
      }

      if (Object.keys(patch).length === 0) {
        throw ApiError.badRequest('no_restorable_changes', 'لا يحتوي هذا السجل على حقول قابلة للاستعادة.');
      }

      const targetType = patch.type ?? existing.type;
      if (patch.type === 'custody') {
        throw ApiError.badRequest('custody_disabled', 'نوع المعاملة "العُهدة" غير مفعّل حالياً.');
      }
      assertDepartmentPermission(user, docTypeToDeptPerm(targetType));
      if (patch.deliveredTo !== undefined) {
        if (patch.deliveredTo && targetType !== 'incoming') {
          throw ApiError.badRequest('invalid_delivered_to', 'حقل "سلمت إلى" متاح للمراسلات الواردة فقط.');
        }
        assertDepartmentPermission(user, 'delivered_to');
      }
      const isOtherGroup =
        targetType === 'other' ||
        targetType === 'internal' ||
        targetType === 'minutes' ||
        targetType === 'proposal' ||
        targetType === 'report' ||
        targetType === 'other_attachments';
      if (patch.title !== undefined && !patch.title) {
        throw ApiError.badRequest('invalid_title', 'موضوع الرسالة مطلوب.');
      }
      if (!access.isAdmin) {
        if (!isOtherGroup && patch.reference !== undefined && !patch.reference) {
          throw ApiError.badRequest('invalid_reference', 'الرقم الاشاري مطلوب.');
        }
        if (isOtherGroup && patch.notes !== undefined && !patch.notes) {
          throw ApiError.badRequest('missing_notes', 'الملاحظات مطلوبة لهذه المعاملة.');
        }
      }

      let rewindResult;
      try {
        rewindResult = await withTransaction(pool, async (client) => {
          const res = await updateDocument(client, id, patch, user.id, access);
          if (res.status === 'not_found') throw ApiError.notFound('المعاملة غير موجودة.');
          if (res.status === 'deleted') {
            throw ApiError.conflict('deleted_document', 'لا يمكن استعادة تعديل لمعاملة محذوفة.');
          }
          if (res.status === 'department_forbidden') {
            throw new ApiError(403, 'department_forbidden', 'لا يمكنك نقل المعاملة إلى إدارة أخرى.');
          }

          // حذف التعديلات الأحدث من نقطة الاستعادة بالاعتماد على الطابع الزمني الدقيق في قاعدة البيانات
          // (تجنّب فقدان دقة الميكروثانية عند تمرير Date عبر JavaScript).
          const idComparator = target === 'point' ? '>' : '>=';
          const delRes = await client.query(
            `DELETE FROM audit_log target_row
              USING audit_log pt
              WHERE pt.id = $2::bigint
                AND target_row.entity_type = 'document'
                AND target_row.entity_id = $1
                AND target_row.action IN ('document.updated', 'document.edit_restored')
                AND (
                  target_row.created_at > pt.created_at
                  OR (target_row.created_at = pt.created_at AND target_row.id ${idComparator} pt.id)
                )`,
            [id, event.id],
          );

          return {
            ...res,
            deletedEventsCount: delRes.rowCount ?? 0,
          };
        });
      } catch (err) {
        if (err && typeof err === 'object' && (err as { code?: string }).code === '23505') {
          throw ApiError.conflict(
            'duplicate_reference',
            'تعذّرت الاستعادة: يوجد مستند نشط آخر بنفس الرقم الاشاري.',
          );
        }
        throw err;
      }

      const document = await getDocumentById(pool, id, access);
      return {
        status: 'restored',
        document,
        changedFields: rewindResult.changedFields,
        changes: rewindResult.changes,
        deletedEventsCount: rewindResult.deletedEventsCount,
      };
    },
  );

  app.get(
    '/documents/:id/workflow',
    { preHandler: guards.requireAuth, schema: { params: ID_PARAMS_SCHEMA } },
    async (request) => {
      assertPermission(request.authUser!, 'view');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { id } = request.params as { id: string };
      if (!isUuid(id)) throw ApiError.notFound('المعاملة غير موجودة.');
      const workflow = await getDocumentWorkflow(
        pool,
        id,
        access,
        allowedDocTypesForUser(request.authUser!),
      );
      if (!workflow) throw ApiError.notFound('المعاملة غير موجودة.');
      return workflow;
    },
  );

  app.post(
    '/documents/:id/links',
    {
      preHandler: guards.requireAuth,
      schema: {
        params: ID_PARAMS_SCHEMA,
        body: {
          type: 'object',
          required: ['targetId'],
          additionalProperties: false,
          properties: {
            targetId: { type: 'string', maxLength: 64 },
            direction: { type: 'string', enum: ['previous', 'next'], default: 'next' },
            relationNote: { type: 'string', maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const user = request.authUser!;
      if (!hasPermission(user, 'edit') && !hasPermission(user, 'create')) {
        throw new ApiError(403, 'permission_denied', 'ليس لديك صلاحية ربط المعاملات في الدورة المستندية.');
      }
      const access = resolveDocumentAccessScope(user);
      const { id } = request.params as { id: string };
      const body = request.body as {
        targetId: string;
        direction?: 'previous' | 'next';
        relationNote?: string;
      };
      if (!isUuid(id) || !isUuid(body.targetId)) {
        throw ApiError.badRequest('invalid_id', 'معرّف المعاملة غير صالح.');
      }
      const direction = body.direction === 'previous' ? 'previous' : 'next';
      const parentId = direction === 'previous' ? body.targetId : id;
      const childId = direction === 'previous' ? id : body.targetId;
      const note = (body.relationNote ?? '').trim();

      const res = await withTransaction(pool, async (client) => {
        const outcome = await createDocumentLink(client, parentId, childId, note, user.id, access);
        if (outcome.status === 'self_link') {
          throw ApiError.badRequest('self_link', 'لا يمكن ربط المعاملة بنفسها.');
        }
        if (outcome.status === 'not_found') {
          throw ApiError.notFound('تعذّر العثور على إحدى المعاملتين لربطهما.');
        }
        if (outcome.status === 'duplicate') {
          throw ApiError.conflict('duplicate_link', 'هاتان المعاملتان مربوطتان بالفعل في هذا الاتجاه.');
        }
        if (outcome.status === 'cycle') {
          throw ApiError.conflict('workflow_cycle', 'لا يمكن إنشاء حلقة دائرية في الدورة المستندية.');
        }
        if (outcome.status !== 'created') {
          throw ApiError.badRequest('link_failed', 'تعذّر إنشاء الرابط.');
        }
        await writeAudit(
          client,
          {
            actorUserId: user.id,
            actorUsername: user.username,
            action: 'document.linked',
            entityType: 'document',
            entityId: id,
            details: { parentId, childId, linkId: outcome.linkId, relationNote: note || null },
          },
          auditContextOf(request),
        );
        return outcome;
      });
      reply.code(201);
      return { ok: true, linkId: res.linkId };
    },
  );

  app.delete(
    '/documents/:id/links/:linkId',
    {
      preHandler: guards.requireAuth,
      schema: {
        params: {
          type: 'object',
          required: ['id', 'linkId'],
          properties: {
            id: { type: 'string', maxLength: 64 },
            linkId: { type: 'string', maxLength: 64 },
          },
        },
      },
    },
    async (request) => {
      assertPermission(request.authUser!, 'edit');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { id, linkId } = request.params as { id: string; linkId: string };
      if (!isUuid(id) || !isUuid(linkId)) {
        throw ApiError.notFound('الرابط غير موجود.');
      }
      const removed = await withTransaction(pool, async (client) => {
        const ok = await deleteDocumentLink(client, id, linkId, access);
        if (!ok) throw ApiError.notFound('الرابط غير موجود.');
        await writeAudit(
          client,
          {
            actorUserId: request.authUser!.id,
            actorUsername: request.authUser!.username,
            action: 'document.unlinked',
            entityType: 'document',
            entityId: id,
            details: { linkId },
          },
          auditContextOf(request),
        );
        return true;
      });
      return { ok: removed };
    },
  );

  app.post(
    '/documents',
    {
      preHandler: guards.requireAuth,
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['type'],
          properties: {
            ...BODY_PROPERTIES,
            linkedParentId: { type: ['string', 'null'], maxLength: 64 },
            relationNote: { type: 'string', maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      assertPermission(request.authUser!, 'create');
      const body = request.body as Partial<DocumentInput> & {
        type: DocumentTypeDb;
        linkedParentId?: string | null;
        relationNote?: string;
      };
      const access = resolveDocumentAccessScope(request.authUser!);
      if (body.type === 'custody') {
        throw ApiError.badRequest('custody_disabled', 'نوع المعاملة "العُهدة" غير مفعّل حالياً.');
      }
      assertDepartmentPermission(request.authUser!, docTypeToDeptPerm(body.type));
      const deliveredTo = body.deliveredTo?.trim() || null;
      if (deliveredTo) {
        if (body.type !== 'incoming') {
          throw ApiError.badRequest('invalid_delivered_to', 'حقل "سلمت إلى" متاح للمراسلات الواردة فقط.');
        }
        assertDepartmentPermission(request.authUser!, 'delivered_to');
      }
      let date = (body.date ?? '').trim();
      if (!date) {
        date = new Date().toISOString().slice(0, 10);
      } else if (!isValidIsoDate(date)) {
        throw ApiError.badRequest('invalid_date', 'تاريخ الرسالة غير صالح. استخدم الصيغة YYYY-MM-DD.');
      }
      const reference = body.reference?.trim() || null;
      const title = body.title?.trim() || null;
      const notes = (body.notes ?? '').trim();
      const sequenceNumber = normalizeSequenceNumber(body.sequenceNumber);
      const isOtherGroup =
        body.type === 'other' ||
        body.type === 'internal' ||
        body.type === 'minutes' ||
        body.type === 'proposal' ||
        body.type === 'report' ||
        body.type === 'other_attachments';
      if (access.isAdmin) {
        // المدير يتمتع بصلاحية كاملة دون تقييد؛ يظل عنوان الموضوع فقط مطلوباً لضمان قابلية التعريف في القاعدة.
        if (!title) {
          throw ApiError.badRequest('missing_title', 'عنوان الموضوع مطلوب.');
        }
      } else if (!isOtherGroup) {
        if (!reference || !title || !sequenceNumber) {
          throw ApiError.badRequest('missing_fields', 'الرقم الاشاري ورقم التسلسل وموضوع الرسالة مطلوبة.');
        }
      } else {
        if (!title) {
          throw ApiError.badRequest('missing_title', 'عنوان الموضوع مطلوب.');
        }
        if (!notes) {
          throw ApiError.badRequest('missing_notes', 'الملاحظات مطلوبة لهذه المعاملة.');
        }
      }
      if (sequenceNumber && sequenceNumber.length > SEQUENCE_NUMBER_MAX_LENGTH) {
        throw ApiError.badRequest(
          'sequence_number_too_long',
          `رقم التسلسل أطول من الحد المسموح (${SEQUENCE_NUMBER_MAX_LENGTH} حرفاً).`,
        );
      }
      if (!access.isAdmin && body.departmentId !== undefined && body.departmentId !== access.departmentId) {
        throw new ApiError(
          403,
          'department_forbidden',
          'لا يمكنك إنشاء معاملة في إدارة أخرى. ستُسجَّل المعاملة في إدارتك المعيّنة فقط.',
        );
      }
      if (body.departmentId) {
        if (!isUuid(body.departmentId)) {
          throw ApiError.badRequest('invalid_department', 'معرّف الإدارة غير صالح.');
        }
        const department = await getDepartmentById(pool, body.departmentId);
        if (!department) throw ApiError.badRequest('invalid_department', 'الإدارة المحددة غير موجودة.');
      }

      if (!access.isAdmin) {
        const exactDup = await findExactDuplicateDocument(
          pool,
          {
            type: body.type,
            date,
            reference,
            sequenceNumber,
            title,
            sender: (body.sender ?? '').trim(),
            recipient: (body.recipient ?? '').trim(),
            notes,
            departmentId: body.departmentId ?? null,
          },
          access,
        );
        if (exactDup) {
          throw ApiError.conflict(
            'duplicate_document',
            'توجد معاملة مسجلة بالفعل مطابقة تماماً في جميع الحقول. يرجى تعديل أحد الحقول أو مراجعة المعاملة الحالية.',
          );
        }
      }

      if (body.linkedParentId && !isUuid(body.linkedParentId)) {
        throw ApiError.badRequest('invalid_linked_parent', 'معرّف المعاملة السابقة المرتبطة غير صالح.');
      }

      const userId = request.authUser!.id;
      const id = await withTransaction(pool, async (client) => {
        const createdId = await insertDocument(
          client,
          {
            reference,
            title,
            type: body.type,
            date,
            sender: (body.sender ?? '').trim(),
            recipient: (body.recipient ?? '').trim(),
            deliveredTo,
            sequenceNumber,
            departmentId: body.departmentId ?? null,
            notes: (body.notes ?? '').trim(),
          },
          userId,
          access,
        );
        await writeAudit(
          client,
          {
            actorUserId: userId,
            actorUsername: request.authUser!.username,
            action: 'document.created',
            entityType: 'document',
            entityId: createdId,
            details: { reference, title, type: body.type },
          },
          auditContextOf(request),
        );
        if (body.linkedParentId) {
          const linkOutcome = await createDocumentLink(
            client,
            body.linkedParentId,
            createdId,
            (body.relationNote ?? '').trim(),
            userId,
            access,
          );
          if (linkOutcome.status !== 'created') {
            throw ApiError.badRequest('invalid_linked_parent', 'تعذّر ربط المعاملة الجديدة بالمعاملة السابقة المحددة.');
          }
        }
        return createdId;
      });

      const document = await getDocumentById(pool, id, access);
      reply.code(201);
      return { document };
    },
  );

  app.patch(
    '/documents/:id',
    {
      preHandler: guards.requireAuth,
      schema: {
        params: ID_PARAMS_SCHEMA,
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: BODY_PROPERTIES,
        },
      },
    },
    async (request) => {
      assertPermission(request.authUser!, 'edit');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { id } = request.params as { id: string };
      if (!isUuid(id)) throw ApiError.notFound('المعاملة غير موجودة.');
      const body = request.body as Partial<DocumentInput>;

      if (body.date !== undefined && !isValidIsoDate(body.date)) {
        throw ApiError.badRequest('invalid_date', 'تاريخ الرسالة غير صالح. استخدم الصيغة YYYY-MM-DD.');
      }
      if (body.departmentId !== undefined && body.departmentId !== null) {
        if (!isUuid(body.departmentId)) {
          throw ApiError.badRequest('invalid_department', 'معرّف الإدارة غير صالح.');
        }
        const department = await getDepartmentById(pool, body.departmentId);
        if (!department) throw ApiError.badRequest('invalid_department', 'الإدارة المحددة غير موجودة.');
      }
      if (!access.isAdmin && body.departmentId !== undefined && body.departmentId !== access.departmentId) {
        throw new ApiError(
          403,
          'department_forbidden',
          'لا يمكنك نقل المعاملة إلى إدارة أخرى أو إزالتها من إدارتك.',
        );
      }

      const existing = await getDocumentById(pool, id, access);
      if (!existing || existing.deletedAt) {
        if (!existing) throw ApiError.notFound('المعاملة غير موجودة.');
        throw ApiError.conflict('deleted_document', 'لا يمكن تعديل معاملة محذوفة. يمكنك استعادتها أولاً.');
      }

      const patch: DocumentPatch = {};
      if (body.reference !== undefined) patch.reference = body.reference?.trim() || null;
      if (body.title !== undefined) patch.title = body.title?.trim() || null;
      if (body.type !== undefined) patch.type = body.type;
      if (body.date !== undefined) patch.date = body.date?.trim() || null;
      if (body.sender !== undefined) patch.sender = body.sender.trim();
      if (body.recipient !== undefined) patch.recipient = body.recipient.trim();
      if (body.deliveredTo !== undefined) {
        const nextDeliveredTo = body.deliveredTo?.trim() || null;
        const targetTypeForDelivery = body.type ?? existing.type;
        if (nextDeliveredTo && targetTypeForDelivery !== 'incoming') {
          throw ApiError.badRequest('invalid_delivered_to', 'حقل "سلمت إلى" متاح للمراسلات الواردة فقط.');
        }
        assertDepartmentPermission(request.authUser!, 'delivered_to');
        patch.deliveredTo = nextDeliveredTo;
      }
      if (body.sequenceNumber !== undefined) {
        const sequenceNumber = normalizeSequenceNumber(body.sequenceNumber);
        if (sequenceNumber && sequenceNumber.length > SEQUENCE_NUMBER_MAX_LENGTH) {
          throw ApiError.badRequest(
            'sequence_number_too_long',
            `رقم التسلسل أطول من الحد المسموح (${SEQUENCE_NUMBER_MAX_LENGTH} حرفاً).`,
          );
        }
        patch.sequenceNumber = sequenceNumber;
      }
      if (body.departmentId !== undefined) patch.departmentId = body.departmentId;
      if (body.notes !== undefined) patch.notes = body.notes.trim();
      const targetType = patch.type ?? existing.type;
      if (patch.type === 'custody') {
        throw ApiError.badRequest('custody_disabled', 'نوع المعاملة "العُهدة" غير مفعّل حالياً.');
      }
      assertDepartmentPermission(request.authUser!, docTypeToDeptPerm(existing.type));
      assertDepartmentPermission(request.authUser!, docTypeToDeptPerm(targetType));
      const isOtherGroup =
        targetType === 'other' ||
        targetType === 'internal' ||
        targetType === 'minutes' ||
        targetType === 'proposal' ||
        targetType === 'report' ||
        targetType === 'other_attachments';
      if (patch.title !== undefined && !patch.title) {
        throw ApiError.badRequest('invalid_title', 'موضوع الرسالة مطلوب.');
      }
      if (!access.isAdmin) {
        if (!isOtherGroup && patch.reference !== undefined && !patch.reference) {
          throw ApiError.badRequest('invalid_reference', 'الرقم الاشاري مطلوب.');
        }
        if (!isOtherGroup && patch.sequenceNumber !== undefined && !patch.sequenceNumber) {
          throw ApiError.badRequest('invalid_sequence_number', 'رقم التسلسل مطلوب.');
        }
        if (isOtherGroup && patch.notes !== undefined && !patch.notes) {
          throw ApiError.badRequest('missing_notes', 'الملاحظات مطلوبة لهذه المعاملة.');
        }
        const nextDoc = {
          type: targetType,
          date: patch.date !== undefined && patch.date ? patch.date : existing.date,
          reference: patch.reference !== undefined ? patch.reference : existing.reference,
          sequenceNumber:
            patch.sequenceNumber !== undefined ? patch.sequenceNumber : existing.sequenceNumber,
          title: patch.title !== undefined ? patch.title : existing.title,
          sender: patch.sender !== undefined ? patch.sender : existing.sender,
          recipient: patch.recipient !== undefined ? patch.recipient : existing.recipient,
          notes: patch.notes !== undefined ? patch.notes : existing.notes,
          departmentId:
            patch.departmentId !== undefined
              ? patch.departmentId
              : existing.department?.id ?? null,
        };
        const exactDup = await findExactDuplicateDocument(pool, nextDoc, access, id);
        if (exactDup) {
          throw ApiError.conflict(
            'duplicate_document',
            'توجد معاملة مسجلة بالفعل مطابقة تماماً في جميع الحقول. يرجى تعديل أحد الحقول أو مراجعة المعاملة الحالية.',
          );
        }
      }

      const userId = request.authUser!.id;
      const result = await withTransaction(pool, async (client) => {
        const updateResult = await updateDocument(client, id, patch, userId, access);
        if (updateResult.status === 'not_found') throw ApiError.notFound('المعاملة غير موجودة.');
        if (updateResult.status === 'deleted') {
          throw ApiError.conflict('deleted_document', 'لا يمكن تعديل معاملة محذوفة. يمكنك استعادتها أولاً.');
        }
        if (updateResult.status === 'department_forbidden') {
          throw new ApiError(
            403,
            'department_forbidden',
            'لا يمكنك نقل المعاملة إلى إدارة أخرى أو إزالتها من إدارتك.',
          );
        }
        if (updateResult.changedFields.length > 0) {
          await writeAudit(
            client,
            {
              actorUserId: userId,
              actorUsername: request.authUser!.username,
              action: 'document.updated',
              entityType: 'document',
              entityId: id,
              details: {
                reference: patch.reference !== undefined ? patch.reference : existing.reference,
                title: patch.title !== undefined ? patch.title : existing.title,
                changedFields: updateResult.changedFields,
                changes: updateResult.changes,
              },
            },
            auditContextOf(request),
          );
        }
        return updateResult;
      });

      const document = await getDocumentById(pool, id, access);
      return { document, changedFields: result.changedFields };
    },
  );

  app.delete(
    '/documents/:id',
    { preHandler: guards.requireAdmin, schema: { params: ID_PARAMS_SCHEMA } },
    async (request) => {
      const { id } = request.params as { id: string };
      if (!isUuid(id)) throw ApiError.notFound('المعاملة غير موجودة.');
      const userId = request.authUser!.id;
      const outcome = await withTransaction(pool, async (client) => {
        const result = await softDeleteDocument(client, id, userId);
        if (result === 'not_found') throw ApiError.notFound('المعاملة غير موجودة.');
        if (result === 'already_deleted') {
          throw ApiError.conflict('already_deleted', 'المعاملة محذوفة مسبقاً.');
        }
        await writeAudit(
          client,
          {
            actorUserId: userId,
            actorUsername: request.authUser!.username,
            action: 'document.deleted',
            entityType: 'document',
            entityId: id,
            details: {},
          },
          auditContextOf(request),
        );
        return result;
      });
      return { ok: true, outcome };
    },
  );

  app.post(
    '/documents/:id/restore',
    { preHandler: guards.requireAdmin, schema: { params: ID_PARAMS_SCHEMA } },
    async (request) => {
      const { id } = request.params as { id: string };
      if (!isUuid(id)) throw ApiError.notFound('المعاملة غير موجودة.');
      const access = resolveDocumentAccessScope(request.authUser!);
      const userId = request.authUser!.id;
      const outcome = await withTransaction(pool, async (client) => {
        const result = await restoreDocument(client, id, userId);
        if (result === 'not_found') throw ApiError.notFound('المعاملة غير موجودة.');
        if (result === 'not_deleted') throw ApiError.conflict('not_deleted', 'المعاملة غير محذوفة أصلاً.');
        if (result === 'conflict') {
          throw ApiError.conflict(
            'restore_conflict',
            'تعذّرت الاستعادة: يوجد مستند نشط آخر بنفس الرقم الاشاري.',
          );
        }
        await writeAudit(
          client,
          {
            actorUserId: userId,
            actorUsername: request.authUser!.username,
            action: 'document.restored',
            entityType: 'document',
            entityId: id,
            details: {},
          },
          auditContextOf(request),
        );
        return result;
      });
      const document = await getDocumentById(pool, id, access);
      return { document, outcome };
    },
  );

  app.delete(
    '/documents/:id/permanent',
    { preHandler: guards.requireAuth, schema: { params: ID_PARAMS_SCHEMA } },
    async (request) => {
      assertPermission(request.authUser!, 'delete');
      const { id } = request.params as { id: string };
      if (!isUuid(id)) throw ApiError.notFound('المعاملة غير موجودة.');
      const access = resolveDocumentAccessScope(request.authUser!);
      const res = await purgeDeletedDocument(pool, storage, id, access);
      if (res.status === 'not_found') throw ApiError.notFound('المعاملة غير موجودة.');
      if (res.status === 'not_deleted') throw ApiError.conflict('not_deleted', 'المعاملة ليست في سلة المحذوفات.');
      if (res.status === 'forbidden') {
        throw new ApiError(403, 'forbidden', 'لا يمكنك حذف هذه المعاملة لأنها تابعة لإدارة أخرى.');
      }
      await writeAudit(
        pool,
        {
          actorUserId: request.authUser!.id,
          actorUsername: request.authUser!.username,
          action: 'document.purged',
          entityType: 'document',
          entityId: id,
          details: { reference: res.reference, title: res.title },
        },
        auditContextOf(request),
      );
      return { ok: true, id };
    },
  );

  app.post(
    '/documents/purge-all',
    { preHandler: guards.requireAuth },
    async (request) => {
      assertPermission(request.authUser!, 'delete');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { purgedCount } = await purgeAllDeletedDocuments(pool, storage, access);
      await writeAudit(
        pool,
        {
          actorUserId: request.authUser!.id,
          actorUsername: request.authUser!.username,
          action: 'document.purged_all',
          entityType: 'document',
          entityId: null,
          details: { purgedCount },
        },
        auditContextOf(request),
      );
      return { ok: true, purgedCount };
    },
  );

  app.post(
    '/documents/batch-delete',
    {
      preHandler: guards.requireAuth,
      schema: { body: BATCH_IDS_SCHEMA },
    },
    async (request) => {
      assertPermission(request.authUser!, 'delete');
      const { ids } = request.body as { ids: string[] };
      const validIds = ids.filter(isUuid);
      if (validIds.length === 0) throw ApiError.badRequest('invalid_ids', 'معرفات المعاملات غير صالحة.');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { deletedCount } = await batchSoftDeleteDocuments(pool, validIds, request.authUser!.id, access);
      await writeAudit(
        pool,
        {
          actorUserId: request.authUser!.id,
          actorUsername: request.authUser!.username,
          action: 'document.batch_deleted',
          entityType: 'document',
          entityId: null,
          details: { requestedCount: validIds.length, deletedCount },
        },
        auditContextOf(request),
      );
      return { ok: true, deletedCount };
    },
  );

  app.post(
    '/documents/batch-restore',
    {
      preHandler: guards.requireAdmin,
      schema: { body: BATCH_IDS_SCHEMA },
    },
    async (request) => {
      const { ids } = request.body as { ids: string[] };
      const validIds = ids.filter(isUuid);
      if (validIds.length === 0) throw ApiError.badRequest('invalid_ids', 'معرفات المعاملات غير صالحة.');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { restoredCount } = await batchRestoreDocuments(pool, validIds, request.authUser!.id, access);
      await writeAudit(
        pool,
        {
          actorUserId: request.authUser!.id,
          actorUsername: request.authUser!.username,
          action: 'document.batch_restored',
          entityType: 'document',
          entityId: null,
          details: { requestedCount: validIds.length, restoredCount },
        },
        auditContextOf(request),
      );
      return { ok: true, restoredCount };
    },
  );

  app.post(
    '/documents/batch-purge',
    {
      preHandler: guards.requireAuth,
      schema: { body: BATCH_IDS_SCHEMA },
    },
    async (request) => {
      assertPermission(request.authUser!, 'delete');
      const { ids } = request.body as { ids: string[] };
      const validIds = ids.filter(isUuid);
      if (validIds.length === 0) throw ApiError.badRequest('invalid_ids', 'معرفات المعاملات غير صالحة.');
      const access = resolveDocumentAccessScope(request.authUser!);
      const { purgedCount } = await batchPurgeDocuments(pool, storage, validIds, access);
      await writeAudit(
        pool,
        {
          actorUserId: request.authUser!.id,
          actorUsername: request.authUser!.username,
          action: 'document.batch_purged',
          entityType: 'document',
          entityId: null,
          details: { requestedCount: validIds.length, purgedCount },
        },
        auditContextOf(request),
      );
      return { ok: true, purgedCount };
    },
  );
}
