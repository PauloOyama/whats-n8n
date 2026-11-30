// Testes da API do painel. O Postgres e as chamadas externas (Evolution, n8n, WhatsApp) são simulados:
// pg.Pool.prototype.query responde pelo handler `db` e o fetch para fora do servidor de teste pelo `ext`.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

const dir = await mkdtemp(join(tmpdir(), 'whats-dash-'));
const changelogFile = join(dir, 'CHANGELOG.md');
process.env.CHANGELOG_PATH = changelogFile;
process.env.EVOLUTION_API_KEY ??= 'chave-teste';

let db = () => [];
pg.Pool.prototype.query = async function query(sql, params) {
  return { rows: await db(sql, params ?? [], this.options.database) };
};

const realFetch = globalThis.fetch;
let base = '';
let ext = () => { throw new Error('sem rede'); };
const calls = [];
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (base && u.startsWith(base)) return realFetch(url, opts);
  calls.push({ url: u, opts });
  return ext(u, opts);
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const { app, avatarCache } = await import('../server.js');
let server;
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });
beforeEach(() => { db = () => []; ext = () => { throw new Error('sem rede'); }; calls.length = 0; avatarCache.clear(); });

const get = (p) => realFetch(base + p);
const post = (p, body) => realFetch(base + p, {
  method: 'POST',
  ...(body instanceof FormData ? { body } : body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
});
const send = (method, p, body) => realFetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// ---------------------------------------------------------------- básicos
test('health responde ok', async () => {
  assert.deepEqual(await (await get('/api/health')).json(), { ok: true });
});

test('overview junta contagens, estado da conexão e nomes dos contatos', async () => {
  ext = (u) => (u.includes('connectionState') ? json({ instance: { state: 'open' } }) : json({}));
  db = (sql, _p, database) => {
    if (database === 'evolution') return [{ jid: '5517999990000@s.whatsapp.net', name: 'Ana' }];
    if (sql.includes('FILTER')) return [{ pending: 1, failed: 0, sent_today: 2, replies_today: 0, received_today: 3, groups: 4 }];
    if (sql.includes('generate_series')) return [{ day: '2026-11-28', label: '28/11', sent: 2 }];
    if (sql.includes("status = 'pending'")) return [{ id: 1, phone: '5517999990000', send_at: '2026-11-28T10:00:00Z' }];
    return [{ id: 9, direction: 'in', phone: '120363@g.us', source: 'contact' }];
  };
  const o = await (await get('/api/overview')).json();
  assert.equal(o.state, 'open');
  assert.equal(o.counts.groups, 4);
  assert.equal(o.next[0].contact_name, 'Ana');
  assert.equal(o.activity[0].contact_name, null);
});

test('overview com Evolution fora do ar e banco da Evolution com erro', async () => {
  ext = () => json({});
  db = (sql, _p, database) => {
    if (database === 'evolution') throw new Error('sem banco');
    if (sql.includes('FILTER')) return [{}];
    return sql.includes('message_log ORDER') ? [] : [{ phone: '5517999990000' }];
  };
  const o = await (await get('/api/overview')).json();
  assert.equal(o.state, 'unknown');
  assert.equal(o.next[0].contact_name, null);
  ext = () => { throw new Error('offline'); };
  db = (sql) => (sql.includes('FILTER') ? [{}] : []);
  assert.equal((await (await get('/api/overview')).json()).state, 'offline');
});

test('erro inesperado vira 500 com mensagem amigável', async () => {
  db = () => { throw new Error('boom'); };
  const r = await get('/api/replies');
  assert.equal(r.status, 500);
  assert.match((await r.json()).error, /Erro interno/);
});

// ---------------------------------------------------------------- fluxos
test('flows marca importados, ativos e erros', async () => {
  const { FLOWS } = await import('../flows.js');
  db = (sql, _p, database) => (database === 'n8n'
    ? [{ id: FLOWS[0].id, active: true, updated_at: 'x', errors_24h: 2, last_error_at: 'y' }]
    : [{ agendar: 1, enviar: 2, responder: 3, grupos: 4, grupos_at: 'z' }]);
  const flows = await (await get('/api/flows')).json();
  assert.equal(flows.length, FLOWS.length);
  assert.equal(flows[0].active, true);
  assert.equal(flows[0].errors_24h, 2);
  assert.match(flows[0].n8n_url, /\/workflow\//);
  assert.equal(flows[1].found, false);
  assert.equal(flows[1].errors_24h, 0);
});

// ---------------------------------------------------------------- fila
test('schedules lista por situação, com busca e paginação', async () => {
  const seen = [];
  db = (sql, params, database) => {
    if (database === 'evolution') return [];
    seen.push({ sql, params });
    if (sql.includes('count(*) FILTER')) return [{ pending: 1, sent: 0, failed: 0, canceled: 0 }];
    return [{ id: 1, phone: '5517999990000', total: 1 }];
  };
  const r = await (await get('/api/schedules?status=sent&q=oi&page=2')).json();
  assert.equal(r.status, 'sent');
  assert.equal(r.total, 1);
  assert.equal(r.items[0].total, undefined);
  assert.deepEqual(seen[0].params, ['oi', 100]);
  assert.match(seen[0].sql, /DESC/);

  db = (sql) => (sql.includes('count(*) FILTER') ? [{}] : []);
  const e = await (await get('/api/schedules?status=xyz')).json();
  assert.equal(e.status, 'pending');
  assert.equal(e.total, 0);
});

test('media: 404, redirect para URL e arquivo em base64', async () => {
  db = () => [];
  assert.equal((await get('/api/schedules/abc/media')).status, 404);
  db = () => [{ media_url: null, media_base64: null }];
  assert.equal((await get('/api/schedules/1/media')).status, 404);
  db = () => [{ media_url: 'https://exemplo.com/a.jpg' }];
  const red = await realFetch(`${base}/api/schedules/1/media`, { redirect: 'manual' });
  assert.equal(red.status, 302);
  db = () => [{ media_base64: Buffer.from('olá').toString('base64') }];
  const r = await get('/api/schedules/1/media');
  assert.equal(r.headers.get('content-type'), 'application/octet-stream');
  assert.match(r.headers.get('content-disposition'), /arquivo/);
  assert.equal(await r.text(), 'olá');
  db = () => [{ media_base64: Buffer.from('x').toString('base64'), media_mimetype: 'image/png', media_filename: 'f.png' }];
  assert.equal((await get('/api/schedules/1/media')).headers.get('content-type'), 'image/png');
});

test('cancelar e reenviar respeitam as transições', async () => {
  db = () => [];
  assert.equal((await post('/api/schedules/1/cancel')).status, 409);
  assert.equal((await post('/api/schedules/x/retry')).status, 409);
  db = () => [{ id: 1, now: true }];
  assert.deepEqual(await (await post('/api/schedules/1/cancel')).json(), { ok: true });
  assert.deepEqual(await (await post('/api/schedules/1/retry')).json(), { ok: true, sends_now: true });
});

// ---------------------------------------------------------------- novo agendamento
const FUTURE = { date: '2099-01-01', time: '9:30', text: 'Oi' };
const groupsDb = (sql, params) => {
  if (sql.includes('WHERE id = $1')) return params[0] === '120363@g.us' ? [{ id: '120363@g.us' }] : [];
  if (sql.includes('lower(btrim(subject))')) {
    if (params[0] === 'Família') return [{ id: '120363@g.us' }];
    if (params[0] === 'Dupla') return [{ id: 'a@g.us' }, { id: 'b@g.us' }];
    return [];
  }
  return [];
};
const errorsOf = async (body) => {
  const r = await post('/api/schedules', body);
  assert.equal(r.status, 422);
  return (await r.json()).errors;
};

test('validação dos destinos', async () => {
  db = groupsDb;
  assert.match((await errorsOf({ ...FUTURE })).to, /Escreva o telefone/);
  assert.match((await errorsOf({ ...FUTURE, to: ' ' })).to, /Escreva o telefone/);
  assert.match((await errorsOf({ ...FUTURE, to: ['', null] })).to, /Escreva o telefone/);
  assert.match((await errorsOf({ ...FUTURE, to: '999@g.us' })).to, /ID de grupo não está/);
  assert.match((await errorsOf({ ...FUTURE, to: '1234567890123456' })).to, /com DDD/);
  assert.match((await errorsOf({ ...FUTURE, to: 'Dupla' })).to, /mais de um grupo/);
  assert.match((await errorsOf({ ...FUTURE, to: '2099' })).to, /Se for telefone/);
  assert.match((await errorsOf({ ...FUTURE, to: 'Ninguém' })).to, /lista de sugestões/);
  assert.match((await errorsOf({ ...FUTURE, to: ['Família', 'Ninguém'] })).to, /^"Ninguém":/);
  const many = Array.from({ length: 51 }, (_, i) => `55179999${String(i).padStart(5, '0')}`);
  assert.match((await errorsOf({ ...FUTURE, to: many })).to, /No máximo 50/);
});

test('validação de texto, dia, hora e repetição', async () => {
  db = groupsDb;
  const to = '17999990000';
  const e1 = await errorsOf({ to, text: ' ', date: '01/01/2099', time: '930' });
  assert.ok(e1.text && e1.date && e1.time);
  assert.match((await errorsOf({ ...FUTURE, to, date: '2000-01-01' })).time, /já passou \(01\/01\/2000 às 09:30\)/);
  assert.match((await errorsOf({ ...FUTURE, to, repeat: 'sempre' })).repeat, /Escolha como repetir/);
  assert.match((await errorsOf({ ...FUTURE, to, repeat: 'custom', repeat_every: '0', repeat_unit: 'day' })).repeat_every, /1 a 365/);
  assert.match((await errorsOf({ ...FUTURE, to, repeat: 'custom', repeat_every: '2', repeat_unit: 'ano' })).repeat_every, /dias, semanas/);
  assert.match((await errorsOf({ ...FUTURE, to, repeat: 'custom', repeat_every: '2' })).repeat_every, /dias, semanas/);
  assert.match((await errorsOf({ ...FUTURE, to, repeat: 'daily', repeat_until: 'amanhã' })).repeat_until, /último dia/);
  assert.match((await errorsOf({ ...FUTURE, to, repeat: 'weekly', repeat_until: '2098-12-31' })).repeat_until, /depois do primeiro/);
  assert.match((await errorsOf({ to, text: 'x', time: '10:00', repeat: 'daily', repeat_until: '2099-01-01' })).date, /dia do envio/);
});

test('agendamento válido vai para o webhook do n8n', async () => {
  db = groupsDb;
  ext = () => json({ id: 7, envio_em: '01/01/2099 09:30' });
  const r = await post('/api/schedules', { ...FUTURE, to: ['(17) 99999-0000', 'Família', '120363@g.us'], repeat: 'custom', repeat_every: '3', repeat_unit: 'week', repeat_until: '2099-06-01' });
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { id: 7, envio_em: '01/01/2099 09:30', ids: [7], total: 1 });
  const payload = JSON.parse(calls[0].opts.body);
  assert.deepEqual(payload.to, ['5517999990000', '120363@g.us']);
  assert.equal(payload.send_at, '2099-01-01 09:30');
  assert.equal(payload.repeat_every, 3);
  assert.equal(payload.repeat_until, '2099-06-01');

  ext = () => json({ id: 8, ids: [8, 9], total: 2 });
  const one = await post('/api/schedules', { ...FUTURE, to: '551799999000011', repeat: 'none' });
  assert.equal((await one.json()).total, 2);
  assert.equal(JSON.parse(calls[1].opts.body).to, '551799999000011');

  ext = () => json({ id: 1 });
  assert.equal((await post('/api/schedules', { ...FUTURE, to: '17999990000', repeat: 'monthly' })).status, 201);
  ext = () => json({ id: 1 });
  assert.equal((await post('/api/schedules', { ...FUTURE, to: '17999990000', repeat: '' })).status, 201);
});

test('agendamento com arquivo manda a mídia em base64', async () => {
  db = groupsDb;
  ext = () => json({ id: 3 });
  const fd = new FormData();
  for (const [k, v] of Object.entries({ to: 'Família', date: '2099-01-01', time: '10:00' })) fd.append(k, v);
  fd.append('file', new Blob(['abc'], { type: 'image/png' }), 'foto.png');
  const r = await post('/api/schedules', fd);
  assert.equal(r.status, 201);
  const payload = JSON.parse(calls[0].opts.body);
  assert.equal(payload.media_filename, 'foto.png');
  assert.equal(payload.media_mimetype, 'image/png');
  assert.equal(Buffer.from(payload.media_base64, 'base64').toString(), 'abc');
  assert.equal(payload.text, '');
});

test('falha do n8n vira 502', async () => {
  db = groupsDb;
  ext = () => { throw new Error('fora'); };
  assert.equal((await post('/api/schedules', { ...FUTURE, to: 'Família' })).status, 502);
  ext = () => json({ erro: true }, 500);
  assert.equal((await post('/api/schedules', { ...FUTURE, to: 'Família' })).status, 502);
  ext = () => new Response('não é json', { status: 200 });
  assert.equal((await post('/api/schedules', { ...FUTURE, to: 'Família' })).status, 502);
});

test('erros do upload e de JSON inválido', async () => {
  const two = new FormData();
  two.append('file', new Blob(['a']), 'a.txt');
  two.append('file', new Blob(['b']), 'b.txt');
  const r = await post('/api/schedules', two);
  assert.equal(r.status, 422);
  assert.match((await r.json()).errors.file, /Não consegui ler/);

  const big = new FormData();
  big.append('file', new Blob([new Uint8Array(50 * 1024 * 1024 + 1)]), 'grande.bin');
  const rb = await post('/api/schedules', big);
  assert.equal(rb.status, 422);
  assert.match((await rb.json()).errors.file, /passa de 50 MB/);

  const bad = await realFetch(`${base}/api/replies`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
  assert.equal(bad.status, 400);
});

// ---------------------------------------------------------------- respostas automáticas
test('respostas: listar, criar, editar, ligar e apagar', async () => {
  const row = { id: '1', keyword: 'oi', match_type: 'exact', reply: 'Olá', priority: 100, active: true };
  db = () => [row];
  assert.deepEqual(await (await get('/api/replies')).json(), [row]);

  let params;
  db = (_sql, p) => { params = p; return [row]; };
  assert.equal((await post('/api/replies', { keyword: ' oi ', reply: 'Olá', priority: '' })).status, 201);
  assert.deepEqual(params, ['oi', 'contains', 'Olá', 100]);
  assert.equal((await send('PUT', '/api/replies/1', { keyword: 'oi', match_type: 'exact', reply: 'Olá', priority: 5 })).status, 200);
  assert.equal((await post('/api/replies/1/toggle')).status, 200);
  assert.deepEqual(await (await send('DELETE', '/api/replies/1')).json(), { ok: true });

  db = () => [];
  assert.equal((await send('PUT', '/api/replies/1', { keyword: 'oi', reply: 'Olá' })).status, 404);
  assert.equal((await post('/api/replies/x/toggle')).status, 404);
  assert.equal((await send('DELETE', '/api/replies/1')).status, 404);
});

test('respostas: validação dos campos', async () => {
  const errs = async (b, method = 'POST') => (await (await send(method, method === 'POST' ? '/api/replies' : '/api/replies/1', b)).json()).errors;
  const e1 = await errs({ match_type: 'regex', priority: '1.5' });
  assert.ok(e1.keyword && e1.match_type && e1.reply && e1.priority);
  const e2 = await errs({ keyword: 'x'.repeat(101), reply: 'y'.repeat(4001), priority: 2000 }, 'PUT');
  assert.match(e2.keyword, /100 caracteres/);
  assert.match(e2.reply, /4000 caracteres/);
  assert.match(e2.priority, /0 a 1000/);
  const r = await realFetch(`${base}/api/replies`, { method: 'POST' });
  assert.equal(r.status, 422);
});

// ---------------------------------------------------------------- busca de destino
test('destinations sugere contatos e grupos', async () => {
  assert.deepEqual(await (await get('/api/destinations?q=a')).json(), []);
  assert.deepEqual(await (await get('/api/destinations')).json(), []);
  db = (_sql, _p, database) => (database === 'evolution'
    ? [{ phone: '5517999990000', name: 'Ana' }, { phone: '5517888880000', name: null }]
    : [{ id: 'g@g.us', name: 'Família', size: 12 }, { id: 'h@g.us', name: 'Time', size: null }]);
  const r = await (await get('/api/destinations?q=an')).json();
  assert.deepEqual(r.map((x) => [x.kind, x.name, x.meta]), [
    ['contact', 'Ana', '5517999990000'], ['contact', '5517888880000', '5517888880000'],
    ['group', 'Família', '12 membros'], ['group', 'Time', 'grupo'],
  ]);
  db = (_sql, _p, database) => { if (database === 'evolution') throw new Error('x'); return []; };
  assert.deepEqual(await (await get('/api/destinations?q=an')).json(), []);
});

// ---------------------------------------------------------------- foto de perfil
const PNG = new Uint8Array([137, 80, 78, 71]);
const image = (type = 'image/jpeg', body = PNG) => new Response(body, { status: 200, headers: { 'content-type': type } });

test('avatar: id inválido é 400', async () => {
  assert.equal((await get('/api/avatar/abc')).status, 400);
  assert.equal((await get('/api/avatar/123')).status, 400);
});

test('avatar: busca na Evolution, baixa a imagem e guarda em cache', async () => {
  ext = (u) => (u.includes('fetchProfilePictureUrl') ? json({ profilePictureUrl: 'https://pps.whatsapp.net/a.jpg' }) : image());
  const r = await get('/api/avatar/5517999990000');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.match(r.headers.get('cache-control'), /max-age=3600/);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PNG);
  assert.equal(JSON.parse(calls[0].opts.body).number, '5517999990000@s.whatsapp.net');
  assert.equal(calls[0].opts.headers.apikey, process.env.EVOLUTION_API_KEY ?? '');

  assert.equal((await get('/api/avatar/5517999990000')).status, 200);
  assert.equal(calls.length, 2, 'segunda chamada sai do cache');

  avatarCache.get('5517999990000@s.whatsapp.net').at = 0; // expirou
  assert.equal((await get('/api/avatar/5517999990000')).status, 200);
  assert.equal(calls.length, 4);
});

test('avatar de grupo e reserva pelo banco da Evolution', async () => {
  ext = (u) => (u.includes('fetchProfilePictureUrl') ? json({}, 500) : image('image/png'));
  db = (_sql, params) => (params[0] === '120363-1@g.us' ? [{ url: 'https://pps.whatsapp.net/g.png' }] : []);
  const r = await get(`/api/avatar/${encodeURIComponent('120363-1@G.US')}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(JSON.parse(calls[0].opts.body).number, '120363-1@g.us');
  assert.equal((await get('/api/avatar/5517000000000')).status, 404);
});

test('avatar: sem foto, erros e imagens recusadas viram 404 (e o 404 fica em cache)', async () => {
  ext = () => { throw new Error('fora'); };
  db = () => { throw new Error('sem banco'); };
  const r = await get('/api/avatar/5517111110000');
  assert.equal(r.status, 404);
  assert.match(r.headers.get('cache-control'), /max-age=3600/);
  const n = calls.length;
  assert.equal((await get('/api/avatar/5517111110000')).status, 404);
  assert.equal(calls.length, n);

  db = () => [];
  ext = () => json({ profilePictureUrl: null });
  assert.equal((await get('/api/avatar/5517222220000')).status, 404);

  const cases = [
    () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    () => new Response('x', { status: 403 }),
    () => new Response(null, { status: 200 }),
    () => image('image/jpeg', new Uint8Array(0)),
    () => image('image/jpeg', new Uint8Array(1024 * 1024 + 1)),
    () => { throw new Error('timeout'); },
  ];
  for (const [i, imgResponse] of cases.entries()) {
    ext = (u) => (u.includes('fetchProfilePictureUrl') ? json({ profilePictureUrl: 'https://pps.whatsapp.net/x.jpg' }) : imgResponse());
    assert.equal((await get(`/api/avatar/551733333${String(i).padStart(4, '0')}`)).status, 404, `caso ${i}`);
  }
});

test('avatar: pedidos iguais simultâneos viram uma consulta e há limite de concorrência', async () => {
  let inflight = 0, peak = 0;
  ext = async (u) => {
    if (!u.includes('fetchProfilePictureUrl')) return image();
    inflight++; peak = Math.max(peak, inflight);
    await new Promise((r) => setTimeout(r, 20));
    inflight--;
    return json({ profilePictureUrl: 'https://pps.whatsapp.net/a.jpg' });
  };
  const ids = ['5517400000001', '5517400000001', '5517400000002', '5517400000003', '5517400000004', '5517400000005', '5517400000006'];
  const res = await Promise.all(ids.map((id) => get(`/api/avatar/${id}`)));
  assert.ok(res.every((r) => r.status === 200));
  assert.equal(calls.filter((c) => c.url.includes('fetchProfilePictureUrl')).length, 6);
  assert.ok(peak <= 4, `pico de ${peak} consultas`);
});

test('avatar: cache não passa de 2000 itens', async () => {
  for (let i = 0; i < 2000; i++) avatarCache.set(`x${i}`, { at: Date.now() });
  ext = () => json({});
  await get('/api/avatar/5517500000000');
  assert.equal(avatarCache.size, 2000);
  assert.equal(avatarCache.has('x0'), false);
});

// ---------------------------------------------------------------- changelog
test('changelog: lê o arquivo e responde 404 quando não existe', async () => {
  await writeFile(changelogFile, '# Changelog\n\n## 2026-11-28 — Novo\n- Item `a`\n');
  assert.deepEqual(await (await get('/api/changelog')).json(), [{ date: '2026-11-28', title: 'Novo', items: ['Item `a`'] }]);
  await rm(changelogFile);
  assert.equal((await get('/api/changelog')).status, 404);
});

test('arquivos estáticos: interface sem cache, kit com cache', async () => {
  const html = await get('/');
  assert.equal(html.status, 200);
  assert.equal(html.headers.get('cache-control'), 'no-cache');
  const kit = await get('/assets/system.css');
  assert.match(kit.headers.get('cache-control'), /max-age=3600/);
});

// ---------------------------------------------------------------- conexão do WhatsApp
test('whatsapp/state devolve o estado e a instância', async () => {
  ext = (u) => (u.includes('connectionState') ? json({ instance: { state: 'connecting' } }) : json({}));
  assert.deepEqual(await (await get('/api/whatsapp/state')).json(), { state: 'connecting', instance: 'pessoal' });
});

test('whatsapp/connect devolve o QR Code e configura o webhook do n8n', async () => {
  ext = (u) => {
    if (u.includes('fetchInstances')) return json([{ name: 'pessoal' }]);
    if (u.includes('connectionState')) return json({ instance: { state: 'close' } });
    if (u.includes('/instance/connect/')) return json({ base64: 'data:image/png;base64,QQ' });
    return json({});
  };
  const r = await post('/api/whatsapp/connect', {});
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { instance: 'pessoal', state: 'connecting', created: false, qr: 'data:image/png;base64,QQ' });
  const wh = calls.find((c) => c.url.includes('/webhook/set/'));
  assert.equal(JSON.parse(wh.opts.body).webhook.url, 'http://n8n:5678/webhook/whatsapp-in');
});

test('whatsapp/connect com telefone pede o código com o 55 na frente', async () => {
  ext = (u) => {
    if (u.includes('fetchInstances')) return json([{ name: 'pessoal' }]);
    if (u.includes('connectionState')) return json({ instance: { state: 'close' } });
    if (u.includes('/instance/connect/')) return json({ pairingCode: 'WZYX1234' });
    return json({});
  };
  const r = await (await post('/api/whatsapp/connect', { phone: '(11) 99999-0000' })).json();
  assert.equal(r.pairingCode, 'WZYX1234');
  assert.ok(calls.some((c) => c.url.endsWith('/instance/connect/pessoal?number=5511999990000')));
});

test('whatsapp/connect recusa telefone inválido sem chamar a Evolution', async () => {
  const r = await post('/api/whatsapp/connect', { phone: '1234' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /Telefone inválido/);
  assert.equal(calls.length, 0);
});

test('whatsapp/connect e logout respondem 502 quando a Evolution cai', async () => {
  let r = await post('/api/whatsapp/connect');
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /não respondeu/);
  r = await post('/api/whatsapp/logout');
  assert.equal(r.status, 502);
});

test('whatsapp/logout desconecta a instância', async () => {
  ext = (u, o) => (u.includes('connectionState') ? json({ instance: { state: 'close' } }) : json({ method: o.method }));
  assert.deepEqual(await (await post('/api/whatsapp/logout')).json(), { instance: 'pessoal', state: 'close' });
  assert.equal(calls[0].opts.method, 'DELETE');
});

test('whatsapp/connect passa adiante erros que não são da Evolution', async () => {
  const orig = Array.prototype.some;
  Array.prototype.some = function () { throw new TypeError('quebrou'); };
  ext = (u) => (u.includes('fetchInstances') ? json([{ name: 'pessoal' }]) : json({}));
  const r = await post('/api/whatsapp/connect', {}).finally(() => { Array.prototype.some = orig; });
  assert.equal(r.status, 500);
});
