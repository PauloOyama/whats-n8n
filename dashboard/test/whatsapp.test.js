// Testes da conexão com a Evolution API (dashboard/whatsapp.js). O fetch é simulado: `routes` responde por
// "MÉTODO caminho" e `calls` guarda o que foi pedido.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { evolution, normalizePhone, EvolutionError } from '../whatsapp.js';

const realFetch = globalThis.fetch;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let routes = {};
const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  const path = String(url).replace('http://evo', '');
  const key = `${opts.method ?? 'GET'} ${path}`;
  calls.push({ key, opts });
  const h = routes[key];
  if (!h) throw new Error(`sem rota: ${key}`);
  return typeof h === 'function' ? h(opts) : json(h);
};
after(() => { globalThis.fetch = realFetch; });
beforeEach(() => { routes = {}; calls.length = 0; });

const cfg = { url: 'http://evo', key: 'k', instance: 'pessoal', webhookUrl: 'http://n8n:5678/webhook/whatsapp-in' };
const wa = evolution(cfg);
const base = (state, list = [{ name: 'pessoal' }]) => ({
  'GET /instance/fetchInstances': list,
  'POST /webhook/set/pessoal': {},
  'GET /instance/connectionState/pessoal': { instance: { state } },
});
const keys = () => calls.map((c) => c.key);

test('normalizePhone completa o 55 e recusa o que não é telefone', () => {
  assert.equal(normalizePhone('(11) 99999-0000'), '5511999990000');
  assert.equal(normalizePhone('1133330000'), '551133330000');
  assert.equal(normalizePhone('5511999990000'), '5511999990000');
  assert.equal(normalizePhone('123'), null);
  assert.equal(normalizePhone(undefined), null);
});

test('state devolve o estado, "unknown" sem estado e "offline" sem resposta', async () => {
  routes['GET /instance/connectionState/pessoal'] = { instance: { state: 'open' } };
  assert.equal(await wa.state(), 'open');
  routes['GET /instance/connectionState/pessoal'] = () => json({ error: 'not found' }, 404);
  assert.equal(await wa.state(), 'unknown');
  routes = {};
  assert.equal(await wa.state(), 'offline');
});

test('connect cria a instância quando ela não existe e devolve o QR Code', async () => {
  routes = { ...base('close', []), 'POST /instance/create': {}, 'GET /instance/connect/pessoal': { base64: 'data:image/png;base64,AAA' } };
  const r = await wa.connect();
  assert.deepEqual(r, { state: 'connecting', created: true, qr: 'data:image/png;base64,AAA' });
  assert.ok(keys().includes('POST /instance/create'));
  const create = JSON.parse(calls.find((c) => c.key === 'POST /instance/create').opts.body);
  assert.equal(create.instanceName, 'pessoal');
  assert.equal(create.integration, 'WHATSAPP-BAILEYS');
  const wh = JSON.parse(calls.find((c) => c.key === 'POST /webhook/set/pessoal').opts.body);
  assert.equal(wh.webhook.url, cfg.webhookUrl);
  assert.equal(calls[0].opts.headers.apikey, 'k');
});

test('connect não recria a instância existente e completa o prefixo do base64', async () => {
  routes = { ...base('connecting', [{ instance: { instanceName: 'pessoal' } }]), 'GET /instance/connect/pessoal': { base64: 'BBB' } };
  const r = await wa.connect();
  assert.equal(r.qr, 'data:image/png;base64,BBB');
  assert.equal(r.created, false);
  assert.ok(!keys().includes('POST /instance/create'));
  assert.ok(!keys().some((k) => k.startsWith('DELETE')));
});

test('connect com o WhatsApp já conectado não gera QR', async () => {
  routes = base('open');
  assert.deepEqual(await wa.connect(), { state: 'open', created: false });
  assert.ok(!keys().some((k) => k.includes('/instance/connect/')));
});

test('connect com telefone reinicia a sessão pendente e devolve o código', async () => {
  routes = { ...base('connecting'), 'DELETE /instance/logout/pessoal': () => json({}, 400),
    'GET /instance/connect/pessoal?number=5511999990000': { pairingCode: 'ABCD1234' } };
  const r = await wa.connect('5511999990000');
  assert.deepEqual(r, { state: 'connecting', created: false, pairingCode: 'ABCD1234' });
  assert.ok(keys().includes('DELETE /instance/logout/pessoal'));
});

test('connect com telefone e sessão fechada não faz logout', async () => {
  routes = { ...base('close'), 'GET /instance/connect/pessoal?number=5511999990000': { pairingCode: 'X' } };
  await wa.connect('5511999990000');
  assert.ok(!keys().some((k) => k.startsWith('DELETE')));
});

test('connect avisa quando a Evolution não devolve QR nem código', async () => {
  routes = { ...base('close'), 'GET /instance/connect/pessoal': { count: 0 }, 'GET /instance/connect/pessoal?number=5511999990000': {} };
  await assert.rejects(wa.connect(), /QR Code/);
  await assert.rejects(wa.connect('5511999990000'), /código de pareamento/);
});

test('connect transforma erro e queda da Evolution em EvolutionError 502', async () => {
  routes = { 'GET /instance/fetchInstances': () => json({ response: { message: ['Unauthorized'] } }, 401) };
  await assert.rejects(wa.connect(), (e) => e instanceof EvolutionError && e.status === 502 && /401: Unauthorized/.test(e.message));
  routes = { 'GET /instance/fetchInstances': () => new Response('x', { status: 500 }) };
  await assert.rejects(wa.connect(), (e) => /\(500\)/.test(e.message));
  routes = {};
  await assert.rejects(wa.connect(), /não respondeu/);
});

test('connect sem a EVOLUTION_API_KEY falha com 500 sem chamar a Evolution', async () => {
  await assert.rejects(evolution({ ...cfg, key: '' }).connect(), (e) => e.status === 500 && /EVOLUTION_API_KEY/.test(e.message));
  assert.equal(calls.length, 0);
});

test('logout desconecta e devolve o novo estado', async () => {
  routes = { 'DELETE /instance/logout/pessoal': {}, 'GET /instance/connectionState/pessoal': { instance: { state: 'close' } } };
  assert.deepEqual(await wa.logout(), { state: 'close' });
});
