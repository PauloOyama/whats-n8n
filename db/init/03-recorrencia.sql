-- Mensagens recorrentes (todo dia, toda semana, a cada N dias/semanas/meses).
-- Idempotente: roda na primeira inicialização (depois do 02) e pode ser aplicado
-- em instalações existentes com scripts/migrate-db.ps1 | .sh
--
-- Como funciona: cada ocorrência é uma linha normal da fila. Quando uma linha recorrente
-- sai da fila (enviada, ou falhou de vez), o trigger cria a próxima com o mesmo conteúdo.
-- Cancelar a ocorrência pendente para a série; "Enviar de novo" nela retoma a série.

\connect app

ALTER TABLE scheduled_messages
    ADD COLUMN IF NOT EXISTS repeat_every INT,
    ADD COLUMN IF NOT EXISTS repeat_unit  TEXT,
    ADD COLUMN IF NOT EXISTS repeat_until DATE,          -- último dia (horário de Brasília) em que pode sair; NULL = sem fim
    ADD COLUMN IF NOT EXISTS series_id    BIGINT,        -- id da primeira ocorrência
    ADD COLUMN IF NOT EXISTS series_start TIMESTAMPTZ;   -- horário da primeira ocorrência (base do cálculo)

ALTER TABLE scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_repeat_check;
ALTER TABLE scheduled_messages ADD CONSTRAINT scheduled_messages_repeat_check CHECK (
    (repeat_every IS NULL AND repeat_unit IS NULL)
    OR (repeat_every BETWEEN 1 AND 365 AND repeat_unit IN ('day', 'week', 'month'))
);

-- Uma ocorrência por horário em cada série (evita duplicar se uma falha for reenviada)
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_messages_series_uidx
    ON scheduled_messages (series_id, send_at) WHERE series_id IS NOT NULL;

-- Nova linha recorrente: marca o início da série
CREATE OR REPLACE FUNCTION scheduled_messages_series_init() RETURNS trigger AS $$
BEGIN
    IF NEW.repeat_every IS NOT NULL THEN
        NEW.series_id    := coalesce(NEW.series_id, NEW.id);
        NEW.series_start := coalesce(NEW.series_start, NEW.send_at);
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS scheduled_messages_series_init ON scheduled_messages;
CREATE TRIGGER scheduled_messages_series_init
    BEFORE INSERT ON scheduled_messages
    FOR EACH ROW EXECUTE FUNCTION scheduled_messages_series_init();

-- Ocorrência saiu da fila: agenda a próxima
CREATE OR REPLACE FUNCTION scheduled_messages_series_next() RETURNS trigger AS $$
DECLARE
    tz   CONSTANT TEXT := 'America/Sao_Paulo';
    step INTERVAL;
    n    INT := 1;
    nxt  TIMESTAMPTZ;
BEGIN
    step := CASE NEW.repeat_unit
        WHEN 'day'   THEN make_interval(days   => NEW.repeat_every)
        WHEN 'week'  THEN make_interval(weeks  => NEW.repeat_every)
        WHEN 'month' THEN make_interval(months => NEW.repeat_every)
    END;
    -- Conta a partir do início da série (no horário de Brasília), para "todo dia 31" não
    -- escorregar para 28 depois de fevereiro. Pula horários que já passaram (ex.: n8n parado).
    LOOP
        nxt := ((NEW.series_start AT TIME ZONE tz) + step * n) AT TIME ZONE tz;
        EXIT WHEN nxt > NEW.send_at AND nxt > now();
        n := n + 1;
    END LOOP;

    IF NEW.repeat_until IS NOT NULL AND (nxt AT TIME ZONE tz)::date > NEW.repeat_until THEN
        RETURN NEW; -- série terminou
    END IF;

    INSERT INTO scheduled_messages
        (phone, text, send_at, media_type, media_mimetype, media_filename, media_url, media_base64,
         repeat_every, repeat_unit, repeat_until, series_id, series_start)
    VALUES
        (NEW.phone, NEW.text, nxt, NEW.media_type, NEW.media_mimetype, NEW.media_filename, NEW.media_url, NEW.media_base64,
         NEW.repeat_every, NEW.repeat_unit, NEW.repeat_until, NEW.series_id, NEW.series_start)
    ON CONFLICT (series_id, send_at) WHERE series_id IS NOT NULL DO NOTHING;
    RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS scheduled_messages_series_next ON scheduled_messages;
CREATE TRIGGER scheduled_messages_series_next
    AFTER UPDATE OF status ON scheduled_messages
    FOR EACH ROW
    WHEN (NEW.repeat_every IS NOT NULL AND NEW.status IN ('sent', 'failed') AND OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION scheduled_messages_series_next();
