-- Grupos como destino + envio de mídia (fotos, vídeos e documentos).
-- Idempotente: roda na primeira inicialização (depois do 01-init.sql) e pode ser
-- aplicado em instalações existentes com scripts/migrate-db.ps1 | .sh

\connect app

-- Destino pode ser telefone (só dígitos) ou ID de grupo (...@g.us)
ALTER TABLE scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_phone_check;
ALTER TABLE scheduled_messages ADD CONSTRAINT scheduled_messages_phone_check
    CHECK (phone ~ '^[0-9]{10,15}$' OR phone ~ '^[0-9-]+@g\.us$');

-- Mídia opcional; com mídia, o texto vira legenda e pode ficar vazio
ALTER TABLE scheduled_messages
    ADD COLUMN IF NOT EXISTS media_type     TEXT CHECK (media_type IN ('image', 'video', 'document')),
    ADD COLUMN IF NOT EXISTS media_mimetype TEXT,
    ADD COLUMN IF NOT EXISTS media_filename TEXT,
    ADD COLUMN IF NOT EXISTS media_url      TEXT,
    ADD COLUMN IF NOT EXISTS media_base64   TEXT;

ALTER TABLE scheduled_messages ALTER COLUMN text DROP NOT NULL;
ALTER TABLE scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_text_check;
ALTER TABLE scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_content_check;
ALTER TABLE scheduled_messages ADD CONSTRAINT scheduled_messages_content_check
    CHECK (coalesce(length(text), 0) > 0 OR media_type IS NOT NULL);
ALTER TABLE scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_media_check;
ALTER TABLE scheduled_messages ADD CONSTRAINT scheduled_messages_media_check
    CHECK (media_type IS NULL OR media_url IS NOT NULL OR media_base64 IS NOT NULL);

-- Cache dos grupos do WhatsApp (sincronizado pelo workflow 04)
CREATE TABLE IF NOT EXISTS whatsapp_groups (
    id          TEXT PRIMARY KEY,           -- ex.: 120363025246125486@g.us
    subject     TEXT NOT NULL,              -- nome do grupo
    size        INT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS whatsapp_groups_subject_idx ON whatsapp_groups (lower(btrim(subject)));
