-- 0016_department_permissions_and_delivered_to.sql
-- 1. إضافة عمود صلاحيات الإدارات (أنواع المعاملات والميزات المتاحة للإدارة)
-- 2. إضافة حقل "سلمت إلى" (delivered_to) للمراسلات الواردة

ALTER TABLE departments
  ADD COLUMN IF NOT EXISTS permissions text[] NOT NULL
  DEFAULT '{incoming,outgoing,other,proposal,minutes,report}';

UPDATE departments
   SET permissions = array_append(permissions, 'custody')
 WHERE name = 'الشؤون الإدارية'
   AND NOT ('custody' = ANY(permissions));

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS delivered_to varchar(200);
