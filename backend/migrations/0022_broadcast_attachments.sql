-- 0022_broadcast_attachments.sql
-- دعم إرفاق الصور وإدراجها داخل نص الإشعارات الجماعية والإعلانات المنبثقة (Markdown).

CREATE TABLE IF NOT EXISTS notification_broadcast_attachments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id   uuid REFERENCES notification_broadcasts(id) ON DELETE CASCADE,
  original_name  text NOT NULL,
  mime_type      text NOT NULL,
  size_bytes     bigint NOT NULL,
  storage_key    text NOT NULL UNIQUE,
  uploaded_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_broadcast_attachments_broadcast_id
  ON notification_broadcast_attachments (broadcast_id)
  WHERE broadcast_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_broadcast_attachments_drafts
  ON notification_broadcast_attachments (uploaded_by, created_at DESC)
  WHERE broadcast_id IS NULL;
