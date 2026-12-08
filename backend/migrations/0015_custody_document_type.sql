-- 0015_custody_document_type.sql
-- إضافة نوع وثيقة جديد لقيمة التعداد document_type:
--   * custody: العُهدة (خاص بمكتب الشؤون الإدارية والمدير)

ALTER TYPE document_type ADD VALUE IF NOT EXISTS 'custody';
