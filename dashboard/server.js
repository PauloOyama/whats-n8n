// Painel do whats-n8n: API JSON + arquivos estáticos (public/).
// Lê o banco "app" (agendamentos, log, grupos), o banco "n8n" (status dos workflows, só leitura)
// e o banco "evolution" (nomes dos contatos, só leitura). Novos agendamentos são encaminhados
// ao webhook do workflow 01, que continua sendo a única porta de entrada da fila.
import express from 'express';
import multer from 'multer';
import pg from 'pg';
import { FLOWS } from './flows.js';

const env = (k, d) => process.env[k] ?? d;
const PORT = Number(env('PORT', 3000));
const TZ = env('GENERIC_TIMEZONE', 'America/Sao_Paulo');
const EVOLUTION_URL = env('EVOLUTION_URL', 'http://evolution-api:8080');
const EVOLUTION_API_KEY = env('EVOLUTION_API_KEY', '');
const EVOLUTION_INSTANCE = env('EVOLUTION_INSTANCE', 'pessoal');
const N8N_INTERNAL_URL = env('N8N_INTERNAL_URL', 'http://n8n:5678');
const N8N_PUBLIC_URL = env('N8N_PUBLIC_URL', 'http://localhost:5678').replace(/\/$/, '');
const MAX_MB = 50;

const pool = (database) => new pg.Pool({
  host: env('PGHOST', 'postgres'), port: Number(env('PGPORT', 5432)),
  user: env('PGUSER'), password: env('PGPASSWORD'), database, max: 4,
  options: `-c TimeZone=${TZ}`,
});
const app$ = pool('app');
const n8n$ = pool('n8n');
const evo$ = pool('evolution');
const q = async (db, sql, params = []) => (await db.query(sql, params)).rows;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } });

const wrap = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error(req.method, req.path, err);
  res.status(500).json({ error: 'Erro interno no painel. Veja: docker compose logs dashboard' });
});

// Nomes de contatos (banco da Evolution) para uma lista de telefones
async function contactNames(phones) {
  const jids = [...new Set(phones.filter((p) => /^\d+$/.test(p)))].map((p) => `${p}@s.whatsapp.net`);
  if (!jids.length) return {};
  try {
    const rows = await q(evo$, 'SELECT "remoteJid" AS jid, "pushName" AS name FROM "Contact" WHERE "remoteJid" = ANY($1) AND "pushName" IS NOT NULL', [jids]);
    return Object.fromEntries(rows.map((r) => [r.jid.split('@')[0], r.name]));
  } catch { return {}; }
}

async function connectionState() {
  try {
    const r = await fetch(`${EVOLUTION_URL}/instance/connectionState/${EVOLUTION_INSTANCE}`, {
      headers: { apikey: EVOLUTION_API_KEY }, signal: AbortSignal.timeout(5000),
    });
    const j = await r.json();
    return j?.instance?.state ?? 'unknown';
  } catch { return 'offline'; }
}

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// ---------------------------------------------------------------- visão geral
app.get('/api/overview', wrap(async (_req, res) => {
  const [state, [counts], days, next, activity] = await Promise.all([
    connectionState(),
    q(app$, `SELECT
        count(*) FILTER (WHERE status IN ('pending','sending'))::int AS pending,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status = 'sent' AND sent_at >= date_trunc('day', now()))::int AS sent_today,
        (SELECT count(*)::int FROM message_log WHERE direction = 'out' AND source IN ('rule','ai')
           AND created_at >= date_trunc('day', now())) AS replies_today,
        (SELECT count(*)::int FROM message_log WHERE direction = 'in'
           AND created_at >= date_trunc('day', now())) AS received_today,
        (SELECT count(*)::int FROM whatsapp_groups) AS groups
      FROM scheduled_messages`),
    q(app$, `SELECT to_char(d, 'YYYY-MM-DD') AS day, to_char(d, 'DD/MM') AS label,
        (SELECT count(*)::int FROM message_log m WHERE m.direction = 'out'
           AND m.created_at >= d AND m.created_at < d + interval '1 day') AS sent
      FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d
      ORDER BY d`),
    q(app$, `SELECT s.id, s.phone, g.subject AS group_name, s.text, s.media_type, s.send_at
      FROM scheduled_messages s LEFT JOIN whatsapp_groups g ON g.id = s.phone
      WHERE s.status = 'pending' ORDER BY s.send_at LIMIT 5`),
    q(app$, `SELECT id, direction, phone, text, source, created_at FROM message_log ORDER BY id DESC LIMIT 8`),
  ]);
  const names = await contactNames([...next, ...activity].map((r) => r.phone));
  const named = (r) => ({ ...r, contact_name: names[r.phone] ?? null });
  res.json({ state, counts, days, next: next.map(named), activity: activity.map(named) });
}));

// ---------------------------------------------------------------- fluxos
app.get('/api/flows', wrap(async (_req, res) => {
  const ids = FLOWS.map((f) => f.id);
  const [wf, [m]] = await Promise.all([
    q(n8n$, `SELECT w.id, w.active, w."updatedAt" AS updated_at,
        (SELECT count(*)::int FROM execution_entity e WHERE e."workflowId" = w.id
           AND e."startedAt" > now() - interval '24 hours' AND e.status IN ('error','crashed')) AS errors_24h,
        (SELECT max(e."startedAt") FROM execution_entity e WHERE e."workflowId" = w.id
           AND e.status IN ('error','crashed')) AS last_error_at
      FROM workflow_entity w WHERE w.id = ANY($1)`, [ids]),
    q(app$, `SELECT
        (SELECT count(*)::int FROM scheduled_messages WHERE created_at > now() - interval '24 hours') AS agendar,
        (SELECT count(*)::int FROM scheduled_messages WHERE status = 'sent' AND sent_at > now() - interval '24 hours') AS enviar,
        (SELECT count(*)::int FROM message_log WHERE direction = 'out' AND source IN ('rule','ai')
           AND created_at > now() - interval '24 hours') AS responder,
        (SELECT count(*)::int FROM whatsapp_groups) AS grupos,
        (SELECT max(updated_at) FROM whatsapp_groups) AS grupos_at`),
  ]);
  const byId = Object.fromEntries(wf.map((w) => [w.id, w]));
  const metric = {
    agendar: { value: m.agendar, label: 'agendadas em 24 h' },
    enviar: { value: m.enviar, label: 'enviadas em 24 h' },
    responder: { value: m.responder, label: 'respostas em 24 h' },
    grupos: { value: m.grupos, label: 'grupos copiados', at: m.grupos_at },
  };
  res.json(FLOWS.map((f) => ({
    ...f,
    active: byId[f.id]?.active ?? false,
    found: Boolean(byId[f.id]),
    updated_at: byId[f.id]?.updated_at ?? null,
    errors_24h: byId[f.id]?.errors_24h ?? 0,
    last_error_at: byId[f.id]?.last_error_at ?? null,
    metric: metric[f.key],
    n8n_url: `${N8N_PUBLIC_URL}/workflow/${f.id}`,
    executions_url: `${N8N_PUBLIC_URL}/workflow/${f.id}/executions`,
  })));
}));

// ---------------------------------------------------------------- agendamentos
const STATUS_FILTER = {
  pending: `s.status IN ('pending','sending')`,
  sent: `s.status = 'sent'`,
  failed: `s.status = 'failed'`,
  canceled: `s.status = 'canceled'`,
};

app.get('/api/schedules', wrap(async (req, res) => {
  const status = STATUS_FILTER[req.query.status] ? req.query.status : 'pending';
  const search = String(req.query.q ?? '').trim().slice(0, 100);
  const page = Math.max(0, Number.parseInt(req.query.page, 10) || 0);
  const order = status === 'pending' ? 's.send_at ASC' : 'coalesce(s.sent_at, s.send_at) DESC';
  const rows = await q(app$, `SELECT s.id, s.phone, g.subject AS group_name, s.text, s.send_at, s.status,
        s.attempts, s.error, s.sent_at, s.created_at, s.media_type, s.media_filename,
        (s.media_url IS NOT NULL OR s.media_base64 IS NOT NULL) AS has_media, count(*) OVER()::int AS total
      FROM scheduled_messages s LEFT JOIN whatsapp_groups g ON g.id = s.phone
      WHERE ${STATUS_FILTER[status]}
        AND ($1 = '' OR s.text ILIKE '%' || $1 || '%' OR s.phone LIKE '%' || $1 || '%' OR g.subject ILIKE '%' || $1 || '%')
      ORDER BY ${order} LIMIT 50 OFFSET $2`, [search, page * 50]);
  const [counts] = await q(app$, `SELECT
      count(*) FILTER (WHERE status IN ('pending','sending'))::int AS pending,
      count(*) FILTER (WHERE status = 'sent')::int AS sent,
      count(*) FILTER (WHERE status = 'failed')::int AS failed,
      count(*) FILTER (WHERE status = 'canceled')::int AS canceled
    FROM scheduled_messages`);
  const names = await contactNames(rows.map((r) => r.phone));
  res.json({
    status, page, total: rows[0]?.total ?? 0, counts,
    items: rows.map(({ total, ...r }) => ({ ...r, contact_name: names[r.phone] ?? null })),
  });
}));

app.get('/api/schedules/:id/media', wrap(async (req, res) => {
  const [row] = await q(app$, 'SELECT media_url, media_base64, media_mimetype, media_filename FROM scheduled_messages WHERE id = $1', [Number(req.params.id) || 0]);
  if (!row || (!row.media_url && !row.media_base64)) return res.status(404).end();
  if (row.media_url) return res.redirect(row.media_url);
  res.set('Content-Type', row.media_mimetype || 'application/octet-stream');
  res.set('Cache-Control', 'private, max-age=3600');
  res.set('Content-Disposition', `inline; filename="${encodeURIComponent(row.media_filename || 'arquivo')}"`);
  res.send(Buffer.from(row.media_base64, 'base64'));
}));

app.post('/api/schedules/:id/cancel', wrap(async (req, res) => {
  const rows = await q(app$, `UPDATE scheduled_messages SET status = 'canceled'
    WHERE id = $1 AND status = 'pending' RETURNING id`, [Number(req.params.id) || 0]);
  if (!rows.length) return res.status(409).json({ error: 'Só dá para cancelar mensagens pendentes.' });
  res.json({ ok: true });
}));

app.post('/api/schedules/:id/retry', wrap(async (req, res) => {
  const rows = await q(app$, `UPDATE scheduled_messages SET status = 'pending', attempts = 0, error = NULL
    WHERE id = $1 AND status IN ('failed','canceled') RETURNING id, send_at <= now() AS now`, [Number(req.params.id) || 0]);
  if (!rows.length) return res.status(409).json({ error: 'Só dá para reenviar mensagens com falha ou canceladas.' });
  res.json({ ok: true, sends_now: rows[0].now });
}));

// Destino: telefone, ID de grupo ou nome de grupo -> { to } ou { error }
async function resolveDestination(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return { error: 'Escreva o telefone ou o nome do grupo.' };
  if (/@g\.us$/i.test(v)) {
    const [g] = await q(app$, 'SELECT id FROM whatsapp_groups WHERE id = $1', [v.toLowerCase()]);
    return g ? { to: g.id } : { error: 'Esse ID de grupo não está na sua lista de grupos.' };
  }
  // Só números com 10 a 15 dígitos é telefone; menos que isso (ex.: grupo "2099") é nome de grupo
  if (/^[\d\s()+\-.]+$/.test(v) && v.replace(/\D/g, '').length >= 10) {
    let d = v.replace(/\D/g, '');
    if (d.length === 10 || d.length === 11) d = `55${d}`;
    return /^\d{12,15}$/.test(d) ? { to: d } : { error: 'Escreva o telefone com DDD, por exemplo 17988162799.' };
  }
  const groups = await q(app$, 'SELECT id FROM whatsapp_groups WHERE lower(btrim(subject)) = lower(btrim($1)) LIMIT 3', [v]);
  if (groups.length === 1) return { to: groups[0].id };
  if (groups.length > 1) return { error: 'Há mais de um grupo com esse nome. Escolha um na lista.' };
  return { error: /^[\d\s()+\-.]+$/.test(v)
    ? 'Nenhum grupo com esse nome. Se for telefone, escreva com DDD (10 ou 11 dígitos).'
    : 'Nenhum grupo com esse nome. Escolha um na lista de sugestões.' };
}

app.post('/api/schedules', upload.single('file'), wrap(async (req, res) => {
  const b = req.body ?? {};
  const errors = {};
  const dest = await resolveDestination(b.to);
  if (dest.error) errors.to = dest.error;
  const text = String(b.text ?? '').trim();
  if (!text && !req.file) errors.text = 'Escreva a mensagem ou anexe um arquivo.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? ''))) errors.date = 'Escolha o dia do envio.';
  if (!/^\d{1,2}:\d{2}$/.test(String(b.time ?? ''))) errors.time = 'Escreva a hora no formato 14:30.';
  if (Object.keys(errors).length) return res.status(422).json({ errors });

  const payload = { to: dest.to, text, send_at: `${b.date} ${String(b.time).padStart(5, '0')}` };
  if (req.file) {
    payload.media_base64 = req.file.buffer.toString('base64');
    payload.media_mimetype = req.file.mimetype;
    payload.media_filename = req.file.originalname;
  }
  const r = await fetch(`${N8N_INTERNAL_URL}/webhook/agendar-api`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(60000),
  }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok || !j.id) {
    return res.status(502).json({ error: 'O n8n não gravou o agendamento. Confira se o workflow 01 está ativo e veja as execuções com erro.' });
  }
  res.status(201).json(j);
}));

app.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(422).json({ errors: { file: err.code === 'LIMIT_FILE_SIZE' ? `O arquivo passa de ${MAX_MB} MB.` : 'Não consegui ler o arquivo.' } });
  }
  next(err);
});

// ---------------------------------------------------------------- busca de destino
app.get('/api/destinations', wrap(async (req, res) => {
  const term = String(req.query.q ?? '').trim().slice(0, 60);
  if (term.length < 2) return res.json([]);
  const [groups, contacts] = await Promise.all([
    q(app$, `SELECT id, subject AS name, size FROM whatsapp_groups WHERE subject ILIKE '%' || $1 || '%'
      ORDER BY strpos(lower(subject), lower($1)), lower(subject) LIMIT 6`, [term]),
    q(evo$, `SELECT DISTINCT ON (split_part("remoteJid", '@', 1)) split_part("remoteJid", '@', 1) AS phone, "pushName" AS name
      FROM "Contact" WHERE "remoteJid" LIKE '%@s.whatsapp.net' AND ("pushName" ILIKE '%' || $1 || '%' OR "remoteJid" LIKE '%' || $1 || '%')
      ORDER BY split_part("remoteJid", '@', 1) LIMIT 6`, [term]).catch(() => []),
  ]);
  res.json([
    ...contacts.map((c) => ({ kind: 'contact', value: c.phone, name: c.name || c.phone, meta: c.phone })),
    ...groups.map((g) => ({ kind: 'group', value: g.id, name: g.name, meta: g.size ? `${g.size} membros` : 'grupo' })),
  ]);
}));

app.use(express.static('public', { extensions: ['html'], maxAge: '1h', setHeaders: (res, p) => {
  // a interface (html, app.js, app.css) sempre revalida; o kit em assets/ pode ficar em cache
  if (!/[\/]assets[\/]/.test(p)) res.set('Cache-Control', 'no-cache');
} }));

app.listen(PORT, () => console.log(`Painel em http://localhost:${PORT} (porta interna ${PORT})`));
