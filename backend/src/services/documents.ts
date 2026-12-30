import type { Pool } from 'pg';
import type { Queryable } from '../db/pool.js';
import type { DocumentAccessScope } from '../lib/access.js';
import { containsPattern } from '../lib/sql.js';
import {
  listArchivedFilesForDocument,
  listFilesForDocument,
  type ArchivedFileRecord,
  type FileRecordPublic,
} from './files.js';
import type { StorageProvider } from './storage/types.js';

export type DocumentTypeDb =
  | 'incoming'
  | 'outgoing'
  | 'other'
  | 'internal'
  | 'minutes'
  | 'proposal'
  | 'report'
  | 'plans'
  | 'bill_of_quantities'
  | 'final_handover'
  | 'costs'
  | 'field_visit_report'
  | 'other_attachments'
  | 'custody';

/**
 * حالة المستند قيمة تاريخية داخلية فقط بعد إيقاف الحقل من واجهة المستخدم.
 * تبقى في قاعدة البيانات للحفاظ على السجلات القديمة والنسخ الاحتياطية،
 * وتُستخدم قيمتها الافتراضية عند الإدراج كي يبقى القيد NOT NULL صالحاً.
 */
export type DocumentStatus = 'new' | 'in_progress' | 'completed' | 'archived';

export const DOCUMENT_TYPES: readonly DocumentTypeDb[] = [
  'incoming',
  'outgoing',
  'other',
  'internal',
  'minutes',
  'proposal',
  'report',
  'plans',
  'bill_of_quantities',
  'final_handover',
  'costs',
  'field_visit_report',
  'other_attachments',
  'custody',
];

export const OTHER_GROUP_DOCUMENT_TYPES: readonly DocumentTypeDb[] = [
  'other',
  'internal',
  'minutes',
  'proposal',
  'report',
  'plans',
  'bill_of_quantities',
  'final_handover',
  'costs',
  'field_visit_report',
  'other_attachments',
];

export function isOtherGroupDocumentType(type: string): boolean {
  return (OTHER_GROUP_DOCUMENT_TYPES as readonly string[]).includes(type);
}
export const DOCUMENT_STATUSES: readonly DocumentStatus[] = ['new', 'in_progress', 'completed', 'archived'];
export const DEFAULT_DOCUMENT_STATUS: DocumentStatus = 'new';

export const SEQUENCE_NUMBER_MAX_LENGTH = 100;

/** يطبّع رقم التسلسل: تشذيب الفراغات الطرفية، والفراغ فقط يصبح NULL. */
export function normalizeSequenceNumber(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

export interface DocumentDepartmentRef {
  id: string;
  name: string;
}

export interface DocumentListItem {
  id: string;
  reference: string | null;
  sequenceNumber: string | null;
  title: string | null;
  type: DocumentTypeDb;
  date: string;
  sender: string;
  recipient: string;
  deliveredTo: string | null;
  department: DocumentDepartmentRef | null;
  filesCount: number;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface DocumentDetail extends DocumentListItem {
  notes: string;
  hasEdits: boolean;
  lastEditedAt: Date | null;
  lastEditedByName: string | null;
  deletedByName: string | null;
  restoredAt: Date | null;
  files: FileRecordPublic[];
}

export interface DocumentListFilters {
  q?: string;
  type?: DocumentTypeDb;
  types?: DocumentTypeDb[];
  allowedTypes?: DocumentTypeDb[];
  departmentId?: string;
  sender?: string;
  recipient?: string;
  dateFrom?: string;
  dateTo?: string;
  includeDeleted: boolean;
  deletedOnly?: boolean;
  sort: 'date' | 'createdAt' | 'updatedAt' | 'reference' | 'sequenceNumber' | 'title';
  order: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

const SORT_EXPRESSIONS: Record<Exclude<DocumentListFilters['sort'], 'sequenceNumber'>, string> = {
  date: 'doc.transaction_date',
  createdAt: 'doc.created_at',
  updatedAt: 'doc.updated_at',
  reference: 'lower(doc.reference)',
  title: 'lower(doc.title)',
};

function buildOrderBy(
  sort: DocumentListFilters['sort'],
  order: DocumentListFilters['order'],
): string {
  const direction = order === 'asc' ? 'ASC' : 'DESC';
  if (sort === 'sequenceNumber') {
    // فرز طبيعي لرقم التسلسل مع إبقاء القيم الفارغة في النهاية دائماً تصاعدياً وتنازلياً.
    return [
      'CASE WHEN doc.sequence_number IS NULL THEN 1 ELSE 0 END ASC',
      `COALESCE(
        (
          SELECT string_agg(
            CASE
              WHEN m[1] IS NOT NULL THEN '0' || lpad(length(coalesce(nullif(ltrim(m[1], '0'), ''), '0'))::text, 4, '0') || coalesce(nullif(ltrim(m[1], '0'), ''), '0')
              ELSE '1' || lower(m[2])
            END,
            ''
          )
          FROM regexp_matches(doc.sequence_number, '([0-9]+)|([^0-9]+)', 'g') AS m
        ),
        ''
      ) COLLATE "C" ${direction}`,
      `lower(doc.sequence_number) ${direction} NULLS LAST`,
      'doc.id ASC',
    ].join(', ');
  }
  const sortExpression = SORT_EXPRESSIONS[sort];
  return `${sortExpression} ${direction} NULLS LAST, doc.id ASC`;
}

interface DocumentListRow {
  id: string;
  reference: string | null;
  sequence_number: string | null;
  title: string | null;
  doc_type: DocumentTypeDb;
  transaction_date: string;
  sender: string;
  recipient: string;
  delivered_to: string | null;
  department_id: string | null;
  department_name: string | null;
  files_count: number;
  created_by_name: string | null;
  updated_by_name: string | null;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

interface DocumentDetailRow extends DocumentListRow {
  notes: string;
  deleted_by_name: string | null;
  restored_at: Date | null;
}

function toListItem(row: DocumentListRow | DocumentDetailRow): DocumentListItem {
  return {
    id: row.id,
    reference: row.reference,
    sequenceNumber: row.sequence_number,
    title: row.title,
    type: row.doc_type,
    date: row.transaction_date,
    sender: row.sender,
    recipient: row.recipient,
    deliveredTo: row.delivered_to ?? null,
    department:
      row.department_id && row.department_name
        ? { id: row.department_id, name: row.department_name }
        : null,
    filesCount: row.files_count,
    createdByName: row.created_by_name,
    updatedByName: row.updated_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

const LIST_SELECT = `
  SELECT doc.id, doc.reference, doc.sequence_number, doc.title, doc.doc_type,
         to_char(doc.transaction_date, 'YYYY-MM-DD') AS transaction_date,
         doc.sender, doc.recipient, doc.delivered_to, doc.department_id, dep.name AS department_name,
         (SELECT count(*)::int FROM document_files f WHERE f.document_id = doc.id AND f.archived_at IS NULL) AS files_count,
         creator.display_name AS created_by_name,
         updater.display_name AS updated_by_name,
         doc.created_at, doc.updated_at, doc.deleted_at
    FROM documents doc
    LEFT JOIN departments dep ON dep.id = doc.department_id
    LEFT JOIN users creator ON creator.id = doc.created_by
    LEFT JOIN users updater ON updater.id = doc.updated_by`;

const DOCUMENT_TYPE_SEARCH_KEYWORDS: ReadonlyArray<{ type: DocumentTypeDb; terms: readonly string[] }> = [
  { type: 'incoming', terms: ['incoming', 'وارد', 'الوارد'] },
  { type: 'outgoing', terms: ['outgoing', 'صادر', 'الصادر'] },
  { type: 'other', terms: ['other', 'أخرى', 'اخرى', 'مستند آخر', 'مستندات أخرى', 'مستندات اخرى', 'مراسلة أخرى', 'مراسلات أخرى'] },
  { type: 'internal', terms: ['internal', 'داخلي', 'داخلية', 'مذكرة', 'مذكرة داخلية', 'مذكرات داخلية', 'مراسلة داخلية', 'مراسلات داخلية'] },
  { type: 'minutes', terms: ['minutes', 'محضر', 'محاضر'] },
  { type: 'proposal', terms: ['proposal', 'مقترح', 'مقترحات'] },
  { type: 'report', terms: ['report', 'تقرير', 'تقارير'] },
  { type: 'plans', terms: ['plans', 'plan', 'مخطط', 'مخططات'] },
  { type: 'bill_of_quantities', terms: ['bill of quantities', 'boq', 'جدول كميات', 'جداول كميات', 'كميات'] },
  { type: 'final_handover', terms: ['final handover', 'handover', 'استلام نهائي', 'لجان استلام النهائي', 'لجنة استلام'] },
  { type: 'costs', terms: ['costs', 'cost', 'تكلفة', 'تكاليف'] },
  { type: 'field_visit_report', terms: ['field visit', 'زيارات ميدانية', 'زيارة ميدانية', 'تقرير زيارات ميدانية'] },
  { type: 'other_attachments', terms: ['other_attachments', 'مرفقات أخرى', 'مرفقات اخرى', 'attachments'] },
];

export function matchingDocumentTypesForQuery(query: string): DocumentTypeDb[] {
  const q = query.trim().toLowerCase();
  if (q.length < 3) return [];
  const matches: DocumentTypeDb[] = [];
  for (const entry of DOCUMENT_TYPE_SEARCH_KEYWORDS) {
    if (entry.terms.some((term) => term.toLowerCase().includes(q) || q === term.toLowerCase())) {
      matches.push(entry.type);
    }
  }
  return matches;
}

export async function listDocuments(
  pool: Pool,
  filters: DocumentListFilters,
  access: DocumentAccessScope,
): Promise<{ items: DocumentListItem[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const addParam = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };

  // نطاق الموظف يُضاف دائماً قبل أي مرشِّح من العميل، ولا يمكن لأي طلب
  // (departmentId مختلف، includeDeleted، بحث واسع...) أن يوسّع هذا النطاق.
  if (!access.isAdmin) {
    conditions.push('doc.deleted_at IS NULL');
    conditions.push(`doc.department_id = ${addParam(access.departmentId)}`);
  } else if (filters.deletedOnly) {
    conditions.push('doc.deleted_at IS NOT NULL');
  } else if (!filters.includeDeleted) {
    conditions.push('doc.deleted_at IS NULL');
  }
  if (filters.q) {
    const trimmedQ = filters.q.trim();
    const pattern = addParam(containsPattern(trimmedQ.toLowerCase()));
    const normKey = normalizeReferenceKey(trimmedQ);
    const orClauses: string[] = [
      `lower(doc.reference) LIKE ${pattern} ESCAPE '\\'`,
      `lower(doc.sequence_number) LIKE ${pattern} ESCAPE '\\'`,
      `lower(doc.title) LIKE ${pattern} ESCAPE '\\'`,
      `lower(doc.sender) LIKE ${pattern} ESCAPE '\\'`,
      `lower(doc.recipient) LIKE ${pattern} ESCAPE '\\'`,
      `lower(doc.delivered_to) LIKE ${pattern} ESCAPE '\\'`,
      `doc.notes ILIKE ${pattern} ESCAPE '\\'`,
      `dep.name ILIKE ${pattern} ESCAPE '\\'`,
      `creator.display_name ILIKE ${pattern} ESCAPE '\\'`,
      `lower(creator.username) LIKE ${pattern} ESCAPE '\\'`,
      `updater.display_name ILIKE ${pattern} ESCAPE '\\'`,
      `lower(updater.username) LIKE ${pattern} ESCAPE '\\'`,
      `to_char(doc.transaction_date, 'YYYY-MM-DD') LIKE ${pattern} ESCAPE '\\'`,
      `to_char(doc.transaction_date, 'DD/MM/YYYY') LIKE ${pattern} ESCAPE '\\'`,
      `EXISTS (
         SELECT 1
           FROM document_files sf
           LEFT JOIN users su ON su.id = sf.uploaded_by
          WHERE sf.document_id = doc.id
            AND sf.archived_at IS NULL
            AND (
              sf.original_name ILIKE ${pattern} ESCAPE '\\'
              OR su.display_name ILIKE ${pattern} ESCAPE '\\'
              OR lower(su.username) LIKE ${pattern} ESCAPE '\\'
            )
       )`,
    ];
    if (normKey.length > 0) {
      const normPattern = addParam(containsPattern(normKey));
      orClauses.push(
        `regexp_replace(lower(doc.reference), '[./\\s_-]+', '', 'g') LIKE ${normPattern} ESCAPE '\\'`,
        `regexp_replace(lower(doc.sequence_number), '[./\\s_-]+', '', 'g') LIKE ${normPattern} ESCAPE '\\'`,
      );
    }
    const matchedTypes = matchingDocumentTypesForQuery(trimmedQ);
    if (matchedTypes.length > 0) {
      orClauses.push(`doc.doc_type::text = ANY(${addParam(matchedTypes)})`);
    }
    conditions.push(`(${orClauses.join(' OR ')})`);
  }
  if (filters.allowedTypes) {
    conditions.push(`doc.doc_type = ANY(${addParam(filters.allowedTypes)})`);
  }
  if (filters.types && filters.types.length > 0) {
    conditions.push(`doc.doc_type = ANY(${addParam(filters.types)})`);
  } else if (filters.type) {
    conditions.push(`doc.doc_type = ${addParam(filters.type)}`);
  }
  if (filters.departmentId) conditions.push(`doc.department_id = ${addParam(filters.departmentId)}`);
  if (filters.sender) conditions.push(`btrim(coalesce(doc.sender, '')) = ${addParam(filters.sender)}`);
  if (filters.recipient) conditions.push(`btrim(coalesce(doc.recipient, '')) = ${addParam(filters.recipient)}`);
  if (filters.dateFrom) conditions.push(`doc.transaction_date >= ${addParam(filters.dateFrom)}`);
  if (filters.dateTo) conditions.push(`doc.transaction_date <= ${addParam(filters.dateTo)}`);

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  // عدّاد منفصل: count(*) OVER() كان يعيد صفراً عندما تتجاوز الإزاحة نهاية
  // النتائج، وهو ما كان يفسد إجمالي الصفحات في الواجهة.
  const countResult = await pool.query<{ total: number }>(
    `SELECT count(*)::int AS total
       FROM documents doc
       LEFT JOIN departments dep ON dep.id = doc.department_id
       LEFT JOIN users creator ON creator.id = doc.created_by
       LEFT JOIN users updater ON updater.id = doc.updated_by
       ${where}`,
    params,
  );

  const orderBy = buildOrderBy(filters.sort, filters.order);
  const limit = addParam(filters.pageSize);
  const offset = addParam((filters.page - 1) * filters.pageSize);

  const { rows } = await pool.query<DocumentListRow>(
    `${LIST_SELECT}
     ${where}
     ORDER BY ${orderBy}
     LIMIT ${limit} OFFSET ${offset}`,
    params,
  );

  return {
    items: rows.map((row) => toListItem(row)),
    total: countResult.rows[0]?.total ?? 0,
  };
}

export async function getDocumentById(
  db: Queryable,
  id: string,
  access: DocumentAccessScope,
): Promise<DocumentDetail | null> {
  const params: unknown[] = [id];
  const conditions = ['doc.id = $1'];
  if (!access.isAdmin) {
    // الموظف لا يرى إلا مستندات إدارته، ولا يرى المحذوفة إطلاقاً.
    params.push(access.departmentId);
    conditions.push(`doc.department_id = $${params.length}`);
    conditions.push('doc.deleted_at IS NULL');
  }
  const { rows } = await db.query<DocumentDetailRow>(
    `SELECT doc.id, doc.reference, doc.sequence_number, doc.title, doc.doc_type,
            to_char(doc.transaction_date, 'YYYY-MM-DD') AS transaction_date,
            doc.sender, doc.recipient, doc.delivered_to, doc.department_id, dep.name AS department_name,
            doc.notes,
            (SELECT count(*)::int FROM document_files f WHERE f.document_id = doc.id AND f.archived_at IS NULL) AS files_count,
            creator.display_name AS created_by_name,
            updater.display_name AS updated_by_name,
            deleter.display_name AS deleted_by_name,
            doc.restored_at,
            doc.created_at, doc.updated_at, doc.deleted_at
       FROM documents doc
       LEFT JOIN departments dep ON dep.id = doc.department_id
       LEFT JOIN users creator ON creator.id = doc.created_by
       LEFT JOIN users updater ON updater.id = doc.updated_by
       LEFT JOIN users deleter ON deleter.id = doc.deleted_by
      WHERE ${conditions.join(' AND ')}`,
    params,
  );
  const row = rows[0];
  if (!row) return null;
  const [files, lastEditRes] = await Promise.all([
    listFilesForDocument(db, id),
    db.query<{ actor_name: string | null; created_at: Date }>(
      `SELECT coalesce(u.display_name, a.actor_username) AS actor_name, a.created_at
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.entity_type = 'document'
          AND a.entity_id = $1
          AND a.action IN ('document.updated', 'document.edit_restored')
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 1`,
      [id],
    ),
  ]);
  const lastEdit = lastEditRes.rows[0] ?? null;
  return {
    ...toListItem(row),
    notes: row.notes,
    updatedByName: row.updated_by_name,
    hasEdits: Boolean(lastEdit),
    lastEditedAt: lastEdit ? lastEdit.created_at : null,
    lastEditedByName: lastEdit ? lastEdit.actor_name : null,
    deletedByName: row.deleted_by_name,
    restoredAt: row.restored_at,
    files,
  };
}

export interface DocumentInput {
  reference?: string | null;
  title?: string | null;
  type: DocumentTypeDb;
  date?: string | null;
  sender?: string;
  recipient?: string;
  deliveredTo?: string | null;
  sequenceNumber?: string | null;
  departmentId?: string | null;
  notes?: string;
}

export type DocumentPatch = Partial<DocumentInput>;

const PATCH_COLUMNS: Record<keyof DocumentInput, string> = {
  reference: 'reference',
  title: 'title',
  type: 'doc_type',
  date: 'transaction_date',
  sender: 'sender',
  recipient: 'recipient',
  deliveredTo: 'delivered_to',
  sequenceNumber: 'sequence_number',
  departmentId: 'department_id',
  notes: 'notes',
};

export async function insertDocument(
  db: Queryable,
  input: DocumentInput,
  userId: string,
  access: DocumentAccessScope,
): Promise<string> {
  // إدارة الموظف تأتي من هويته الموثوقة، لا من جسم الطلب. حتى لو أخطأ
  // استدعاء أعلى المستوى، لا يمكن إنشاء مستند موظف في إدارة أخرى.
  const departmentId = access.isAdmin ? input.departmentId : access.departmentId;
  if (!access.isAdmin && !departmentId) {
    throw new Error('employee document requires an assigned department');
  }
  const dateVal = (input.date ?? '').trim() || new Date().toISOString().slice(0, 10);
  const refVal = (input.reference ?? '').trim() || null;
  const titleVal = (input.title ?? '').trim() || null;
  const senderVal = (input.sender ?? '').trim();
  const recipientVal = (input.recipient ?? '').trim();
  const deliveredToVal = (input.deliveredTo ?? '').trim() || null;
  const notesVal = (input.notes ?? '').trim();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO documents
       (reference, title, doc_type, transaction_date, sender, recipient, delivered_to, sequence_number,
        department_id, status, notes, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)
     RETURNING id`,
    [
      refVal,
      titleVal,
      input.type,
      dateVal,
      senderVal,
      recipientVal,
      deliveredToVal,
      input.sequenceNumber,
      departmentId,
      DEFAULT_DOCUMENT_STATUS,
      notesVal,
      userId,
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('failed to insert document');
  return id;
}

export interface DocumentFieldChange {
  field: string;
  before: string | null;
  after: string | null;
  beforeId?: string | null;
  afterId?: string | null;
}

export type DocumentUpdateResult =
  | { status: 'not_found' }
  | { status: 'deleted' }
  | { status: 'department_forbidden' }
  | { status: 'updated'; changedFields: string[]; changes: DocumentFieldChange[] };

function normalizeDiffValue(val: string | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  return val.length > 0 ? val : null;
}

export async function updateDocument(
  db: Queryable,
  id: string,
  patch: DocumentPatch,
  userId: string,
  access: DocumentAccessScope,
): Promise<DocumentUpdateResult> {
  const existingParams: unknown[] = [id];
  let existingScope = '';
  if (!access.isAdmin) {
    existingParams.push(access.departmentId);
    existingScope = ` AND doc.department_id = $${existingParams.length}`;
  }
  const existing = await db.query<{
    reference: string | null;
    sequence_number: string | null;
    title: string | null;
    doc_type: DocumentTypeDb;
    transaction_date: string;
    sender: string;
    recipient: string;
    delivered_to: string | null;
    department_id: string | null;
    department_name: string | null;
    notes: string;
    deleted_at: Date | null;
  }>(
    `SELECT doc.reference, doc.sequence_number, doc.title, doc.doc_type,
            to_char(doc.transaction_date, 'YYYY-MM-DD') AS transaction_date,
            doc.sender, doc.recipient, doc.delivered_to, doc.department_id, dep.name AS department_name,
            doc.notes, doc.deleted_at
       FROM documents doc
       LEFT JOIN departments dep ON dep.id = doc.department_id
      WHERE doc.id = $1${existingScope}`,
    existingParams,
  );
  const existingRow = existing.rows[0];
  if (!existingRow) return { status: 'not_found' };
  if (existingRow.deleted_at) return { status: 'deleted' };

  // لا يمكن للموظف نقل مستنده إلى إدارة أخرى أو إزالته من إدارته.
  if (
    !access.isAdmin &&
    patch.departmentId !== undefined &&
    patch.departmentId !== access.departmentId
  ) {
    return { status: 'department_forbidden' };
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  const changedFields: string[] = [];
  const changes: DocumentFieldChange[] = [];

  for (const key of Object.keys(patch) as (keyof DocumentInput)[]) {
    const value = key === 'departmentId' && !access.isAdmin ? access.departmentId : patch[key];
    if (value === undefined) continue;

    let beforeNorm: string | null;
    let afterNorm: string | null;
    let beforeId: string | null | undefined;
    let afterId: string | null | undefined;
    let isChanged = false;

    if (key === 'departmentId') {
      const currentId = existingRow.department_id ?? null;
      const nextId = (value as string | null) ?? null;
      isChanged = currentId !== nextId;
      if (!isChanged) continue;
      beforeId = currentId;
      afterId = nextId;
      beforeNorm = existingRow.department_name ?? null;
      if (nextId) {
        const depRes = await db.query<{ name: string }>('SELECT name FROM departments WHERE id = $1', [nextId]);
        afterNorm = depRes.rows[0]?.name ?? nextId;
      } else {
        afterNorm = null;
      }
    } else if (key === 'sender' || key === 'recipient' || key === 'notes') {
      const currentRaw = existingRow[key] ?? '';
      const nextRaw = String(value ?? '');
      isChanged = currentRaw !== nextRaw;
      if (!isChanged) continue;
      beforeNorm = normalizeDiffValue(currentRaw);
      afterNorm = normalizeDiffValue(nextRaw);
    } else {
      const columnToCurrent: Record<
        'reference' | 'sequenceNumber' | 'title' | 'type' | 'date' | 'deliveredTo',
        string | null
      > = {
        reference: existingRow.reference,
        sequenceNumber: existingRow.sequence_number,
        title: existingRow.title,
        type: existingRow.doc_type,
        date: existingRow.transaction_date,
        deliveredTo: existingRow.delivered_to,
      };
      beforeNorm = normalizeDiffValue(columnToCurrent[key]);
      afterNorm = normalizeDiffValue(value as string | null);
      isChanged = beforeNorm !== afterNorm;
      if (!isChanged) continue;
    }

    params.push(value);
    sets.push(`${PATCH_COLUMNS[key]} = $${params.length}`);
    changedFields.push(key);
    changes.push({
      field: key,
      before: beforeNorm,
      after: afterNorm,
      ...(beforeId !== undefined ? { beforeId } : {}),
      ...(afterId !== undefined ? { afterId } : {}),
    });
  }

  if (sets.length === 0) return { status: 'updated', changedFields, changes };

  params.push(userId);
  sets.push(`updated_by = $${params.length}`);
  sets.push('updated_at = now()');
  params.push(id);
  const idParam = params.length;
  let scopeSql = '';
  if (!access.isAdmin) {
    params.push(access.departmentId);
    scopeSql = ` AND department_id = $${params.length}`;
  }
  // شرط الإدارة جزء من أمر UPDATE نفسه، لا مجرد فحص سابق في المسار.
  const result = await db.query(
    `UPDATE documents SET ${sets.join(', ')}
      WHERE id = $${idParam} AND deleted_at IS NULL${scopeSql}`,
    params,
  );
  if ((result.rowCount ?? 0) === 0) return { status: 'not_found' };
  return { status: 'updated', changedFields, changes };
}

export interface DocumentHistoryEvent {
  id: string;
  action: string;
  actorUsername: string | null;
  actorDisplayName: string | null;
  details: unknown;
  createdAt: Date;
}

export interface DocumentHistoryResult {
  events: DocumentHistoryEvent[];
  archivedFiles: ArchivedFileRecord[];
}

export async function getDocumentHistory(
  db: Queryable,
  id: string,
  access: DocumentAccessScope,
): Promise<DocumentHistoryResult | null> {
  const params: unknown[] = [id];
  const conditions = ['id = $1'];
  if (!access.isAdmin) {
    params.push(access.departmentId);
    conditions.push(`department_id = $${params.length}`);
    conditions.push('deleted_at IS NULL');
  }
  const docCheck = await db.query<{ id: string }>(
    `SELECT id FROM documents WHERE ${conditions.join(' AND ')}`,
    params,
  );
  if (!docCheck.rows[0]) return null;

  const [eventsRes, archivedFiles] = await Promise.all([
    db.query<{
      id: string;
      action: string;
      actor_username: string | null;
      actor_display_name: string | null;
      details: unknown;
      created_at: Date;
    }>(
      `SELECT a.id, a.action, a.actor_username, u.display_name AS actor_display_name,
              a.details, a.created_at
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE (a.entity_type = 'document' AND a.entity_id = $1)
           OR (
             a.entity_type = 'document_file'
             AND a.details->>'documentId' = $1
             AND a.action IN ('file.uploaded', 'file.replaced', 'file.archived', 'file.deleted', 'file.purged', 'file.restored')
           )
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 200`,
      [id],
    ),
    listArchivedFilesForDocument(db, id),
  ]);

  return {
    events: eventsRes.rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorUsername: row.actor_username,
      actorDisplayName: row.actor_display_name,
      details: row.details,
      createdAt: row.created_at,
    })),
    archivedFiles,
  };
}

export async function getDocumentHistoryEventById(
  db: Queryable,
  documentId: string,
  auditId: string,
  allowCreated = false,
): Promise<DocumentHistoryEvent | null> {
  const actions = allowCreated
    ? `('document.updated', 'document.edit_restored', 'document.created')`
    : `('document.updated', 'document.edit_restored')`;
  const { rows } = await db.query<{
    id: string;
    action: string;
    actor_username: string | null;
    actor_display_name: string | null;
    details: unknown;
    created_at: Date;
  }>(
    `SELECT a.id, a.action, a.actor_username, u.display_name AS actor_display_name,
            a.details, a.created_at
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.actor_user_id
      WHERE a.id = $1::bigint
        AND a.entity_type = 'document'
        AND a.entity_id = $2
        AND a.action IN ${actions}
      LIMIT 1`,
    [auditId, documentId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    action: row.action,
    actorUsername: row.actor_username,
    actorDisplayName: row.actor_display_name,
    details: row.details,
    createdAt: row.created_at,
  };
}

export async function getDocumentHistoryEventsAfter(
  db: Queryable,
  documentId: string,
  pointEvent: { id: string; createdAt: Date },
): Promise<DocumentHistoryEvent[]> {
  const { rows } = await db.query<{
    id: string;
    action: string;
    actor_username: string | null;
    actor_display_name: string | null;
    details: unknown;
    created_at: Date;
  }>(
    `SELECT a.id, a.action, a.actor_username, u.display_name AS actor_display_name,
            a.details, a.created_at
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.actor_user_id
       JOIN audit_log pt ON pt.id = $2::bigint
      WHERE a.entity_type = 'document'
        AND a.entity_id = $1
        AND a.action IN ('document.updated', 'document.edit_restored')
        AND (
          a.created_at > pt.created_at
          OR (a.created_at = pt.created_at AND a.id > pt.id)
        )
      ORDER BY a.created_at DESC, a.id DESC`,
    [documentId, pointEvent.id],
  );
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    actorUsername: row.actor_username,
    actorDisplayName: row.actor_display_name,
    details: row.details,
    createdAt: row.created_at,
  }));
}

export async function getDocumentHistoryEventsFrom(
  db: Queryable,
  documentId: string,
  targetEvent: { id: string; createdAt: Date },
): Promise<DocumentHistoryEvent[]> {
  const { rows } = await db.query<{
    id: string;
    action: string;
    actor_username: string | null;
    actor_display_name: string | null;
    details: unknown;
    created_at: Date;
  }>(
    `SELECT a.id, a.action, a.actor_username, u.display_name AS actor_display_name,
            a.details, a.created_at
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.actor_user_id
       JOIN audit_log pt ON pt.id = $2::bigint
      WHERE a.entity_type = 'document'
        AND a.entity_id = $1
        AND a.action IN ('document.updated', 'document.edit_restored')
        AND (
          a.created_at > pt.created_at
          OR (a.created_at = pt.created_at AND a.id >= pt.id)
        )
      ORDER BY a.created_at DESC, a.id DESC`,
    [documentId, targetEvent.id],
  );
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    actorUsername: row.actor_username,
    actorDisplayName: row.actor_display_name,
    details: row.details,
    createdAt: row.created_at,
  }));
}

export async function listDocumentParties(
  pool: Pool,
  access: DocumentAccessScope,
  allowedTypes?: DocumentTypeDb[],
): Promise<{ senders: string[]; recipients: string[] }> {
  const params: unknown[] = [];
  const conditions: string[] = ['doc.deleted_at IS NULL'];
  const addParam = (val: unknown): string => {
    params.push(val);
    return `$${params.length}`;
  };
  if (!access.isAdmin) {
    conditions.push(`doc.department_id = ${addParam(access.departmentId)}`);
  }
  if (allowedTypes) {
    conditions.push(`doc.doc_type = ANY(${addParam(allowedTypes)})`);
  }
  const where = conditions.join(' AND ');
  const [sendersRes, recipientsRes] = await Promise.all([
    pool.query<{ val: string }>(
      `SELECT DISTINCT btrim(doc.sender) AS val
         FROM documents doc
        WHERE ${where}
          AND doc.sender IS NOT NULL
          AND btrim(doc.sender) <> ''
        ORDER BY val ASC`,
      params,
    ),
    pool.query<{ val: string }>(
      `SELECT DISTINCT btrim(doc.recipient) AS val
         FROM documents doc
        WHERE ${where}
          AND doc.recipient IS NOT NULL
          AND btrim(doc.recipient) <> ''
        ORDER BY val ASC`,
      params,
    ),
  ]);
  return {
    senders: sendersRes.rows.map((r) => r.val),
    recipients: recipientsRes.rows.map((r) => r.val),
  };
}

export async function softDeleteDocument(
  db: Queryable,
  id: string,
  userId: string,
): Promise<'not_found' | 'already_deleted' | 'deleted'> {
  const result = await db.query(
    `UPDATE documents
        SET deleted_at = now(), deleted_by = $2, updated_at = now(), updated_by = $2
      WHERE id = $1 AND deleted_at IS NULL`,
    [id, userId],
  );
  if ((result.rowCount ?? 0) > 0) return 'deleted';
  const existing = await db.query<{ id: string }>('SELECT id FROM documents WHERE id = $1', [id]);
  return existing.rows[0] ? 'already_deleted' : 'not_found';
}

export async function restoreDocument(
  db: Queryable,
  id: string,
  userId: string,
): Promise<'not_found' | 'not_deleted' | 'conflict' | 'restored'> {
  const existing = await db.query<{ deleted_at: Date | null; reference: string }>(
    'SELECT deleted_at, reference FROM documents WHERE id = $1',
    [id],
  );
  const row = existing.rows[0];
  if (!row) return 'not_found';
  if (!row.deleted_at) return 'not_deleted';
  const duplicate = await db.query<{ id: string }>(
    `SELECT id FROM documents
      WHERE lower(reference) = lower($1) AND deleted_at IS NULL AND id <> $2
      LIMIT 1`,
    [row.reference, id],
  );
  if (duplicate.rows.length > 0) return 'conflict';
  await db.query(
    `UPDATE documents
        SET deleted_at = NULL, deleted_by = NULL, restored_at = now(), restored_by = $2,
            updated_at = now(), updated_by = $2
      WHERE id = $1`,
    [id, userId],
  );
  return 'restored';
}

export async function purgeDeletedDocument(
  pool: Pool,
  storage: StorageProvider,
  id: string,
  access: DocumentAccessScope,
): Promise<{ status: 'purged' | 'not_found' | 'not_deleted' | 'forbidden'; reference?: string; title?: string }> {
  const { rows } = await pool.query<{ id: string; reference: string; title: string; deleted_at: Date | null; department_id: string | null }>(
    'SELECT id, reference, title, deleted_at, department_id FROM documents WHERE id = $1',
    [id],
  );
  const doc = rows[0];
  if (!doc) return { status: 'not_found' };
  if (!doc.deleted_at) return { status: 'not_deleted' };
  if (!access.isAdmin && doc.department_id !== access.departmentId) {
    return { status: 'forbidden' };
  }

  const files = await pool.query<{ storage_key: string }>(
    'SELECT storage_key FROM document_files WHERE document_id = $1',
    [id],
  );
  for (const f of files.rows) {
    await storage.deleteObject(f.storage_key).catch(() => {});
  }

  await pool.query('DELETE FROM documents WHERE id = $1', [id]);
  return { status: 'purged', reference: doc.reference, title: doc.title };
}

export async function purgeAllDeletedDocuments(
  pool: Pool,
  storage: StorageProvider,
  access: DocumentAccessScope,
): Promise<{ purgedCount: number }> {
  let query = 'SELECT id FROM documents WHERE deleted_at IS NOT NULL';
  const params: unknown[] = [];
  if (!access.isAdmin) {
    params.push(access.departmentId);
    query += ` AND department_id = $${params.length}`;
  }
  const { rows } = await pool.query<{ id: string }>(query, params);
  let purgedCount = 0;
  for (const row of rows) {
    const res = await purgeDeletedDocument(pool, storage, row.id, access);
    if (res.status === 'purged') purgedCount++;
  }
  return { purgedCount };
}

export async function purgeExpiredDeletedDocuments(
  pool: Pool,
  storage: StorageProvider,
  days = 7,
): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM documents WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => $1)`,
    [days],
  );
  let count = 0;
  for (const row of rows) {
    const files = await pool.query<{ storage_key: string }>(
      'SELECT storage_key FROM document_files WHERE document_id = $1',
      [row.id],
    );
    for (const f of files.rows) {
      await storage.deleteObject(f.storage_key).catch(() => {});
    }
    await pool.query('DELETE FROM documents WHERE id = $1', [row.id]);
    count++;
  }
  return count;
}

export async function batchSoftDeleteDocuments(
  pool: Pool,
  ids: string[],
  userId: string,
  access: DocumentAccessScope,
): Promise<{ deletedCount: number }> {
  let query = `UPDATE documents
      SET deleted_at = now(), deleted_by = $1, updated_at = now(), updated_by = $1
    WHERE id = ANY($2::uuid[]) AND deleted_at IS NULL`;
  const params: unknown[] = [userId, ids];
  if (!access.isAdmin) {
    params.push(access.departmentId);
    query += ` AND department_id = $3`;
  }
  const res = await pool.query(query, params);
  return { deletedCount: res.rowCount ?? 0 };
}

export async function batchRestoreDocuments(
  pool: Pool,
  ids: string[],
  userId: string,
  access: DocumentAccessScope,
): Promise<{ restoredCount: number }> {
  let count = 0;
  for (const id of ids) {
    const { rows } = await pool.query<{ department_id: string | null }>(
      'SELECT department_id FROM documents WHERE id = $1',
      [id],
    );
    if (rows[0] && (access.isAdmin || rows[0].department_id === access.departmentId)) {
      const res = await restoreDocument(pool, id, userId);
      if (res === 'restored') count++;
    }
  }
  return { restoredCount: count };
}

export async function batchPurgeDocuments(
  pool: Pool,
  storage: StorageProvider,
  ids: string[],
  access: DocumentAccessScope,
): Promise<{ purgedCount: number }> {
  let count = 0;
  for (const id of ids) {
    const res = await purgeDeletedDocument(pool, storage, id, access);
    if (res.status === 'purged') count++;
  }
  return { purgedCount: count };
}

export interface ReferenceHint {
  id: string;
  reference: string;
  title: string | null;
  type: DocumentTypeDb;
  date: string;
  exactNormalized: boolean;
}

/** تطبيع الرقم الإشاري للمقارنة المرنّة (تجاهل الفواصل والنقاط والشرطات والفراغات). */
export function normalizeReferenceKey(value: string): string {
  return value.toLowerCase().replace(/[./\s_-]+/g, '');
}

/**
 * التحقق مما إذا كانت توجد معاملة نشطة مطابقة تماماً في جميع الحقول
 * (تاريخ الرسالة، الرقم الإشاري، رقم التسلسل، الموضوع، من، إلى، الملاحظات، والنوع).
 */
export async function findExactDuplicateDocument(
  db: Queryable,
  input: {
    type: DocumentTypeDb;
    date: string;
    reference: string | null;
    sequenceNumber: string | null;
    title: string | null;
    sender: string;
    recipient: string;
    notes: string;
    departmentId: string | null;
  },
  access: DocumentAccessScope,
  excludeId?: string,
): Promise<{ id: string; reference: string | null; title: string | null } | null> {
  const deptId = access.isAdmin ? input.departmentId : access.departmentId;
  const { rows } = await db.query<{
    id: string;
    reference: string | null;
    title: string | null;
  }>(
    `SELECT doc.id, doc.reference, doc.title
       FROM documents doc
      WHERE doc.deleted_at IS NULL
        AND doc.doc_type = $1::document_type
        AND doc.transaction_date = $2::date
        AND lower(btrim(coalesce(doc.reference, ''))) = lower(btrim($3))
        AND lower(btrim(coalesce(doc.sequence_number, ''))) = lower(btrim($4))
        AND lower(btrim(coalesce(doc.title, ''))) = lower(btrim($5))
        AND lower(btrim(coalesce(doc.sender, ''))) = lower(btrim($6))
        AND lower(btrim(coalesce(doc.recipient, ''))) = lower(btrim($7))
        AND lower(btrim(coalesce(doc.notes, ''))) = lower(btrim($8))
        AND doc.department_id IS NOT DISTINCT FROM $9::uuid
        AND ($10::uuid IS NULL OR doc.id <> $10::uuid)
      LIMIT 1`,
    [
      input.type,
      input.date,
      input.reference ?? '',
      input.sequenceNumber ?? '',
      input.title ?? '',
      input.sender ?? '',
      input.recipient ?? '',
      input.notes ?? '',
      deptId,
      excludeId ?? null,
    ],
  );
  return rows[0] ?? null;
}

/**
 * إرجاع اقتراحات للرقم الإشاري أثناء الكتابة مع إبراز التطابقات المطبّعة المتشابهة
 * ضمن نفس السنة فقط (إعادة تعيين سنوية تلقائية للاقتراحات والتحذيرات).
 */
const NON_HINT_SPECIAL_REFERENCES = new Set(['البريد الإلكتروني', 'لا يوجد إشاري']);

export async function findReferenceHints(
  db: Queryable,
  query: string,
  access: DocumentAccessScope,
  excludeId?: string,
  year?: number,
): Promise<{ hints: ReferenceHint[]; exactNormalizedMatch: ReferenceHint | null }> {
  const trimmed = query.trim();
  if (!trimmed || NON_HINT_SPECIAL_REFERENCES.has(trimmed)) {
    return { hints: [], exactNormalizedMatch: null };
  }

  const targetYear =
    typeof year === 'number' && Number.isInteger(year) && year >= 1900 && year <= 2200
      ? year
      : new Date().getFullYear();

  const normKey = normalizeReferenceKey(trimmed);
  const pattern = containsPattern(trimmed);
  const normPattern = normKey.length >= 2 ? containsPattern(normKey) : null;

  const { rows } = await db.query<{
    id: string;
    reference: string;
    title: string | null;
    doc_type: DocumentTypeDb;
    transaction_date: string;
    exact_normalized: boolean;
  }>(
    `SELECT doc.id,
            doc.reference,
            doc.title,
            doc.doc_type,
            to_char(doc.transaction_date, 'YYYY-MM-DD') AS transaction_date,
            ($2 <> '' AND regexp_replace(lower(doc.reference), '[./\\s_-]+', '', 'g') = $2) AS exact_normalized
       FROM documents doc
      WHERE doc.deleted_at IS NULL
        AND doc.reference IS NOT NULL
        AND EXTRACT(YEAR FROM doc.transaction_date)::int = $7::int
        AND ($4::boolean OR doc.department_id = $5)
        AND ($6::uuid IS NULL OR doc.id <> $6)
        AND (
          lower(doc.reference) ILIKE $1 ESCAPE '\\'
          OR ($3::text IS NOT NULL AND regexp_replace(lower(doc.reference), '[./\\s_-]+', '', 'g') ILIKE $3 ESCAPE '\\')
        )
      ORDER BY exact_normalized DESC, doc.transaction_date DESC, doc.created_at DESC
      LIMIT 8`,
    [pattern, normKey, normPattern, access.isAdmin, access.departmentId, excludeId ?? null, targetYear],
  );

  const hints: ReferenceHint[] = rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    title: row.title,
    type: row.doc_type,
    date: row.transaction_date,
    exactNormalized: Boolean(row.exact_normalized),
  }));

  const exactNormalizedMatch = hints.find((h) => h.exactNormalized) ?? null;
  return { hints, exactNormalizedMatch };
}

export interface WorkflowNode {
  linkId: string | null;
  id: string;
  reference: string | null;
  sequenceNumber: string | null;
  title: string | null;
  type: DocumentTypeDb;
  date: string;
  departmentName: string | null;
  relationNote: string;
  depth: number;
  parentId?: string;
  childId?: string;
}

export interface DocumentWorkflowResult {
  current: {
    id: string;
    reference: string | null;
    sequenceNumber: string | null;
    title: string | null;
    type: DocumentTypeDb;
    date: string;
    departmentName: string | null;
  };
  previous: WorkflowNode[];
  next: WorkflowNode[];
  upstream: WorkflowNode[];
  downstream: WorkflowNode[];
}

export async function findLinkCandidates(
  db: Queryable,
  q: string,
  access: DocumentAccessScope,
  excludeId?: string,
  allowedTypes?: DocumentTypeDb[],
): Promise<
  Array<{
    id: string;
    reference: string | null;
    sequenceNumber: string | null;
    title: string | null;
    type: DocumentTypeDb;
    date: string;
    departmentName: string | null;
  }>
> {
  const trimmed = q.trim();
  const params: unknown[] = [
    access.isAdmin,
    access.departmentId,
    excludeId ?? null,
    allowedTypes ?? null,
  ];
  let qCond = '';
  if (trimmed) {
    params.push(containsPattern(trimmed.toLowerCase()));
    const p = `$${params.length}`;
    qCond = ` AND (
      lower(coalesce(doc.reference, '')) LIKE ${p} ESCAPE '\\'
      OR lower(coalesce(doc.sequence_number, '')) LIKE ${p} ESCAPE '\\'
      OR lower(coalesce(doc.title, '')) LIKE ${p} ESCAPE '\\'
      OR doc.notes ILIKE ${p} ESCAPE '\\'
    )`;
  }

  const { rows } = await db.query<{
    id: string;
    reference: string | null;
    sequence_number: string | null;
    title: string | null;
    doc_type: DocumentTypeDb;
    transaction_date: string;
    department_name: string | null;
  }>(
    `SELECT doc.id,
            doc.reference,
            doc.sequence_number,
            doc.title,
            doc.doc_type,
            to_char(doc.transaction_date, 'YYYY-MM-DD') AS transaction_date,
            dep.name AS department_name
       FROM documents doc
       LEFT JOIN departments dep ON dep.id = doc.department_id
      WHERE doc.deleted_at IS NULL
        AND doc.doc_type::text <> 'custody'
        AND ($1::boolean OR doc.department_id = $2)
        AND ($3::uuid IS NULL OR doc.id <> $3)
        AND ($4::text[] IS NULL OR doc.doc_type::text = ANY($4))
        ${qCond}
      ORDER BY doc.transaction_date DESC, doc.created_at DESC
      LIMIT 12`,
    params,
  );

  return rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    sequenceNumber: r.sequence_number,
    title: r.title,
    type: r.doc_type,
    date: r.transaction_date,
    departmentName: r.department_name,
  }));
}

export async function getDocumentWorkflow(
  db: Queryable,
  documentId: string,
  access: DocumentAccessScope,
  allowedTypes?: DocumentTypeDb[],
): Promise<DocumentWorkflowResult | null> {
  const currentRes = await db.query<{
    id: string;
    reference: string | null;
    sequence_number: string | null;
    title: string | null;
    doc_type: DocumentTypeDb;
    transaction_date: string;
    department_name: string | null;
  }>(
    `SELECT doc.id, doc.reference, doc.sequence_number, doc.title, doc.doc_type,
            to_char(doc.transaction_date, 'YYYY-MM-DD') AS transaction_date,
            dep.name AS department_name
       FROM documents doc
       LEFT JOIN departments dep ON dep.id = doc.department_id
      WHERE doc.id = $1
        AND ($2::boolean OR doc.department_id = $3)`,
    [documentId, access.isAdmin, access.departmentId],
  );
  const curRow = currentRes.rows[0];
  if (!curRow) return null;

  const [upRes, downRes] = await Promise.all([
    db.query<{
      link_id: string;
      id: string;
      reference: string | null;
      sequence_number: string | null;
      title: string | null;
      doc_type: DocumentTypeDb;
      transaction_date: string;
      department_name: string | null;
      relation_note: string;
      depth: number;
      child_id: string;
    }>(
      `WITH RECURSIVE up AS (
         SELECT l.id AS link_id,
                l.parent_document_id AS doc_id,
                l.child_document_id AS via_child_id,
                l.relation_note,
                1 AS depth,
                ARRAY[l.child_document_id, l.parent_document_id] AS visited
           FROM document_links l
          WHERE l.child_document_id = $1
         UNION ALL
         SELECT l.id AS link_id,
                l.parent_document_id AS doc_id,
                l.child_document_id AS via_child_id,
                l.relation_note,
                up.depth + 1,
                up.visited || l.parent_document_id
           FROM document_links l
           JOIN up ON l.child_document_id = up.doc_id
          WHERE up.depth < 10
            AND NOT (l.parent_document_id = ANY(up.visited))
       )
       SELECT up.link_id,
              doc.id,
              doc.reference,
              doc.sequence_number,
              doc.title,
              doc.doc_type,
              to_char(doc.transaction_date, 'YYYY-MM-DD') AS transaction_date,
              dep.name AS department_name,
              up.relation_note,
              up.depth,
              up.via_child_id AS child_id
         FROM up
         JOIN documents doc ON doc.id = up.doc_id
         LEFT JOIN departments dep ON dep.id = doc.department_id
        WHERE doc.deleted_at IS NULL
          AND ($2::boolean OR doc.department_id = $3)
          AND ($4::text[] IS NULL OR doc.doc_type::text = ANY($4))
        ORDER BY up.depth DESC, doc.transaction_date ASC, doc.created_at ASC`,
      [documentId, access.isAdmin, access.departmentId, allowedTypes ?? null],
    ),
    db.query<{
      link_id: string;
      id: string;
      reference: string | null;
      sequence_number: string | null;
      title: string | null;
      doc_type: DocumentTypeDb;
      transaction_date: string;
      department_name: string | null;
      relation_note: string;
      depth: number;
      parent_id: string;
    }>(
      `WITH RECURSIVE down AS (
         SELECT l.id AS link_id,
                l.child_document_id AS doc_id,
                l.parent_document_id AS via_parent_id,
                l.relation_note,
                1 AS depth,
                ARRAY[l.parent_document_id, l.child_document_id] AS visited
           FROM document_links l
          WHERE l.parent_document_id = $1
         UNION ALL
         SELECT l.id AS link_id,
                l.child_document_id AS doc_id,
                l.parent_document_id AS via_parent_id,
                l.relation_note,
                down.depth + 1,
                down.visited || l.child_document_id
           FROM document_links l
           JOIN down ON l.parent_document_id = down.doc_id
          WHERE down.depth < 10
            AND NOT (l.child_document_id = ANY(down.visited))
       )
       SELECT down.link_id,
              doc.id,
              doc.reference,
              doc.sequence_number,
              doc.title,
              doc.doc_type,
              to_char(doc.transaction_date, 'YYYY-MM-DD') AS transaction_date,
              dep.name AS department_name,
              down.relation_note,
              down.depth,
              down.via_parent_id AS parent_id
         FROM down
         JOIN documents doc ON doc.id = down.doc_id
         LEFT JOIN departments dep ON dep.id = doc.department_id
        WHERE doc.deleted_at IS NULL
          AND ($2::boolean OR doc.department_id = $3)
          AND ($4::text[] IS NULL OR doc.doc_type::text = ANY($4))
        ORDER BY down.depth ASC, doc.transaction_date ASC, doc.created_at ASC`,
      [documentId, access.isAdmin, access.departmentId, allowedTypes ?? null],
    ),
  ]);

  const mapNode = (r: {
    link_id: string;
    id: string;
    reference: string | null;
    sequence_number: string | null;
    title: string | null;
    doc_type: DocumentTypeDb;
    transaction_date: string;
    department_name: string | null;
    relation_note: string;
    depth: number;
    child_id?: string;
    parent_id?: string;
  }): WorkflowNode => ({
    linkId: r.link_id,
    id: r.id,
    reference: r.reference,
    sequenceNumber: r.sequence_number,
    title: r.title,
    type: r.doc_type,
    date: r.transaction_date,
    departmentName: r.department_name,
    relationNote: r.relation_note || '',
    depth: r.depth,
    ...(r.parent_id ? { parentId: r.parent_id } : {}),
    ...(r.child_id ? { childId: r.child_id } : {}),
  });

  const upstream = upRes.rows.map(mapNode);
  const downstream = downRes.rows.map(mapNode);

  return {
    current: {
      id: curRow.id,
      reference: curRow.reference,
      sequenceNumber: curRow.sequence_number,
      title: curRow.title,
      type: curRow.doc_type,
      date: curRow.transaction_date,
      departmentName: curRow.department_name,
    },
    previous: upstream.filter((n) => n.depth === 1),
    next: downstream.filter((n) => n.depth === 1),
    upstream,
    downstream,
  };
}

export async function createDocumentLink(
  db: Queryable,
  parentId: string,
  childId: string,
  relationNote: string,
  userId: string,
  access: DocumentAccessScope,
): Promise<{ status: 'created'; linkId: string } | { status: 'not_found' | 'self_link' | 'duplicate' | 'cycle' }> {
  if (parentId === childId) return { status: 'self_link' };

  const docsRes = await db.query<{ id: string }>(
    `SELECT id FROM documents
      WHERE id = ANY($1::uuid[])
        AND deleted_at IS NULL
        AND ($2::boolean OR department_id = $3)`,
    [[parentId, childId], access.isAdmin, access.departmentId],
  );
  if (docsRes.rows.length < 2) return { status: 'not_found' };

  const existingPair = await db.query<{ id: string }>(
    `SELECT id FROM document_links WHERE parent_document_id = $1 AND child_document_id = $2 LIMIT 1`,
    [parentId, childId],
  );
  if (existingPair.rows.length > 0) return { status: 'duplicate' };

  // التحقق من عدم حدوث حلقة دائرية (هل childId جد لـ parentId؟)
  const cycleRes = await db.query<{ found: boolean }>(
    `WITH RECURSIVE reach AS (
       SELECT child_document_id AS doc_id, ARRAY[parent_document_id, child_document_id] AS visited
         FROM document_links
        WHERE parent_document_id = $1
       UNION ALL
       SELECT l.child_document_id, reach.visited || l.child_document_id
         FROM document_links l
         JOIN reach ON l.parent_document_id = reach.doc_id
        WHERE array_length(reach.visited, 1) < 25
          AND NOT (l.child_document_id = ANY(reach.visited))
     )
     SELECT EXISTS(SELECT 1 FROM reach WHERE doc_id = $2) AS found`,
    [childId, parentId],
  );
  if (cycleRes.rows[0]?.found) return { status: 'cycle' };

  const inserted = await db.query<{ id: string }>(
    `INSERT INTO document_links (parent_document_id, child_document_id, relation_note, created_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [parentId, childId, relationNote.trim().slice(0, 200), userId],
  );
  return { status: 'created', linkId: inserted.rows[0]!.id };
}

export async function deleteDocumentLink(
  db: Queryable,
  documentId: string,
  linkId: string,
  access: DocumentAccessScope,
): Promise<boolean> {
  const docCheck = await db.query<{ id: string }>(
    `SELECT id FROM documents WHERE id = $1 AND ($2::boolean OR department_id = $3)`,
    [documentId, access.isAdmin, access.departmentId],
  );
  if (docCheck.rows.length === 0) return false;

  const res = await db.query(
    `DELETE FROM document_links
      WHERE id = $1 AND (parent_document_id = $2 OR child_document_id = $2)`,
    [linkId, documentId],
  );
  return (res.rowCount ?? 0) > 0;
}
