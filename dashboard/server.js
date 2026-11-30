// Painel do whats-n8n: API JSON + arquivos estáticos (public/).
// Lê o banco "app" (agendamentos, log, grupos), o banco "n8n" (status dos workflows, só leitura)
// e o banco "evolution" (nomes dos contatos, só leitura). Novos agendamentos são encaminhados
// ao webhook do workflow 01, que continua sendo a única porta de entrada da fila.
import express from 'express';
import multer from 'multer';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FLOWS } from './flows.js';
import { parseChangelog } from './changelog.js';
import { evolution, normalizePhone, EvolutionError } from './whatsapp.js';

const env = (k, d) => process.env[k] ?? d;
const PORT = Number(env('PORT', 3000));
const TZ = env('GENERIC_TIMEZONE', 'America/Sao_Paulo');
const EVOLUTION_URL = env('EVOLUTION_URL', 'http://evolution-api:8080');
const EVOLUTION_API_KEY = env('EVOLUTION_API_KEY', '');
const EVOLUTION_INSTANCE = env('EVOLUTION_INSTANCE', 'pessoal');
const N8N_INTERNAL_URL = env('N8N_INTERNAL_URL', 'http://n8n:5678');
const N8N_PUBLIC_URL = env('N8N_PUBLIC_URL', 'http://localhost:5678').replace(/\/$/, '');
const CHANGELOG_PATH = env('CHANGELOG_PATH', fileURLToPath(new URL('../CHANGELOG.md', import.meta.url)));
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

// Evolution API: estado da conexão e o passo 5 (QR Code / código de pareamento) pelo painel
const wa = evolution({
  url: EVOLUTION_URL, key: EVOLUTION_API_KEY, instance: EVOLUTION_INSTANCE,
  webhookUrl: `${N8N_INTERNAL_URL.replace(/\/$/, '')}/webhook/whatsapp-in`,
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// ---------------------------------------------------------------- visão geral
app.get('/api/overview', wrap(async (_req, res) => {
  const [state, [counts], days, next, activity] = await Promise.all([
    wa.state(),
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
        s.repeat_every, s.repeat_unit, to_char(s.repeat_until, 'DD/MM/YYYY') AS repeat_until,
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

const MAX_DESTINATIONS = 50;

// "AAAA-MM-DD HH:MM" no fuso do painel (America/Sao_Paulo), deslocado em ms
function localNow(offsetMs = 0) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(Date.now() + offsetMs)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

// Repetição do formulário -> { repeat_every, repeat_unit, repeat_until } (ou {} se não repete)
const REPEAT_PRESETS = { daily: [1, 'day'], weekly: [1, 'week'], monthly: [1, 'month'] };
function parseRepeat(b, errors) {
  const mode = String(b.repeat ?? 'none');
  if (mode === 'none' || mode === '') return {};
  let every, unit;
  if (REPEAT_PRESETS[mode]) [every, unit] = REPEAT_PRESETS[mode];
  else if (mode === 'custom') {
    every = Number(b.repeat_every);
    unit = String(b.repeat_unit ?? '');
    if (!Number.isInteger(every) || every < 1 || every > 365) { errors.repeat_every = 'Use um número inteiro de 1 a 365.'; return {}; }
    if (!['day', 'week', 'month'].includes(unit)) { errors.repeat_every = 'Escolha dias, semanas ou meses.'; return {}; }
  } else { errors.repeat = 'Escolha como repetir.'; return {}; }
  const until = String(b.repeat_until ?? '').trim();
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) errors.repeat_until = 'Escolha o último dia.';
  else if (until && until < String(b.date ?? '')) errors.repeat_until = 'O último dia tem que ser depois do primeiro envio.';
  return { repeat_every: every, repeat_unit: unit, ...(until ? { repeat_until: until } : {}) };
}

// Um ou vários destinos -> { to: [ids] } ou { error }. Cada destino recebe a mensagem individualmente.
async function resolveDestinations(raw) {
  const list = [...new Set([raw ?? []].flat().map((v) => String(v ?? '').trim()).filter(Boolean))];
  if (!list.length) return { error: 'Escreva o telefone ou o nome do grupo.' };
  if (list.length > MAX_DESTINATIONS) return { error: `No máximo ${MAX_DESTINATIONS} destinos por agendamento.` };
  const results = await Promise.all(list.map(resolveDestination));
  const bad = results.map((r, i) => r.error && (list.length === 1 ? r.error : `"${list[i]}": ${r.error}`)).filter(Boolean);
  if (bad.length) return { error: bad.join(' ') };
  return { to: [...new Set(results.map((r) => r.to))] }; // nome e ID do mesmo grupo = um destino só
}

app.post('/api/schedules', upload.single('file'), wrap(async (req, res) => {
  const b = req.body ?? {};
  const errors = {};
  const dest = await resolveDestinations(b.to);
  if (dest.error) errors.to = dest.error;
  const text = String(b.text ?? '').trim();
  if (!text && !req.file) errors.text = 'Escreva a mensagem ou anexe um arquivo.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? ''))) errors.date = 'Escolha o dia do envio.';
  if (!/^\d{1,2}:\d{2}$/.test(String(b.time ?? ''))) errors.time = 'Escreva a hora no formato 14:30.';
  // Horário no passado sairia na hora (o fluxo 02 envia tudo que já venceu): recusa, com 2 min de folga
  if (!errors.date && !errors.time) {
    const when = `${b.date} ${String(b.time).padStart(5, '0')}`;
    if (when < localNow(-2 * 60000)) {
      errors.time = `Esse horário já passou (${String(b.date).split('-').reverse().join('/')} às ${String(b.time).padStart(5, '0')}). Escolha um horário futuro ou mude o dia.`;
    }
  }
  const repeat = parseRepeat(b, errors);
  if (Object.keys(errors).length) return res.status(422).json({ errors });

  const payload = { to: dest.to.length === 1 ? dest.to[0] : dest.to, text, send_at: `${b.date} ${String(b.time).padStart(5, '0')}`, ...repeat };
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
  res.status(201).json({ ...j, ids: j.ids ?? [j.id], total: j.total ?? 1 });
}));

// ---------------------------------------------------------------- respostas automáticas
// Regras da tabela auto_replies; o workflow 03 lê a tabela a cada mensagem, então vale na hora.
const MATCH_TYPES = ['exact', 'contains', 'starts_with'];

function validReply(b) {
  const errors = {};
  const keyword = String(b.keyword ?? '').trim();
  const match_type = String(b.match_type ?? 'contains');
  const reply = String(b.reply ?? '').trim();
  const rawPriority = String(b.priority ?? '').trim();
  const priority = rawPriority === '' ? 100 : Number(rawPriority);
  if (!keyword) errors.keyword = 'Escreva a palavra que dispara a resposta.';
  else if (keyword.length > 100) errors.keyword = 'Use no máximo 100 caracteres.';
  if (!MATCH_TYPES.includes(match_type)) errors.match_type = 'Escolha como comparar.';
  if (!reply) errors.reply = 'Escreva a resposta que o bot vai enviar.';
  else if (reply.length > 4000) errors.reply = 'Use no máximo 4000 caracteres.';
  if (!Number.isInteger(priority) || priority < 0 || priority > 1000) errors.priority = 'Use um número inteiro de 0 a 1000.';
  return { errors, value: { keyword, match_type, reply, priority } };
}

const REPLY_COLS = 'id, keyword, match_type, reply, priority, active, created_at';

app.get('/api/replies', wrap(async (_req, res) => {
  res.json(await q(app$, `SELECT ${REPLY_COLS} FROM auto_replies ORDER BY priority, id`));
}));

app.post('/api/replies', wrap(async (req, res) => {
  const { errors, value: v } = validReply(req.body ?? {});
  if (Object.keys(errors).length) return res.status(422).json({ errors });
  const [row] = await q(app$, `INSERT INTO auto_replies (keyword, match_type, reply, priority)
    VALUES ($1, $2, $3, $4) RETURNING ${REPLY_COLS}`, [v.keyword, v.match_type, v.reply, v.priority]);
  res.status(201).json(row);
}));

app.put('/api/replies/:id', wrap(async (req, res) => {
  const { errors, value: v } = validReply(req.body ?? {});
  if (Object.keys(errors).length) return res.status(422).json({ errors });
  const [row] = await q(app$, `UPDATE auto_replies SET keyword = $2, match_type = $3, reply = $4, priority = $5
    WHERE id = $1 RETURNING ${REPLY_COLS}`, [Number(req.params.id) || 0, v.keyword, v.match_type, v.reply, v.priority]);
  if (!row) return res.status(404).json({ error: 'Essa regra não existe mais.' });
  res.json(row);
}));

app.post('/api/replies/:id/toggle', wrap(async (req, res) => {
  const [row] = await q(app$, `UPDATE auto_replies SET active = NOT active WHERE id = $1 RETURNING ${REPLY_COLS}`, [Number(req.params.id) || 0]);
  if (!row) return res.status(404).json({ error: 'Essa regra não existe mais.' });
  res.json(row);
}));

app.delete('/api/replies/:id', wrap(async (req, res) => {
  const rows = await q(app$, 'DELETE FROM auto_replies WHERE id = $1 RETURNING id', [Number(req.params.id) || 0]);
  if (!rows.length) return res.status(404).json({ error: 'Essa regra não existe mais.' });
  res.json({ ok: true });
}));

app.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(422).json({ errors: { file: err.code === 'LIMIT_FILE_SIZE' ? `O arquivo passa de ${MAX_MB} MB.` : 'Não consegui ler o arquivo.' } });
  }
  next(err);
});

// ---------------------------------------------------------------- foto de perfil
// Contato (telefone) ou grupo (...@g.us) -> imagem. A URL do WhatsApp expira em alguns dias,
// então o painel busca pela Evolution, baixa e guarda os bytes em memória por algumas horas.
const AVATAR_TTL = 6 * 3600e3, AVATAR_MISS_TTL = 3600e3, AVATAR_MAX = 1024 * 1024;
const avatarCache = new Map();   // jid -> { at, buf?, type? }
const avatarPending = new Map(); // jid -> Promise
let avatarSlots = 4;
const avatarQueue = [];
async function limited(fn) {
  if (avatarSlots <= 0) await new Promise((r) => avatarQueue.push(r));
  avatarSlots--;
  try { return await fn(); } finally { avatarSlots++; avatarQueue.shift()?.(); }
}

async function avatarUrl(jid) {
  try {
    const r = await fetch(`${EVOLUTION_URL}/chat/fetchProfilePictureUrl/${EVOLUTION_INSTANCE}`, {
      method: 'POST', headers: { apikey: EVOLUTION_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ number: jid }), signal: AbortSignal.timeout(5000),
    });
    if (r.ok) return (await r.json())?.profilePictureUrl || null;
  } catch { /* cai para o banco */ }
  try {
    const [row] = await q(evo$, 'SELECT "profilePicUrl" AS url FROM "Contact" WHERE "remoteJid" = $1 AND "profilePicUrl" IS NOT NULL LIMIT 1', [jid]);
    return row?.url || null;
  } catch { return null; }
}

async function loadAvatar(jid) {
  const url = await avatarUrl(jid);
  if (!url) return { at: Date.now() };
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !type.startsWith('image/')) return { at: Date.now() };
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length && buf.length <= AVATAR_MAX ? { at: Date.now(), buf, type } : { at: Date.now() };
  } catch { return { at: Date.now() }; }
}

app.get('/api/avatar/:id', wrap(async (req, res) => {
  const id = String(req.params.id).toLowerCase();
  const jid = /^\d{10,15}$/.test(id) ? `${id}@s.whatsapp.net` : /^[\d-]+@g\.us$/.test(id) ? id : null;
  if (!jid) return res.status(400).end();
  let hit = avatarCache.get(jid);
  if (!hit || Date.now() - hit.at > (hit.buf ? AVATAR_TTL : AVATAR_MISS_TTL)) {
    if (!avatarPending.has(jid)) {
      avatarPending.set(jid, limited(() => loadAvatar(jid)).finally(() => avatarPending.delete(jid)));
    }
    hit = await avatarPending.get(jid);
    avatarCache.set(jid, hit);
    if (avatarCache.size > 2000) avatarCache.delete(avatarCache.keys().next().value);
  }
  res.set('Cache-Control', 'private, max-age=3600');
  if (!hit.buf) return res.status(404).end();
  res.set('Content-Type', hit.type);
  res.send(hit.buf);
}));

// ---------------------------------------------------------------- conexão do WhatsApp
const waFail = (res, err) => {
  if (!(err instanceof EvolutionError)) throw err;
  res.status(err.status).json({ error: err.message });
};

app.get('/api/whatsapp/state', wrap(async (_req, res) => {
  res.json({ state: await wa.state(), instance: EVOLUTION_INSTANCE });
}));

// cria a instância se preciso, aponta o webhook e devolve o QR Code (ou o código, com "phone")
app.post('/api/whatsapp/connect', wrap(async (req, res) => {
  const raw = String(req.body?.phone ?? '').trim();
  const phone = raw ? normalizePhone(raw) : null;
  if (raw && !phone) return res.status(400).json({ error: 'Telefone inválido: use DDD e número, ex.: 11 99999-9999.' });
  try { res.json({ instance: EVOLUTION_INSTANCE, ...(await wa.connect(phone)) }); } catch (err) { waFail(res, err); }
}));

app.post('/api/whatsapp/logout', wrap(async (_req, res) => {
  try { res.json({ instance: EVOLUTION_INSTANCE, ...(await wa.logout()) }); } catch (err) { waFail(res, err); }
}));

// ---------------------------------------------------------------- changelog
app.get('/api/changelog', wrap(async (_req, res) => {
  const md = await readFile(CHANGELOG_PATH, 'utf8').catch(() => null);
  if (md === null) return res.status(404).json({ error: 'CHANGELOG.md não encontrado no painel.' });
  res.json(parseChangelog(md));
}));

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
  if (!/[\\/]assets[\\/]/.test(p)) res.set('Cache-Control', 'no-cache');
} }));

export { app, avatarCache };

// só abre a porta quando o arquivo é executado direto (node server.js); nos testes o app é importado
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  app.listen(PORT, () => console.log(`Painel em http://localhost:${PORT} (porta interna ${PORT})`));
}
