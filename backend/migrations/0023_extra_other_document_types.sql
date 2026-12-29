-- 0023_extra_other_document_types.sql
-- إضافة 5 أنواع جديدة ضمن قسم "مستندات أخرى" بنموذج الـ 4 حقول المبسط:
--   * plans: مخططات
--   * bill_of_quantities: جدول كميات
--   * final_handover: لجان استلام النهائي
--   * costs: تكاليف
--   * field_visit_report: تقرير زيارات ميدانية
-- في الإنتاج: تُفعَّل هذه الصلاحيات افتراضياً لقسم "قسم الشبكات" فقط، وتبقى معطّلة لباقي الإدارات القائمة.
-- أما الإدارات الجديدة التي تُنشأ لاحقاً فتبدأ بكافة الصلاحيات مفعّلة افتراضياً (مع إمكانية تعديلها لحظة الإضافة).

ALTER TYPE document_type ADD VALUE IF NOT EXISTS 'plans';
ALTER TYPE document_type ADD VALUE IF NOT EXISTS 'bill_of_quantities';
ALTER TYPE document_type ADD VALUE IF NOT EXISTS 'final_handover';
ALTER TYPE document_type ADD VALUE IF NOT EXISTS 'costs';
ALTER TYPE document_type ADD VALUE IF NOT EXISTS 'field_visit_report';

ALTER TABLE departments
  ALTER COLUMN permissions SET DEFAULT '{incoming,outgoing,other,internal,proposal,minutes,report,plans,bill_of_quantities,final_handover,costs,field_visit_report,delivered_to}';

UPDATE departments
   SET permissions = (
     SELECT array_agg(DISTINCT p ORDER BY p)
       FROM unnest(
         permissions || ARRAY['plans','bill_of_quantities','final_handover','costs','field_visit_report']::text[]
       ) AS p
   )
 WHERE name = 'قسم الشبكات';
