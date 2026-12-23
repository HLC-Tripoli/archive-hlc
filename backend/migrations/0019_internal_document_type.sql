-- 0019_internal_document_type.sql
-- 1. إضافة نوع وثيقة جديد لقيمة التعداد document_type:
--    * internal: مراسلات داخلية (ضمن قسم مستندات أخرى، بـ 4 حقول مبسّطة)
-- 2. منح صلاحية internal افتراضياً لكل الإدارات القائمة كي لا تفقد أي إدارة الوصول.

ALTER TYPE document_type ADD VALUE IF NOT EXISTS 'internal';

ALTER TABLE departments
  ALTER COLUMN permissions SET DEFAULT '{incoming,outgoing,other,internal,proposal,minutes,report}';

UPDATE departments
   SET permissions = array_append(permissions, 'internal')
 WHERE NOT ('internal' = ANY(permissions));
