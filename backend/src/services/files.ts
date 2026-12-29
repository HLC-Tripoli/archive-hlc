import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Pool } from 'pg';
import type { AppConfig } from '../config.js';
import type { Queryable } from '../db/pool.js';
import type { DocumentAccessScope } from '../lib/access.js';
import { ApiError } from '../lib/errors.js';
import {
  candidatePathFor,
  type AttachmentOptimizer,
} from './optimization/optimizer.js';
import { validateOptimizedCandidate } from './optimization/validate.js';
import type { StorageProvider } from './storage/types.js';
import { getMimeTypeForExtension, getActiveAllowedExtensions } from './fileTypes.js';
import { getUploadMaxMb } from './settings.js';

/**
 * أنواع المرفقات المسموحة: الامتداد -> نوع المحتوى المعتمد.
 * يُشتق نوع المحتوى المخزَّن من الامتداد وليس من قيمة العميل،
 * كما يُفحص أن النوع المعلن من المتصفح لا يتعارض مع الفئة المتوقعة.
 */
export const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  rtf: 'application/rtf',
  txt: 'text/plain',
  csv: 'text/csv',
};

export const ALLOWED_EXTENSIONS = Object.keys(MIME_BY_EXTENSION);

export function extensionOf(filename: string): string | null {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(filename.trim());
  return match ? match[1]!.toLowerCase() : null;
}

export function sanitizeOriginalName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  // إزالة أحرف التحكم (حماية من حقن الترويسات) ثم تحديد الطول.
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (cleaned.length > 0 ? cleaned : 'ملف').slice(0, 300);
}

export async function resolveMimeType(
  filename: string,
  pool?: Queryable,
): Promise<{ extension: string; mimeType: string }> {
  const extension = extensionOf(filename);
  if (!extension) {
    throw ApiError.badRequest('unsupported_file_type', 'الملف لا يحتوي على امتداد صالح.');
  }
  const mimeType = await getMimeTypeForExtension(extension, pool);
  if (!mimeType) {
    const active = await getActiveAllowedExtensions(pool).catch(() => ALLOWED_EXTENSIONS);
    throw ApiError.badRequest(
      'unsupported_file_type',
      `نوع الملف (.${extension}) غير مدعوم أو تم تعطيله في إعدادات المنظومة. الأنواع المسموحة: ${active.join(', ')}`,
    );
  }
  return { extension, mimeType };
}

/**
 * مفتاح التخزين الداخلي: مسار نسبي مولَّد بالكامل من الخادم
 * (لا يدخل اسم الملف الأصلي في المسار إطلاقاً)، وهو نفس الشكل لمزوّد
 * التخزين المحلي والنسخة الوهمية في الاختبارات.
 */
export function buildStorageKey(documentId: string, fileId: string, extension: string): string {
  return `documents/${documentId}/${fileId}.${extension}`;
}

function encodedFilenameDisposition(type: 'attachment' | 'inline', filename: string): string {
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'file';
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function attachmentContentDisposition(filename: string): string {
  return encodedFilenameDisposition('attachment', filename);
}

/** ترويسة عرض داخل المتصفح: تُستخدم فقط مع أنواع محتوى سلبية مسموحة. */
export function inlineContentDisposition(filename: string): string {
  return encodedFilenameDisposition('inline', filename);
}

/**
 * أنواع المرفقات التي يمكن عرضها داخل المتصفح بأمان (PDF وصور نقطية سلبية).
 * لا تُعرض HTML/CSV/Office/النصوص لأنها قد تنفّذ محتوى نشطاً أو تُحمَّل كملف.
 */
export const INLINE_PREVIEW_MIME_TYPES: readonly string[] = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
];

export function isInlinePreviewable(mimeType: string): boolean {
  return INLINE_PREVIEW_MIME_TYPES.includes(mimeType);
}

export interface FileRecordPublic {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string | null;
  createdAt: Date;
  uploadedByName: string | null;
}

interface FileRow {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: string | number;
  checksum_sha256: string | null;
  created_at: Date;
  uploaded_by_name: string | null;
}

function toFileRecord(row: FileRow): FileRecordPublic {
  return {
    id: row.id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    checksumSha256: row.checksum_sha256,
    createdAt: row.created_at,
    uploadedByName: row.uploaded_by_name,
  };
}

export async function listFilesForDocument(db: Queryable, documentId: string): Promise<FileRecordPublic[]> {
  const { rows } = await db.query<FileRow>(
    `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.checksum_sha256, f.created_at,
            uploader.display_name AS uploaded_by_name
       FROM document_files f
       LEFT JOIN users uploader ON uploader.id = f.uploaded_by
      WHERE f.document_id = $1
        AND f.archived_at IS NULL
      ORDER BY f.created_at ASC`,
    [documentId],
  );
  return rows.map(toFileRecord);
}

export interface ArchivedFileRecord {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
  uploadedByName: string | null;
  archivedAt: Date;
  archivedByName: string | null;
  archivedReason: string | null;
  replacedByFileId: string | null;
}

export async function listArchivedFilesForDocument(
  db: Queryable,
  documentId: string,
): Promise<ArchivedFileRecord[]> {
  const { rows } = await db.query<{
    id: string;
    original_name: string;
    mime_type: string;
    size_bytes: string | number;
    created_at: Date;
    uploaded_by_name: string | null;
    archived_at: Date;
    archived_by_name: string | null;
    archived_reason: string | null;
    replaced_by_file_id: string | null;
  }>(
    `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.created_at,
            uploader.display_name AS uploaded_by_name,
            f.archived_at,
            archiver.display_name AS archived_by_name,
            f.archived_reason,
            f.replaced_by_file_id
       FROM document_files f
       LEFT JOIN users uploader ON uploader.id = f.uploaded_by
       LEFT JOIN users archiver ON archiver.id = f.archived_by
      WHERE f.document_id = $1
        AND f.archived_at IS NOT NULL
      ORDER BY f.archived_at DESC, f.created_at DESC`,
    [documentId],
  );
  return rows.map((row) => ({
    id: row.id,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    createdAt: row.created_at,
    uploadedByName: row.uploaded_by_name,
    archivedAt: row.archived_at,
    archivedByName: row.archived_by_name,
    archivedReason: row.archived_reason,
    replacedByFileId: row.replaced_by_file_id,
  }));
}

export interface DuplicateFileMatch {
  documentId: string;
  reference: string | null;
  title: string | null;
  type: string;
  fileName: string;
}

export async function findDuplicateFilesByChecksum(
  db: Queryable,
  checksumSha256: string,
  access: DocumentAccessScope,
): Promise<DuplicateFileMatch[]> {
  const { rows } = await db.query<{
    document_id: string;
    reference: string | null;
    title: string | null;
    type: string;
    file_name: string;
  }>(
    `SELECT doc.id AS document_id, doc.reference, doc.title, doc.doc_type::text AS type,
            f.original_name AS file_name
       FROM document_files f
       JOIN documents doc ON doc.id = f.document_id
      WHERE f.archived_at IS NULL
        AND doc.deleted_at IS NULL
        AND ($2::boolean OR doc.department_id = $3)
        AND (f.checksum_sha256 = $1 OR f.original_checksum_sha256 = $1)
      ORDER BY f.created_at DESC
      LIMIT 10`,
    [checksumSha256.toLowerCase(), access.isAdmin, access.departmentId],
  );
  return rows.map((row) => ({
    documentId: row.document_id,
    reference: row.reference,
    title: row.title,
    type: row.type,
    fileName: row.file_name,
  }));
}

export interface StoredFileWithDocument {
  file: FileRecordPublic & {
    storageKey: string;
    storageProvider: string;
    documentId: string;
    archivedAt: Date | null;
  };
  document: { id: string; reference: string; type: string; deletedAt: Date | null };
}

export async function getFileWithDocument(
  db: Queryable,
  fileId: string,
  access: DocumentAccessScope,
): Promise<StoredFileWithDocument | null> {
  const { rows } = await db.query<FileRow & {
    storage_key: string;
    storage_provider: string;
    document_id: string;
    archived_at: Date | null;
    doc_reference: string;
    doc_type: string;
    doc_deleted_at: Date | null;
  }>(
    `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.checksum_sha256, f.created_at,
            f.storage_key, f.storage_provider, f.document_id, f.archived_at,
            uploader.display_name AS uploaded_by_name,
            doc.reference AS doc_reference, doc.doc_type::text AS doc_type, doc.deleted_at AS doc_deleted_at
       FROM document_files f
       JOIN documents doc ON doc.id = f.document_id
       LEFT JOIN users uploader ON uploader.id = f.uploaded_by
      WHERE f.id = $1
        AND ($2::boolean OR doc.department_id = $3)`,
    [fileId, access.isAdmin, access.departmentId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    file: {
      ...toFileRecord(row),
      storageKey: row.storage_key,
      storageProvider: row.storage_provider,
      documentId: row.document_id,
      archivedAt: row.archived_at,
    },
    document: {
      id: row.document_id,
      reference: row.doc_reference,
      type: row.doc_type,
      deletedAt: row.doc_deleted_at,
    },
  };
}

export async function archiveFileRow(
  db: Queryable,
  fileId: string,
  userId: string,
  reason: 'removed' | 'replaced',
  replacedByFileId: string | null = null,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE document_files
        SET archived_at = now(),
            archived_by = $2,
            archived_reason = $3,
            replaced_by_file_id = $4
      WHERE id = $1 AND archived_at IS NULL`,
    [fileId, userId, reason, replacedByFileId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function deleteFileRow(db: Queryable, fileId: string): Promise<boolean> {
  const result = await db.query('DELETE FROM document_files WHERE id = $1', [fileId]);
  return (result.rowCount ?? 0) > 0;
}

export interface RestoreArchivedFileDeps {
  pool: Pool;
  storage: StorageProvider;
}

export interface RestoreArchivedFileInput {
  fileId: string;
  userId: string;
  access: DocumentAccessScope;
  assertDocTypeAllowed?: (docType: string) => void;
}

/**
 * يعيد المرفق المؤرشف إلى الحالة النشطة مباشرةً، مع حذف المرفقات الأحدث
 * وأحداث سجل المرفقات الأحدث من نقطة الأرشفة (تراجع حقيقي إلى هذه النسخة).
 */
export async function restoreArchivedFile(
  deps: RestoreArchivedFileDeps,
  input: RestoreArchivedFileInput,
): Promise<FileRecordPublic & { documentId: string; restoredFromFileId: string; removedCount: number; deletedAuditCount: number }> {
  const client = await deps.pool.connect();
  let removedKeys: string[] = [];
  let result: FileRecordPublic & { documentId: string; restoredFromFileId: string; removedCount: number; deletedAuditCount: number };
  try {
    await client.query('BEGIN');
    const { rows: srcRows } = await client.query<{
      id: string;
      document_id: string;
      original_name: string;
      mime_type: string;
      size_bytes: string | number;
      checksum_sha256: string | null;
      storage_provider: string;
      storage_key: string;
      archived_at: Date | null;
      replaced_by_file_id: string | null;
      created_at: Date;
      doc_type: string;
      doc_deleted_at: Date | null;
    }>(
      `SELECT f.id, f.document_id, f.original_name, f.mime_type, f.size_bytes,
              f.checksum_sha256, f.storage_provider, f.storage_key,
              f.archived_at, f.replaced_by_file_id, f.created_at,
              doc.doc_type::text AS doc_type, doc.deleted_at AS doc_deleted_at
         FROM document_files f
         JOIN documents doc ON doc.id = f.document_id
        WHERE f.id = $1
          AND ($2::boolean OR doc.department_id = $3)
        FOR UPDATE OF f`,
      [input.fileId, input.access.isAdmin, input.access.departmentId],
    );
    const src = srcRows[0];
    if (!src || src.doc_deleted_at) {
      throw ApiError.notFound('الملف غير موجود.');
    }
    input.assertDocTypeAllowed?.(src.doc_type);
    if (!src.archived_at) {
      throw ApiError.conflict('file_not_archived', 'هذا المرفق نشط بالفعل ولا يحتاج إلى استعادة.');
    }

    // إعادة تفعيل النسخة المؤرشفة وفك أي ربط سابق بسلسلة الاستبدال قبل حذف النسخ الأحدث
    await client.query(
      `UPDATE document_files
          SET archived_at = NULL,
              archived_reason = NULL,
              archived_by = NULL,
              replaced_by_file_id = NULL
        WHERE id = $1`,
      [src.id],
    );

    // حذف المرفقات الأحدث: نتتبع سلسلة replaced_by_file_id بدقة (بدءاً من البديل المباشر)
    // بالإضافة إلى أي مرفقات أُضيفت أو أُرشفَت بعد تاريخ أرشفة هذه النسخة.
    const toRemoveRes = await client.query<{ id: string; storage_key: string }>(
      `WITH RECURSIVE chain AS (
         SELECT id, replaced_by_file_id
           FROM document_files
          WHERE id = $4::uuid
            AND document_id = $1
         UNION
         SELECT f.id, f.replaced_by_file_id
           FROM document_files f
           JOIN chain c ON f.id = c.replaced_by_file_id
          WHERE f.document_id = $1
       )
       DELETE FROM document_files
        WHERE document_id = $1
          AND id <> $2
          AND (
            id IN (SELECT id FROM chain)
            OR (archived_at IS NULL AND created_at >= $3)
            OR (archived_at IS NOT NULL AND archived_at > $3)
          )
        RETURNING id, storage_key`,
      [src.document_id, src.id, src.archived_at, src.replaced_by_file_id],
    );
    removedKeys = toRemoveRes.rows.map((r) => r.storage_key);

    // حذف أحداث المرفقات الأحدث من نقطة الأرشفة في سجل التدقيق
    const delAuditRes = await client.query(
      `DELETE FROM audit_log
        WHERE entity_type = 'document_file'
          AND details->>'documentId' = $1
          AND action IN ('file.uploaded', 'file.replaced', 'file.archived', 'file.deleted', 'file.purged', 'file.restored')
          AND created_at >= $2`,
      [src.document_id, src.archived_at],
    );

    await client.query(
      'UPDATE documents SET updated_by = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL',
      [src.document_id, input.userId],
    );

    await client.query('COMMIT');
    result = {
      id: src.id,
      documentId: src.document_id,
      restoredFromFileId: src.id,
      originalName: src.original_name,
      mimeType: src.mime_type,
      sizeBytes: Number(src.size_bytes),
      checksumSha256: src.checksum_sha256,
      createdAt: src.created_at,
      uploadedByName: null,
      removedCount: toRemoveRes.rowCount ?? 0,
      deletedAuditCount: delAuditRes.rowCount ?? 0,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  for (const key of removedKeys) {
    const stillRef = await deps.pool.query(
      'SELECT 1 FROM document_files WHERE storage_key = $1 LIMIT 1',
      [key],
    );
    if (stillRef.rowCount === 0) {
      await deps.storage.deleteObject(key).catch(() => undefined);
    }
  }

  return result;
}

export interface StoreAttachmentInput {
  documentId: string;
  userId: string;
  access: DocumentAccessScope;
  stream: Readable & { truncated?: boolean };
  filename: string;
  declaredMimeType?: string;
}

export interface AttachmentLogger {
  debug(payload: Record<string, unknown>, message?: string): void;
  warn(payload: Record<string, unknown>, message?: string): void;
}

export interface StoreAttachmentDeps {
  pool: Pool;
  storage: StorageProvider;
  config: AppConfig;
  optimizer: AttachmentOptimizer;
  logger?: AttachmentLogger;
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}
/**
 * يخزّن مرفقاً جديداً:
 *   1. يتحقق من الامتداد والنوع والحجم.
 *   2. يكتب الملف مؤقتاً على القرص (مع بصمة SHA-256) دون تحميله كاملاً في الذاكرة.
 *   3. يحاول تحسين PDF/الصور المدعومة في ملف مؤقت منفصل، ويتحقق من المرشّح
 *      (السلامة، الحجم الأصغر، بقاء الخصائص) قبل اختياره. أي فشل يعني الرجوع للأصل.
 *   4. يحسب الحجم والبصمة من البايتات المختارة فعلاً، ثم يرفعها ويسجّل السطر.
 *   5. عند فشل التسجيل بعد نجاح الرفع، يحذف الكائن من التخزين (تعويض) كي لا يبقى يتيماً.
 *   6. ينظّف مجلد العمل المؤقت في كل المسارات (نجاحاً أو فشلاً).
 */
export async function storeAttachment(
  deps: StoreAttachmentDeps,
  input: StoreAttachmentInput,
): Promise<FileRecordPublic & { storageKey: string; optimized: boolean }> {
  const { extension, mimeType } = await resolveMimeType(input.filename, deps.pool);
  if (
    input.declaredMimeType &&
    input.declaredMimeType !== 'application/octet-stream' &&
    input.declaredMimeType !== mimeType
  ) {
    const declaredCategory = input.declaredMimeType.split('/')[0];
    const expectedCategory = mimeType.split('/')[0];
    const sameFamily =
      (declaredCategory === 'image' && expectedCategory === 'image') ||
      (declaredCategory === 'text' && expectedCategory === 'text') ||
      input.declaredMimeType === 'application/octet-stream';
    if (!sameFamily) {
      throw ApiError.badRequest(
        'mime_mismatch',
        'نوع المحتوى المعلن للملف لا يطابق امتداده. تأكد من صحة الملف.',
      );
    }
  }

  // وقت الحدث المنطقي للرفع: يُسجَّل كما هو حتى لو استغرق التحسين ثواني.
  const uploadStartedAt = new Date();
  const originalName = sanitizeOriginalName(input.filename);
  const fileId = randomUUID();
  const storageKey = buildStorageKey(input.documentId, fileId, extension);
  const effectiveMaxMb = await getUploadMaxMb(deps.pool, deps.config.uploadMaxMb);
  const maxBytes = effectiveMaxMb * 1024 * 1024;

  await mkdir(deps.config.processingTmpDir, { recursive: true, mode: 0o700 });
  const tempDir = await mkdtemp(path.join(deps.config.processingTmpDir, 'hlc-upload-'));
  const tempPath = path.join(tempDir, `original.${extension}`);
  const candidatePath = candidatePathFor(tempPath, extension);
  let selectedPath = tempPath;
  let optimized = false;
  let originalChecksum: string | null = null;
  let size = 0;

  try {
    const tap = new Transform({
      transform(chunk: Buffer, _encoding, callback): void {
        size += chunk.length;
        if (size > maxBytes) {
          callback(ApiError.payloadTooLarge(`حجم الملف يتجاوز الحد المسموح (${effectiveMaxMb} ميجابايت).`));
          return;
        }
        callback(null, chunk);
      },
    });

    try {
      await pipeline(input.stream, tap, createWriteStream(tempPath));
    } catch (error) {
      if (
        error instanceof ApiError ||
        input.stream.truncated === true ||
        (typeof error === 'object' && error !== null && (error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE')
      ) {
        throw error instanceof ApiError
          ? error
          : ApiError.payloadTooLarge(`حجم الملف يتجاوز الحد المسموح (${effectiveMaxMb} ميجابايت).`);
      }
      throw error;
    }

    if (input.stream.truncated === true) {
      throw ApiError.payloadTooLarge(
        `حجم الملف يتجاوز الحد المسموح (${effectiveMaxMb} ميجابايت).`,
      );
    }

    const originalSize = size;
    const deadline = Date.now() + deps.config.optimizationTimeoutMs;
    try {
      const outcome = await deps.optimizer.produceCandidate({
        sourcePath: tempPath,
        outputPath: candidatePath,
        extension,
        deadline,
      });
      if (outcome.produced) {
        let candidateSize: number | null = null;
        try {
          const info = await lstat(candidatePath);
          if (info.isFile() && !info.isSymbolicLink()) candidateSize = info.size;
        } catch {
          candidateSize = null;
        }
        if (candidateSize === null || candidateSize === 0) {
          deps.logger?.warn({ extension, reason: 'candidate_missing' }, 'attachment optimization skipped');
        } else if (candidateSize >= originalSize) {
          deps.logger?.debug({ extension, reason: 'not_smaller' }, 'attachment optimization skipped');
        } else {
          const validation = await validateOptimizedCandidate({
            originalPath: tempPath,
            candidatePath,
            extension,
            deadline,
          });
          if (validation.valid) {
            originalChecksum = await hashFile(tempPath);
            selectedPath = candidatePath;
            optimized = true;
            deps.logger?.debug(
              { extension, originalSize, storedSize: candidateSize },
              'attachment optimized',
            );
          } else {
            deps.logger?.warn(
              { extension, reason: validation.reason },
              'attachment optimization candidate rejected',
            );
          }
        }
      } else if (outcome.reason !== 'unsupported_type') {
        deps.logger?.debug({ extension, reason: outcome.reason }, 'attachment optimization skipped');
      }
    } catch {
      // فشل غير متوقع في المحسّن لا يفشل الرفع: نستخدم الأصل.
      deps.logger?.warn({ extension, reason: 'optimizer_error' }, 'attachment optimization skipped');
    }

    const finalInfo = await stat(selectedPath);
    if (!finalInfo.isFile() || finalInfo.size <= 0 || finalInfo.size > maxBytes) {
      throw ApiError.badRequest('invalid_file', 'الملف المرفوع فارغ أو غير صالح.');
    }
    const finalSize = finalInfo.size;
    const checksum = await hashFile(selectedPath);
    const resolvedOriginalChecksum = originalChecksum ?? checksum;

    await deps.storage.putObject(storageKey, createReadStream(selectedPath), {
      contentType: mimeType,
      contentLength: finalSize,
    });

    try {
      const { rows } = await deps.pool.query<{ id: string; created_at: Date }>(
        `INSERT INTO document_files
           (document_id, original_name, mime_type, size_bytes, checksum_sha256, original_checksum_sha256,
            storage_provider, storage_key, uploaded_by, created_at)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
           FROM documents doc
          WHERE doc.id = $1
            AND doc.deleted_at IS NULL
            AND ($11::boolean OR doc.department_id = $12)
         RETURNING id, created_at`,
        [
          input.documentId,
          originalName,
          mimeType,
          finalSize,
          checksum,
          resolvedOriginalChecksum,
          deps.storage.name,
          storageKey,
          input.userId,
          uploadStartedAt,
          input.access.isAdmin,
          input.access.departmentId,
        ],
      );
      const row = rows[0];
      if (!row) {
        throw ApiError.notFound('المعاملة غير موجودة.');
      }
      return {
        id: row.id,
        originalName,
        mimeType,
        sizeBytes: finalSize,
        checksumSha256: checksum,
        createdAt: row.created_at,
        uploadedByName: null,
        storageKey,
        optimized,
      };
    } catch (error) {
      // تعويض: حذف الكائن المرفوع كي لا يبقى يتيماً في التخزين.
      await deps.storage.deleteObject(storageKey).catch(() => undefined);
      throw error;
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {
      // لا نسجّل المسار أو نص خطأ نظام الملفات؛ رمز مختصر يكفي للتشخيص.
      deps.logger?.warn({ reason: 'temp_cleanup_failed' }, 'attachment temporary directory cleanup failed');
    });
  }
}
