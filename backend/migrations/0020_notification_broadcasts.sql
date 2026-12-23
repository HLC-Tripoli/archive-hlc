-- 0020_notification_broadcasts.sql
-- نظام الإشعارات الجماعية: إرسال إشعار من المدير للموظفين أو المديرين أو الكل
-- مع سجل محفوظ وحذف فردي وجماعي متتالٍ (ON DELETE CASCADE).

CREATE TABLE IF NOT EXISTS notification_broadcasts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title           varchar(255) NOT NULL,
  body            text NOT NULL,
  audience        varchar(20) NOT NULL CHECK (audience IN ('all', 'employees', 'admins')),
  sent_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  recipient_count integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_broadcasts_created
  ON notification_broadcasts (created_at DESC);

ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS broadcast_id uuid REFERENCES notification_broadcasts(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_notifications_broadcast_id
  ON notifications (broadcast_id)
  WHERE broadcast_id IS NOT NULL;
