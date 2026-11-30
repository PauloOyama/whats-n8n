// Interface: fila de mensagens — linhas, abas, busca, paginação, cancelar e enviar de novo.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, routes, scrolled, json, iso, $, $$, text, tick, flush, click, fire, reset, called } from './dom.js';

const at = (h) => iso(`2026-11-30T${h}:00Z`);
const ITEMS = [
  { id: 1, status: 'pending', phone: '5511999990000', contact_name: 'Ana', text: 'Oi <b>Ana</b>', send_at: at('18:00'), attempts: 0,
    repeat_every: 1, repeat_unit: 'day', repeat_until: '2026-12-31' },
  { id: 2, status: 'pending', phone: '120363@g.us', group_name: 'Família', text: '', has_media: true, media_type: 'image',
    media_filename: 'foto.jpg', send_at: at('19:00'), attempts: 0, repeat_every: 3, repeat_unit: 'week' },
  { id: 3, status: 'sent', phone: '5511888880000', text: 'feito', send_at: at('09:00'), sent_at: at('09:01'), attempts: 2 },
  { id: 4, status: 'failed', phone: '120364@g.us', text: null, has_media: true, media_type: 'document', media_filename: null,
    send_at: at('08:00'), attempts: 3, error: 'x'.repeat(200) },
  { id: 5, status: 'canceled', phone: 'abc', text: 't', has_media: true, media_type: 'audio', send_at: at('07:00'), attempts: 1,
    repeat_every: 2, repeat_unit: 'year' },
  { id: 6, status: 'sending', phone: '5511777770000', text: 'saindo', send_at: at('12:00'), attempts: 1 },
  { id: 7, status: 'sent', phone: '5511777770000', text: '', has_media: true, media_type: 'video', media_filename: 'v.mp4', send_at: at('06:00') },
];
const page = (items, total = items.length) => ({ total, counts: { pending: 2, sent: 2, failed: 1, canceled: 1, outro: 9 }, items });

before(async () => { await loadApp({ routes: { 'GET /api/schedules': page(ITEMS) } }); });
beforeEach(() => reset());

const rows = () => $$('[data-bind="queue"] tr');
const lastQuery = () => called('GET /api/schedules').at(-1).url.searchParams;

test('linhas: destino, repetição, mídia, erro, tentativas e ações certas', () => {
  const r = rows();
  assert.equal(r.length, 7);
  assert.match(r[0].textContent, /Ana/);
  assert.match(r[0].textContent, /\(11\) 99999-0000/);
  assert.match(r[0].querySelector('.queue__repeat').textContent, /todo dia até 2026-12-31/);
  assert.equal(r[0].querySelector('.queue__msg p').innerHTML, 'Oi &lt;b&gt;Ana&lt;/b&gt;');
  assert.equal(r[0].querySelector('[data-act]').textContent, 'Cancelar e parar repetição');
  assert.ok(r[0].querySelector('.queue__file').classList.contains('is-empty'));

  assert.match(r[1].textContent, /Família[\s\S]*grupo/);
  assert.match(r[1].querySelector('.queue__repeat').textContent, /a cada 3 semanas/);
  assert.equal(r[1].querySelector('.thumb img').getAttribute('src'), '/api/schedules/2/media');
  assert.equal(r[1].querySelector('.queue__msg p').textContent, 'foto.jpg');

  assert.match(r[2].textContent, /saiu hoje, 06:01/);
  assert.match(r[2].textContent, /Enviada · 2 tentativas/);
  assert.equal(r[2].querySelector('[data-act]'), null);
  assert.ok(r[2].querySelector('.queue__actions').classList.contains('is-empty'));
  assert.match(r[2].textContent, /\(11\) 88888-0000[\s\S]*contato/);

  assert.match(r[3].textContent, /Grupo[\s\S]*120364@g\.us/);
  assert.equal(r[3].querySelector('.thumb').textContent, 'Documento');
  assert.equal(r[3].querySelector('.queue__msg small').textContent.length, 140);
  assert.equal(r[3].querySelector('[data-act]').textContent, 'Enviar de novo');
  assert.match(r[3].textContent, /Falhou · 3 tentativas/);

  assert.equal(r[4].querySelector('.thumb').textContent, 'Arquivo');
  assert.match(r[4].querySelector('.queue__repeat').textContent, /a cada 2 year/);
  assert.equal(r[4].querySelector('[data-act]').dataset.act, 'retry');
  assert.equal(r[4].querySelector('img.avatar__img'), null, 'telefone inválido: sem foto');

  assert.match(r[5].textContent, /Enviando/);
  assert.equal(r[6].querySelector('.thumb').textContent, 'Vídeo');
});

test('contadores das abas e informação de paginação', () => {
  assert.equal($('[data-count="pending"]').textContent, '2');
  assert.equal($('[data-count="failed"]').textContent, '1');
  assert.equal(text('queue-info'), 'Mostrando 1 a 7 de 7');
  assert.equal($('[data-page="-1"]').disabled, true);
  assert.equal($('[data-page="1"]').disabled, true);
});

test('trocar de aba pede a situação e marca a aba', async () => {
  routes['GET /api/schedules'] = page([]);
  await click('#fila [data-status="failed"]');
  assert.equal(lastQuery().get('status'), 'failed');
  assert.equal(lastQuery().get('page'), '0');
  assert.equal($('#fila [data-status="failed"]').getAttribute('aria-pressed'), 'true');
  assert.equal($('#fila [data-status="pending"]').getAttribute('aria-pressed'), 'false');
  assert.match(text('queue'), /Nenhuma falha/);
  assert.equal(text('queue-info'), '');
});

test('as abas da Conexão não mexem na fila (regressão)', async () => {
  await click('[data-wa-mode="code"]');
  assert.equal(called('GET /api/schedules').length, 0);
  assert.equal($('#fila [data-status="failed"]').getAttribute('aria-pressed'), 'true');
  await click('[data-wa-mode="qr"]');
});

test('busca espera 250 ms e mostra "nada encontrado"', async () => {
  $('#busca').value = '  ana ';
  fire('#busca', 'input');
  fire('#busca', 'input');
  await tick(200);
  assert.equal(called('GET /api/schedules').length, 0);
  await tick(60);
  assert.equal(called('GET /api/schedules').length, 1);
  assert.equal(lastQuery().get('q'), 'ana');
  assert.match(text('queue'), /Nada encontrado com essa busca/);
  $('#busca').value = '';
  fire('#busca', 'input');
  await tick(250);
});

test('paginação: próximas, anteriores e volta ao topo da fila', async () => {
  routes['GET /api/schedules'] = page(ITEMS.slice(0, 2), 120);
  await click('#fila [data-status="pending"]');
  assert.equal(text('queue-info'), 'Mostrando 1 a 50 de 120');
  assert.equal($('[data-page="1"]').disabled, false);
  await click('[data-page="1"]');
  assert.equal(lastQuery().get('page'), '1');
  assert.equal(text('queue-info'), 'Mostrando 51 a 100 de 120');
  assert.ok(scrolled.includes('fila'));
  await click('[data-page="1"]');
  assert.equal(text('queue-info'), 'Mostrando 101 a 120 de 120');
  assert.equal($('[data-page="1"]').disabled, true);
  // com rolagem interna (desktop) não pula para o topo da seção
  const box = $('.queue__scroll');
  Object.defineProperty(box, 'scrollHeight', { value: 900, configurable: true });
  scrolled.length = 0;
  await click('[data-page="-1"]');
  assert.equal(lastQuery().get('page'), '1');
  assert.deepEqual(scrolled, []);
  await click('[data-page="-1"]');
  await click('[data-page="-1"]');
  assert.equal(lastQuery().get('page'), '0');
});

test('cancelar envia o POST e recarrega fila e topo', async () => {
  routes['GET /api/schedules'] = page(ITEMS);
  await click('#fila [data-status="pending"]');
  routes['POST /api/schedules/1/cancel'] = { ok: true };
  reset();
  await click('[data-act="cancel"][data-id="1"]');
  assert.equal(called('POST /api/schedules/1/cancel').length, 1);
  assert.equal(called('GET /api/schedules').length, 1);
  assert.equal(called('GET /api/overview').length, 1);
});

test('erro ao enviar de novo aparece no rodapé e libera o botão', async () => {
  routes['POST /api/schedules/4/retry'] = json({ error: 'Só falhas ou canceladas.' }, 409);
  const b = $('[data-act="retry"][data-id="4"]');
  await click(b);
  assert.equal(text('queue-info'), 'Só falhas ou canceladas.');
  assert.equal(b.disabled, false);
});

test('clique fora de um botão na tabela não faz nada', async () => {
  await click('[data-bind="queue"] td');
  assert.equal(called('POST /api/schedules/1/cancel').length, 0);
});

test('erro ao carregar a fila mostra o aviso do painel', async () => {
  routes['GET /api/schedules'] = json({ error: 'sem banco' }, 500);
  await click('#fila [data-status="sent"]');
  await flush();
  assert.match($('[data-bind="updated"]').textContent, /Não consegui falar com o painel/);
});
