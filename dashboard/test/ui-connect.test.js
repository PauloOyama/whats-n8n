// Interface: seção Conexão (passo 5) — QR Code renovado, código pelo número, polling, copiar e desconectar.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, routes, clip, json, $, $$, bound, text, tick, flush, click, submit, reset, called } from './dom.js';

const QR = 'data:image/png;base64,AAAA';
let state = 'close';
let connect;
// a Evolution simulada tem um estado só, que o topo (overview), o polling e o connect/logout enxergam
const reply = (r) => { if (r.state) state = r.state; return r; };

before(async () => {
  await loadApp();
  const base = routes['GET /api/overview'];
  routes['GET /api/overview'] = () => ({ ...base, state });
  routes['GET /api/whatsapp/state'] = () => ({ state, instance: 'pessoal' });
  routes['POST /api/whatsapp/connect'] = async (req) => { const r = await connect(req); return r instanceof Response ? r : reply(r); };
});
beforeEach(() => { reset(); connect = () => ({ instance: 'pessoal', state: 'connecting', qr: QR }); });

const box = () => $('[data-connect]');
const closed = () => $('[data-wa-closed]');
const live = () => text('wa-live');
async function setState(s) { state = s; await tick(20000); }

test('conectado: mostra só o estado e o Desconectar', () => {
  assert.equal(box().dataset.state, 'open');
  assert.equal(text('wa-label'), 'Conectado');
  assert.equal(closed().hidden, true);
  assert.equal($('[data-wa="logout"]').hidden, false);
});

test('estados sem conexão abrem o QR e o código', async () => {
  for (const [s, label] of [['close', 'Desconectado'], ['unknown', 'Ainda não conectado'], ['offline', 'Evolution API fora do ar'], ['connecting', 'Aguardando o celular'], ['estranho', 'estranho']]) {
    await setState(s);
    assert.equal(box().dataset.state, s);
    assert.equal(text('wa-label'), label);
    assert.equal(closed().hidden, false, s);
    assert.equal($('[data-wa="logout"]').hidden, true);
  }
  assert.equal(text('wa-text'), 'Estado da conexão: estranho');
  await setState('close');
});

test('Gerar QR Code mostra a imagem, o contador e avisa', async () => {
  await click('[data-wa="qr"]');
  const req = called('POST /api/whatsapp/connect')[0];
  assert.deepEqual(JSON.parse(req.opts.body), {});
  const img = $('[data-bind="wa-qr"] img');
  assert.equal(img.getAttribute('src'), QR);
  assert.match(img.alt, /instância pessoal/);
  assert.ok(bound('wa-qr').classList.contains('has-qr'));
  assert.equal(document.activeElement, bound('wa-qr'));
  assert.equal(text('wa-timer'), 'Vale por mais 40 s');
  assert.equal($('[data-wa="qr"]').textContent, 'Gerar outro');
  assert.equal(box().dataset.state, 'connecting');
  await tick(60);
  assert.match(live(), /QR Code pronto. Vale por 40 segundos/);
  await tick(1000);
  assert.equal(text('wa-timer'), 'Vale por mais 39 s');
});

test('polling a cada 3 s enquanto o QR está na tela, sem mudar nada', async () => {
  await tick(3000);
  assert.ok(called('GET /api/whatsapp/state').length >= 1);
  assert.equal(box().dataset.state, 'connecting');
});

test('QR expira, renova sozinho até 5 vezes e depois pede Gerar de novo', async () => {
  for (let i = 1; i <= 5; i++) {
    await tick(40000);
    assert.equal(called('POST /api/whatsapp/connect').length, i, `renovação ${i}`);
    await tick(60);
    assert.equal(live(), 'QR Code renovado.');
  }
  await tick(40000);
  assert.equal(called('POST /api/whatsapp/connect').length, 5);
  assert.match(text('wa-qr'), /O QR Code expirou/);
  assert.equal(bound('wa-qr').classList.contains('has-qr'), false);
  assert.equal($('[data-wa="qr"]').textContent, 'Gerar de novo');
  assert.equal(text('wa-timer'), '');
  await tick(60);
  assert.match(live(), /expirou/);
  reset();
  await tick(3000);
  assert.equal(called('GET /api/whatsapp/state').length, 0, 'polling parou');
});

test('celular conecta durante o QR: para tudo, limpa e atualiza o topo', async () => {
  await click('[data-wa="qr"]');
  state = 'open';
  reset();
  await tick(3000);
  assert.equal(box().dataset.state, 'open');
  assert.equal(closed().hidden, true);
  assert.match(text('wa-qr'), /O QR Code aparece aqui/);
  assert.equal($('[data-wa="qr"]').textContent, 'Gerar QR Code');
  assert.equal(called('GET /api/overview').length, 1);
  await tick(60);
  assert.equal(live(), 'WhatsApp conectado.');
  reset();
  await tick(3000);
  assert.equal(called('GET /api/whatsapp/state').length, 0);
});

test('Gerar QR com o WhatsApp já conectado só avisa', async () => {
  await setState('close');
  connect = () => ({ instance: 'pessoal', state: 'open' });
  await click('[data-wa="qr"]');
  assert.equal(box().dataset.state, 'open');
  await tick(60);
  assert.equal(live(), 'O WhatsApp já está conectado.');
});

test('erro da Evolution aparece embaixo e o QR volta ao início', async () => {
  await setState('close');
  connect = () => json({ error: 'A Evolution API não respondeu.' }, 502);
  await click('[data-wa="qr"]');
  assert.equal(bound('wa-error').hidden, false);
  assert.equal(text('wa-error'), 'A Evolution API não respondeu.');
  assert.match(text('wa-qr'), /aparece aqui/);
  connect = () => ({ instance: 'pessoal', state: 'connecting', qr: QR });
  await click('[data-wa="qr"]');
  assert.equal(bound('wa-error').hidden, true);
});

test('clique duplo enquanto gera não faz dois pedidos', async () => {
  await setState('close');
  let release;
  connect = () => new Promise((r) => { release = () => r({ instance: 'pessoal', state: 'connecting', qr: QR }); });
  $('[data-wa="qr"]').click();
  await flush();
  assert.equal($('[data-wa="qr"]').disabled, true);
  assert.match(text('wa-qr'), /Gerando o QR Code/);
  $('[data-wa="qr"]').disabled = false;
  $('[data-wa="qr"]').click();
  await flush();
  release();
  await flush();
  assert.equal(called('POST /api/whatsapp/connect').length, 1);
});

test('aba Código: troca o passo a passo e para o QR', async () => {
  await click('[data-wa-mode="code"]');
  assert.equal($('[data-wa-mode="code"]').getAttribute('aria-pressed'), 'true');
  assert.equal($('[data-wa-panel="qr"]').hidden, true);
  assert.equal($('[data-wa-panel="code"]').hidden, false);
  assert.equal($('[data-wa-step="code"]').hidden, false);
  assert.equal($('[data-wa-step="qr"]').hidden, true);
  assert.equal(text('wa-timer'), '');
  reset();
  await click('[data-wa-mode="code"]'); // mesma aba: nada muda
  assert.equal($('[data-wa-panel="code"]').hidden, false);
});

test('telefone curto é recusado sem chamar a API', async () => {
  $('#wa-phone').value = '9999';
  await submit('#form-wa-code');
  assert.match(text('wa-error'), /com DDD/);
  assert.equal(document.activeElement, $('#wa-phone'));
  assert.equal(called('POST /api/whatsapp/connect').length, 0);
});

test('código pelo número: formatado, focado e lido letra a letra', async () => {
  connect = () => ({ instance: 'pessoal', state: 'connecting', pairingCode: 'WZYX1234' });
  $('#wa-phone').value = '11 99999-0000';
  await submit('#form-wa-code');
  assert.deepEqual(JSON.parse(called('POST /api/whatsapp/connect')[0].opts.body), { phone: '11 99999-0000' });
  assert.equal(bound('wa-code-box').hidden, false);
  assert.equal(text('wa-code'), 'WZYX-1234');
  assert.equal(document.activeElement, bound('wa-code'));
  await tick(60);
  assert.equal(live(), 'Código pronto: W Z Y X 1 2 3 4');
});

test('código com outro formato aparece como veio', async () => {
  connect = () => ({ instance: 'pessoal', state: 'connecting', pairingCode: 'AB-12' });
  await submit('#form-wa-code');
  assert.equal(text('wa-code'), 'AB-12');
});

test('Copiar usa a área de transferência', async () => {
  connect = () => ({ instance: 'pessoal', state: 'connecting', pairingCode: 'WZYX1234' });
  await submit('#form-wa-code');
  await click('[data-wa="copy"]');
  assert.equal(clip.text, 'WZYX1234');
  await tick(60);
  assert.equal(live(), 'Código copiado.');
});

test('Copiar sem HTTPS usa o execCommand', async () => {
  clip.secure = false;
  await click('[data-wa="copy"]');
  assert.equal(clip.text, 'exec:copy');
  assert.equal($$('textarea[readonly]').length, 0, 'campo temporário removido');
  clip.secure = true;
});

test('Copiar negado e sem execCommand lê o código', async () => {
  clip.fail = true; clip.exec = false;
  await click('[data-wa="copy"]');
  await tick(60);
  assert.equal(live(), 'Não deu para copiar. O código é W Z Y X 1 2 3 4');
  clip.fail = false; clip.exec = true;
});

test('código expira em 3 minutos e o polling para', async () => {
  await tick(180000);
  assert.equal(bound('wa-code-box').hidden, true);
  assert.equal(text('wa-error'), 'O código expirou. Gere outro.');
  reset();
  await tick(3000);
  assert.equal(called('GET /api/whatsapp/state').length, 0);
});

test('resposta chega depois de trocar de aba: é ignorada', async () => {
  let release;
  connect = () => new Promise((r) => { release = () => r({ instance: 'pessoal', state: 'connecting', pairingCode: 'X' }); });
  await submit('#form-wa-code');
  await click('[data-wa-mode="qr"]');
  release();
  await flush();
  assert.equal(bound('wa-code-box').hidden, true);
  connect = () => new Promise((r) => { release = () => r({ instance: 'pessoal', state: 'connecting', qr: QR }); });
  await click('[data-wa="qr"]');
  await click('[data-wa-mode="code"]');
  release();
  await flush();
  assert.equal($('[data-bind="wa-qr"] img'), null);
  await click('[data-wa-mode="qr"]');
});

test('estado que falha no polling é ignorado', async () => {
  await click('[data-wa="qr"]');
  routes['GET /api/whatsapp/state'] = () => json({ error: 'x' }, 500);
  await tick(3000);
  assert.equal(box().dataset.state, 'connecting');
  routes['GET /api/whatsapp/state'] = () => ({ state, instance: 'pessoal' });
});

test('Desconectar pede confirmação, clicar fora desiste', async () => {
  await setState('open');
  const out = $('[data-wa="logout"]');
  await click(out);
  assert.equal(out.textContent, 'Confirmar: desconectar');
  assert.ok(out.classList.contains('is-confirm'));
  assert.equal(called('POST /api/whatsapp/logout').length, 0);
  await click('#conexao-h');
  assert.equal(out.textContent, 'Desconectar');
  await click('#conexao-h'); // sem confirmação pendente: nada
  assert.equal(out.textContent, 'Desconectar');
});

test('Desconectar confirmado desconecta e atualiza', async () => {
  routes['POST /api/whatsapp/logout'] = () => reply({ instance: 'pessoal', state: 'close' });
  const out = $('[data-wa="logout"]');
  await click(out); await click(out);
  assert.equal(called('POST /api/whatsapp/logout').length, 1);
  assert.equal(box().dataset.state, 'close');
  assert.equal(closed().hidden, false);
  assert.ok(called('GET /api/overview').length >= 1);
  await tick(60);
  assert.match(live(), /WhatsApp desconectado/);
});

test('Desconectar que a Evolution não efetivou: o topo atualizado mostra a verdade (conectado)', async () => {
  await setState('open');
  routes['POST /api/whatsapp/logout'] = () => ({ instance: 'pessoal', state: 'open' });
  const out = $('[data-wa="logout"]');
  await click(out); await click(out);
  assert.equal(called('POST /api/whatsapp/logout').length, 1);
  assert.ok(called('GET /api/overview').length >= 1);
  assert.equal(box().dataset.state, 'open');
});

test('Desconectar com erro mostra a mensagem e volta o botão', async () => {
  await setState('open');
  routes['POST /api/whatsapp/logout'] = () => json({ error: 'A Evolution API recusou o pedido (401).' }, 502);
  const out = $('[data-wa="logout"]');
  await click(out); await click(out);
  assert.equal(text('wa-text'), 'A Evolution API recusou o pedido (401).');
  assert.equal(out.textContent, 'Desconectar');
  assert.equal(out.disabled, false);
});
