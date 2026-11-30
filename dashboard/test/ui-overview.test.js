// Interface: topo (visão geral), fluxos, changelog, envios, fotos de perfil e atualização automática.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, routes, calls, errors, json, iso, $, $$, bound, text, tick, flush, fire, reset, called } from './dom.js';

const FLOWS = [
  { id: 'whatsAgendar0001', found: true, active: true, trigger: 'webhook', steps: ['Recebe', 'Grava <b>'], errors_24h: 2,
    executions_url: 'http://n8n/exec', metric: { value: 7, label: 'agendadas', at: iso('2026-11-30T10:00:00Z') }, n8n_url: 'http://n8n/w/1' },
  { id: 'whatsEnviar00001', found: true, active: false, trigger: 'a cada minuto', steps: [], errors_24h: 0,
    metric: { value: 0, label: 'enviadas' }, n8n_url: 'http://n8n/w/2' },
  { id: 'whatsResponder01', found: false, active: false, trigger: '-', steps: [], errors_24h: 0, metric: { value: 0, label: 'x' }, n8n_url: '' },
  { id: 'naoExisteNaPagina', found: true, active: true, trigger: '-', steps: [], metric: { value: 0, label: 'x' } },
];
const CHANGELOG = [
  { date: '2026-11-30', title: 'Painel com `código`', items: ['Item **forte** e <tag>'] },
];

before(async () => {
  await loadApp({ routes: { 'GET /api/flows': FLOWS, 'GET /api/changelog': CHANGELOG } });
});

test('a carga inicial chama todas as rotas do painel', () => {
  for (const k of ['GET /api/overview', 'GET /api/flows', 'GET /api/schedules', 'GET /api/replies', 'GET /api/changelog']) {
    assert.ok(called(k).length >= 1, k);
  }
  assert.deepEqual(errors, []);
});

test('topo: números, próximo envio e estado conectado', () => {
  assert.match(text('updated'), /^Atualizado às \d\d:\d\d$/);
  assert.equal(text('pending'), '2');
  assert.equal(text('failed'), '1');
  assert.equal(text('next'), 'hoje, 15:00');
  assert.equal(text('state-label'), 'Conectado');
  assert.equal($('[data-bind-state]').dataset.state, 'open');
  assert.equal(bound('state-link').hidden, true);
  assert.equal(text('sent_today'), '3');
  assert.equal(text('groups'), '5');
});

test('envios: gráfico proporcional e últimas mensagens com nome, grupo e origem', () => {
  const bars = $$('.chart__bar');
  assert.equal(bars.length, 2);
  assert.equal(bars[0].style.height, '100%');
  assert.equal(bars[1].style.height, '0%');
  const feed = $$('[data-bind="feed"] li');
  assert.equal(feed.length, 3);
  assert.match(feed[0].textContent, /Ana[\s\S]*recebida · hoje, 08:00 · oi/);
  assert.match(feed[1].textContent, /Família[\s\S]*regra · ontem, 08:00/);
  assert.match(feed[2].textContent, /Grupo[\s\S]*outro · 20\/11, 08:00 · x/);
  assert.equal(feed[0].querySelector('.feed__dir').textContent, '↓');
  assert.equal(feed[1].querySelector('.feed__dir').textContent, '↑');
});

test('fluxos: estado, passos escapados, erros com link e métrica', () => {
  const [a, b, c] = ['whatsAgendar0001', 'whatsEnviar00001', 'whatsResponder01'].map((id) => $(`[data-flow="${id}"]`));
  const badge = (card) => card.querySelector('[data-bind="flow-state"]');
  assert.equal(badge(a).textContent, 'ativo');
  assert.equal(badge(a).dataset.on, 'true');
  assert.equal(badge(b).textContent, 'desativado');
  assert.equal(badge(c).textContent, 'não importado');
  assert.equal(badge(c).dataset.on, 'false');
  assert.equal(a.querySelector('[data-bind="flow-trigger"]').textContent, 'Quando roda: webhook');
  assert.equal(a.querySelectorAll('[data-bind="flow-steps"] li')[1].textContent, 'Grava <b>');
  const metric = a.querySelector('[data-bind="flow-metric"]');
  assert.match(metric.textContent, /7 agendadas, hoje, 07:00 · 2 com erro em 24 h/);
  assert.equal(metric.querySelector('a').getAttribute('href'), 'http://n8n/exec');
  assert.doesNotMatch(b.querySelector('[data-bind="flow-metric"]').textContent, /erro/);
  const link = a.querySelector('[data-bind="flow-link"]');
  assert.equal(link.getAttribute('href'), 'http://n8n/w/1');
  assert.equal(link.target, '_blank');
});

test('changelog: data por extenso, código e negrito, resto escapado; carrega uma vez só', async () => {
  const entry = $('.changelog__entry');
  assert.equal(entry.querySelector('time').getAttribute('datetime'), '2026-11-30');
  assert.equal(entry.querySelector('time').textContent, '30 de novembro de 2026');
  assert.equal(entry.querySelector('h3 code').textContent, 'código');
  assert.equal(entry.querySelector('li strong').textContent, 'forte');
  assert.match(entry.querySelector('li').innerHTML, /&lt;tag&gt;/);
  reset();
  await tick(20000);
  assert.equal(called('GET /api/changelog').length, 0);
  assert.equal(called('GET /api/overview').length, 1);
});

test('números do envio só são reescritos quando mudam e removem o contador animado', async () => {
  const el = bound('received_today');
  el.classList.add('mo-cr');
  el.setAttribute('aria-label', '4');
  el.innerHTML = '<span class="mo-cr__col">4</span>';
  routes['GET /api/overview'] = { ...routes['GET /api/overview'], counts: { ...routes['GET /api/overview'].counts, received_today: 9 } };
  await tick(20000);
  assert.equal(el.textContent, '9');
  assert.equal(el.classList.contains('mo-cr'), false);
  assert.equal(el.hasAttribute('aria-label'), false);
});

test('estados da conexão no topo e link Conectar agora', async () => {
  const cases = [
    ['connecting', 'Aguardando', false], ['close', 'Desconectado', false], ['unknown', 'Sem instância', false],
    ['offline', 'Sem resposta', true], ['qrcode', 'Desconhecido', true], ['open', 'Conectado', true],
  ];
  for (const [state, label, linkHidden] of cases) {
    routes['GET /api/overview'] = { ...routes['GET /api/overview'], state };
    await tick(20000);
    assert.equal(text('state-label'), label, state);
    assert.equal(bound('state-link').hidden, linkHidden, state);
  }
  assert.equal(text('state-title'), 'WhatsApp conectado e enviando');
});

test('sem próximo envio, sem atividade e gráfico vazio', async () => {
  routes['GET /api/overview'] = { ...routes['GET /api/overview'], next: [], activity: [], days: [{ day: 'd', label: '30/11', sent: 0 }] };
  await tick(20000);
  assert.equal(text('next'), 'nenhum');
  assert.match(text('feed'), /Nenhuma mensagem registrada/);
  assert.equal($('.chart__bar').style.height, '0%');
});

test('erro da API mostra o aviso no topo', async () => {
  routes['GET /api/overview'] = json({ error: 'caiu' }, 500);
  await tick(20000);
  assert.match(text('updated'), /Não consegui falar com o painel/);
  assert.ok(errors.some((e) => /caiu/.test(e)));
});

test('erro sem JSON vira "Erro <status>"', async () => {
  routes['GET /api/overview'] = () => new Response('<html>', { status: 502 });
  errors.length = 0;
  await tick(20000);
  assert.ok(errors.some((e) => /Erro 502/.test(e)));
});

test('aba escondida não atualiza; voltar para a aba atualiza', async () => {
  routes['GET /api/overview'] = { ...await import('./dom.js').then((m) => m.defaults()['GET /api/overview']) };
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  reset();
  await tick(20000);
  assert.equal(calls.length, 0);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  fire(document, 'visibilitychange');
  await flush();
  assert.equal(called('GET /api/overview').length, 1);
});

test('foto de perfil que falha some e não é pedida de novo', async () => {
  routes['GET /api/schedules'] = { total: 2, counts: { pending: 2 }, items: [
    { id: 1, status: 'pending', phone: '5511999990000', send_at: iso('2026-11-30T18:00:00Z'), attempts: 0 },
    { id: 2, status: 'pending', phone: '5511999990000', send_at: iso('2026-11-30T19:00:00Z'), attempts: 0 },
  ] };
  await tick(20000);
  const imgs = $$('[data-bind="queue"] img.avatar__img');
  assert.equal(imgs.length, 2);
  assert.equal(imgs[0].getAttribute('src'), '/api/avatar/5511999990000');
  fire(imgs[0], 'error', { bubbles: false });
  assert.equal(imgs[0].isConnected, false);
  fire($('[data-bind="queue"]'), 'error'); // erro que não é de foto: ignorado
  await tick(20000);
  assert.equal($$('[data-bind="queue"] img.avatar__img').length, 0);
});
