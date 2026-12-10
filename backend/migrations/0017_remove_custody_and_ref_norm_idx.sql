-- 0017_remove_custody_and_ref_norm_idx.sql
-- 1. إزالة صلاحية "custody" (العُهدة) من صلاحيات الإدارات.
-- 2. إضافة فهرس على الرقم الإشاري المطبَّع (بدون / أو . أو - أو فراغات) لاكتشاف التكرار المتشابه بسرعة.

UPDATE departments
   SET permissions = array_remove(permissions, 'custody')
 WHERE 'custody' = ANY(permissions);

CREATE INDEX IF NOT EXISTS documents_reference_norm_idx
  ON documents (regexp_replace(lower(reference), '[./\s_-]+', '', 'g'))
  WHERE deleted_at IS NULL AND reference IS NOT NULL;
