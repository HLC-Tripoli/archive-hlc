-- 0021_popup_broadcasts_and_nonunique_reference.sql
-- 1. السماح بتكرار الرقم الإشاري (مثل "البريد الإلكتروني" أو إعادة الترقيم السنوي في 2027)
--    مع الإبقاء على فهرس غير فريد للبحث السريع.
-- 2. تفعيل جميع صلاحيات الأقسام (بما فيها "سلمت إلى") افتراضياً عند إنشاء أي إدارة جديدة.
-- 3. تطوير نظام الإشعارات الجماعية لدعم:
--    * الإعلانات المنبثقة الكبيرة (is_popup + notifications.dismissed_at)
--    * استهداف الإدارات المحددة والمستخدمين المحددين (departments / users)

DROP INDEX IF EXISTS documents_reference_lower_active_uidx;

CREATE INDEX IF NOT EXISTS documents_reference_lower_active_idx
  ON documents (lower(reference))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS documents_date_year_idx
  ON documents ((EXTRACT(YEAR FROM transaction_date)::int))
  WHERE deleted_at IS NULL;

ALTER TABLE departments
  ALTER COLUMN permissions SET DEFAULT '{incoming,outgoing,other,internal,proposal,minutes,report,delivered_to}';

ALTER TABLE notification_broadcasts
  DROP CONSTRAINT IF EXISTS notification_broadcasts_audience_check;

ALTER TABLE notification_broadcasts
  ADD CONSTRAINT notification_broadcasts_audience_check
  CHECK (audience IN ('all', 'employees', 'admins', 'departments', 'users'));

ALTER TABLE notification_broadcasts
  ADD COLUMN IF NOT EXISTS is_popup boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS target_department_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS target_user_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS dismissed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_notifications_pending_popups
  ON notifications (user_id, created_at DESC)
  WHERE type = 'broadcast' AND dismissed_at IS NULL;
