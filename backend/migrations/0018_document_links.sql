-- 0018_document_links.sql
-- دعم الدورة المستندية: ربط المعاملات السابقة واللاحقة في سلسلة متتابعة

CREATE TABLE IF NOT EXISTS document_links (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  child_document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  relation_note      varchar(200) NOT NULL DEFAULT '',
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_document_id <> child_document_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS document_links_pair_uidx
  ON document_links (parent_document_id, child_document_id);

CREATE INDEX IF NOT EXISTS document_links_parent_idx
  ON document_links (parent_document_id);

CREATE INDEX IF NOT EXISTS document_links_child_idx
  ON document_links (child_document_id);
