import type { Pool } from 'pg';
import type { Queryable } from '../db/pool.js';
import type { DocumentAccessScope } from '../lib/access.js';
import { containsPattern } from '../lib/sql.js';
import { listDocuments, type DocumentListFilters, type DocumentTypeDb } from './documents.js';

export interface DashboardStats {
  activeDocuments: number;
  deletedDocuments: number;
  incoming: number;
  outgoing: number;
  other: number;
  otherOnly: number;
  internal: number;
  minutes: number;
  proposal: number;
  report: number;
  plans: number;
  billOfQuantities: number;
  finalHandover: number;
  costs: number;
  fieldVisitReport: number;
  custody: number;
  thisMonth: number;
  departments: number;
  users: number | null;
  recent: Awaited<ReturnType<typeof listDocuments>>['items'];
}

export async function getDashboardStats(
  pool: Pool,
  access: DocumentAccessScope,
  allowedTypes?: DocumentTypeDb[],
): Promise<DashboardStats> {
  const counts = await pool.query<{
    active_documents: number;
    deleted_documents: number;
    incoming: number;
    outgoing: number;
    other: number;
    other_only: number;
    internal: number;
    minutes: number;
    proposal: number;
    report: number;
    plans: number;
    bill_of_quantities: number;
    final_handover: number;
    costs: number;
    field_visit_report: number;
    custody: number;
    this_month: number;
  }>(
    `SELECT
       count(*) FILTER (WHERE deleted_at IS NULL AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS active_documents,
       count(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted_documents,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'incoming' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS incoming,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'outgoing' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS outgoing,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type IN ('other', 'internal', 'minutes', 'proposal', 'report', 'plans', 'bill_of_quantities', 'final_handover', 'costs', 'field_visit_report', 'other_attachments', 'custody') AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS other,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type IN ('other', 'other_attachments') AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS other_only,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'internal' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS internal,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'minutes' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS minutes,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'proposal' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS proposal,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'report' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS report,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'plans' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS plans,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'bill_of_quantities' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS bill_of_quantities,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'final_handover' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS final_handover,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'costs' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS costs,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'field_visit_report' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS field_visit_report,
       count(*) FILTER (WHERE deleted_at IS NULL AND doc_type = 'custody' AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS custody,
       count(*) FILTER (WHERE deleted_at IS NULL AND created_at >= date_trunc('month', now()) AND ($2::text[] IS NULL OR doc_type::text = ANY($2)))::int AS this_month
     FROM documents
     WHERE ($1::uuid IS NULL OR department_id = $1)`,
    [access.departmentId, allowedTypes ?? null],
  );

  const departments = access.isAdmin
    ? await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM departments')
    : null;
  const row = counts.rows[0];

  const users = access.isAdmin
    ? await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM users WHERE is_active')
    : null;

  const recent = await listDocuments(
    pool,
    {
      allowedTypes,
      includeDeleted: false,
      sort: 'createdAt',
      order: 'desc',
      page: 1,
      pageSize: 5,
    },
    access,
  );

  return {
    activeDocuments: row?.active_documents ?? 0,
    // الموظف لا يرى سلة المحذوفات ولا إحصاءاتها؛ المدير يراها عالمية.
    deletedDocuments: access.isAdmin ? (row?.deleted_documents ?? 0) : 0,
    incoming: row?.incoming ?? 0,
    outgoing: row?.outgoing ?? 0,
    other: row?.other ?? 0,
    otherOnly: row?.other_only ?? 0,
    internal: row?.internal ?? 0,
    minutes: row?.minutes ?? 0,
    proposal: row?.proposal ?? 0,
    report: row?.report ?? 0,
    plans: row?.plans ?? 0,
    billOfQuantities: row?.bill_of_quantities ?? 0,
    finalHandover: row?.final_handover ?? 0,
    costs: row?.costs ?? 0,
    fieldVisitReport: row?.field_visit_report ?? 0,
    custody: row?.custody ?? 0,
    thisMonth: row?.this_month ?? 0,
    // الموظف يرى إدارته الحالية فقط (واحدة)، والمدير يرى العدد العالمي.
    departments: access.isAdmin ? (departments?.rows[0]?.count ?? 0) : 1,
    users: users?.rows[0]?.count ?? null,
    recent: recent.items,
  };
}

export interface StatsBreakdownMonth {
  month: string;
  monthNumber: number;
  count: number;
}

export interface StatsBreakdownYear {
  year: number;
  total: number;
  months: StatsBreakdownMonth[];
}

export interface StatsBreakdown {
  total: number;
  years: StatsBreakdownYear[];
}

export async function getStatsBreakdown(
  pool: Pool,
  access: DocumentAccessScope,
  allowedTypes?: DocumentTypeDb[],
): Promise<StatsBreakdown> {
  const { rows } = await pool.query<{
    year: number;
    month_num: number;
    month: string;
    count: number;
  }>(
    `SELECT EXTRACT(YEAR FROM COALESCE(transaction_date, created_at::date))::int AS year,
            EXTRACT(MONTH FROM COALESCE(transaction_date, created_at::date))::int AS month_num,
            to_char(date_trunc('month', COALESCE(transaction_date, created_at::date)), 'YYYY-MM') AS month,
            count(*)::int AS count
       FROM documents
      WHERE deleted_at IS NULL
        AND ($1::uuid IS NULL OR department_id = $1)
        AND ($2::text[] IS NULL OR doc_type::text = ANY($2))
      GROUP BY 1, 2, 3
      ORDER BY 1 DESC, 2 DESC`,
    [access.departmentId, allowedTypes ?? null],
  );

  const yearMap = new Map<number, StatsBreakdownYear>();
  let total = 0;
  for (const row of rows) {
    total += row.count;
    let entry = yearMap.get(row.year);
    if (!entry) {
      entry = { year: row.year, total: 0, months: [] };
      yearMap.set(row.year, entry);
    }
    entry.total += row.count;
    entry.months.push({
      month: row.month,
      monthNumber: row.month_num,
      count: row.count,
    });
  }

  return {
    total,
    years: Array.from(yearMap.values()),
  };
}

export interface ReportSummaryFilters {
  q?: string;
  type?: DocumentListFilters['type'];
  departmentId?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface ReportSummary {
  total: number;
  byType: Array<{ type: string; count: number }>;
  byDepartment: Array<{ department: string; count: number }>;
  byMonth: Array<{ month: string; count: number }>;
}

function buildFilterClause(
  filters: ReportSummaryFilters,
  params: unknown[],
  access: DocumentAccessScope,
): string {
  const conditions: string[] = ['doc.deleted_at IS NULL'];
  const addParam = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  // نطاق الإدارة يُطبَّق قبل مرشِّح العميل؛ اختيار إدارة أخرى يضيف شرطاً
  // متناقضاً فيعطي نتيجة فارغة بدلاً من كشف بيانات إدارة غير مسموحة.
  if (!access.isAdmin) {
    conditions.push(`doc.department_id = ${addParam(access.departmentId)}`);
  }
  if (filters.q) {
    const pattern = addParam(containsPattern(filters.q));
    conditions.push(
      `(doc.reference ILIKE ${pattern} ESCAPE '\\' OR doc.sequence_number ILIKE ${pattern} ESCAPE '\\' ` +
        `OR doc.title ILIKE ${pattern} ESCAPE '\\' ` +
        `OR doc.sender ILIKE ${pattern} ESCAPE '\\' OR doc.recipient ILIKE ${pattern} ESCAPE '\\' ` +
        `OR doc.notes ILIKE ${pattern} ESCAPE '\\' ` +
        `OR dep.name ILIKE ${pattern} ESCAPE '\\')`,
    );
  }
  if (filters.type) conditions.push(`doc.doc_type = ${addParam(filters.type)}`);
  if (filters.departmentId) conditions.push(`doc.department_id = ${addParam(filters.departmentId)}`);
  if (filters.dateFrom) conditions.push(`doc.transaction_date >= ${addParam(filters.dateFrom)}`);
  if (filters.dateTo) conditions.push(`doc.transaction_date <= ${addParam(filters.dateTo)}`);
  return `WHERE ${conditions.join(' AND ')}`;
}

export async function getReportSummary(
  pool: Pool,
  filters: ReportSummaryFilters,
  access: DocumentAccessScope,
): Promise<ReportSummary> {
  const baseParams: unknown[] = [];
  const where = buildFilterClause(filters, baseParams, access);

  const [typeRows, departmentRows, monthRows] = await Promise.all([
    pool.query<{ type: string; count: number }>(
      `SELECT doc.doc_type::text AS type, count(*)::int AS count
         FROM documents doc LEFT JOIN departments dep ON dep.id = doc.department_id
         ${where} GROUP BY doc.doc_type ORDER BY doc.doc_type`,
      baseParams,
    ),
    pool.query<{ department: string; count: number }>(
      `SELECT COALESCE(dep.name, 'غير محددة') AS department, count(*)::int AS count
         FROM documents doc LEFT JOIN departments dep ON dep.id = doc.department_id
         ${where} GROUP BY COALESCE(dep.name, 'غير محددة') ORDER BY count DESC LIMIT 20`,
      baseParams,
    ),
    pool.query<{ month: string; count: number }>(
      `SELECT to_char(date_trunc('month', doc.transaction_date), 'YYYY-MM') AS month, count(*)::int AS count
         FROM documents doc LEFT JOIN departments dep ON dep.id = doc.department_id
         ${where} AND doc.transaction_date >= date_trunc('month', now()) - interval '11 months'
        GROUP BY 1 ORDER BY 1 ASC`,
      baseParams,
    ),
  ]);

  const total = typeRows.rows.reduce((sum, row) => sum + row.count, 0);
  return {
    total,
    byType: typeRows.rows,
    byDepartment: departmentRows.rows,
    byMonth: monthRows.rows,
  };
}

export interface CsvExportRow {
  reference: string;
  sequence_number: string | null;
  title: string;
  type: string;
  date: string;
  sender: string;
  recipient: string;
  department: string;
  notes: string;
  files_count: number;
  created_at: Date;
}

/** يجمع صفوف التقرير للتصدير (بحد أقصى ثابت لحماية الذاكرة). */
export async function collectDocumentsForCsv(
  db: Queryable,
  filters: ReportSummaryFilters,
  limit: number,
  access: DocumentAccessScope,
): Promise<CsvExportRow[]> {
  const params: unknown[] = [];
  const where = buildFilterClause(filters, params, access);
  params.push(limit);
  const { rows } = await db.query<CsvExportRow>(
    `SELECT doc.reference, doc.sequence_number, doc.title, doc.doc_type::text AS type,
            to_char(doc.transaction_date, 'YYYY-MM-DD') AS date,
            doc.sender, doc.recipient,
            COALESCE(dep.name, 'غير محددة') AS department,
            doc.notes,
            (SELECT count(*)::int FROM document_files f WHERE f.document_id = doc.id AND f.archived_at IS NULL) AS files_count,
            doc.created_at
       FROM documents doc
       LEFT JOIN departments dep ON dep.id = doc.department_id
       ${where}
      ORDER BY doc.transaction_date DESC, doc.id ASC
      LIMIT $${params.length}`,
    params,
  );
  return rows;
}
