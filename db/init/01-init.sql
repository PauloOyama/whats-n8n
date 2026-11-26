-- Executado automaticamente pelo Postgres apenas na PRIMEIRA inicialização
-- (volume postgres_data vazio). Veja docs/arquitetura.md.

CREATE DATABASE n8n;
CREATE DATABASE evolution;
CREATE DATABASE app;

\connect app

ALTER DATABASE app SET timezone TO 'America/Sao_Paulo';
SET TIME ZONE 'America/Sao_Paulo';

-- Mensagens agendadas -------------------------------------------------------
CREATE TABLE scheduled_messages (
    id          BIGSERIAL PRIMARY KEY,
    phone       TEXT        NOT NULL CHECK (phone ~ '^[0-9]{10,15}$'),
    text        TEXT        NOT NULL CHECK (length(text) > 0),
    send_at     TIMESTAMPTZ NOT NULL,
    status      TEXT        NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'canceled')),
    attempts    INT         NOT NULL DEFAULT 0,
    error       TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at     TIMESTAMPTZ
);
CREATE INDEX scheduled_messages_due_idx
    ON scheduled_messages (send_at) WHERE status = 'pending';

-- Regras de resposta automática --------------------------------------------
CREATE TABLE auto_replies (
    id          BIGSERIAL PRIMARY KEY,
    keyword     TEXT    NOT NULL,
    match_type  TEXT    NOT NULL DEFAULT 'contains'
                CHECK (match_type IN ('exact', 'contains', 'starts_with')),
    reply       TEXT    NOT NULL,
    priority    INT     NOT NULL DEFAULT 100,   -- menor = avaliado antes
    active      BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO auto_replies (keyword, match_type, reply, priority) VALUES
  ('menu', 'exact',
   E'📋 *Menu*\n1️⃣ Horário de atendimento\n2️⃣ Falar com uma pessoa\n\nResponda com o número da opção.', 10),
  ('1', 'exact',
   'Atendo de segunda a sexta, das 9h às 18h. 🕘', 20),
  ('2', 'exact',
   'Certo! Assim que eu puder te respondo pessoalmente. 🙂', 20),
  ('horario', 'contains',
   'Atendo de segunda a sexta, das 9h às 18h. 🕘', 50),
  ('horário', 'contains',
   'Atendo de segunda a sexta, das 9h às 18h. 🕘', 50);

-- Log de mensagens (histórico para a IA, cooldown e auditoria) -------------
CREATE TABLE message_log (
    id          BIGSERIAL PRIMARY KEY,
    direction   TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    phone       TEXT NOT NULL,
    text        TEXT,
    source      TEXT NOT NULL CHECK (source IN ('contact', 'rule', 'ai', 'scheduled')),
    message_id  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX message_log_phone_idx ON message_log (phone, created_at DESC);
-- Evita processar a mesma mensagem recebida duas vezes (webhook reenviado)
CREATE UNIQUE INDEX message_log_in_msgid_uidx
    ON message_log (message_id) WHERE direction = 'in' AND message_id IS NOT NULL;
