// Interface: respostas automáticas — lista, criar, editar, ligar/desligar e apagar com confirmação.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, routes, json, $, $$, text, tick, click, submit, reset, called } from './dom.js';

let db = [
  { id: '1', keyword: 'pix', match_type: 'contains', reply: 'Minha chave <b>', priority: 10, active: true },
  { id: '2', keyword: 'oi', match_type: 'exact', reply: 'Olá {nome}', priority: 100, active: false },
  { id: '3', keyword: 'menu', match_type: 'outro', reply: 'x', priority: 5, active: true },
];

before(async () => { await loadApp({ routes: { 'GET /api/replies': () => db } }); });
beforeEach(() => reset());

const rows = () => $$('[data-bind="replies"] tr');
const status = () => $('[data-reply-status]').textContent;
const body = (key) => JSON.parse(called(key).at(-1).opts.body);
const fill = (kw, match, reply, prio) => {
  $('#r-keyword').value = kw; $('#r-match').value = match; $('#r-reply').value = reply; $('#r-priority').value = prio;
};

test('lista as regras com situação, texto escapado e resumo', () => {
  const r = rows();
  assert.equal(r.length, 3);
  assert.equal(r[0].querySelector('.reply__kw').textContent, 'pix');
  assert.equal(r[0].querySelector('.reply__match').textContent, 'Contém');
  assert.equal(r[0].querySelector('.queue__msg p').innerHTML, 'Minha chave &lt;b&gt;');
  assert.equal(r[0].querySelector('[data-ract="toggle"]').textContent, 'Desligar');
  assert.ok(r[1].classList.contains('reply__off'));
  assert.equal(r[1].querySelector('.reply__match').textContent, 'É exatamente');
  assert.equal(r[1].querySelector('[data-ract="toggle"]').textContent, 'Ligar');
  assert.match(r[1].textContent, /Desligada/);
  assert.equal(r[2].querySelector('.reply__match').textContent, 'outro');
  assert.equal(text('replies-info'), '3 regras, 2 ativas. Valem na próxima mensagem que chegar.');
});

test('criar resposta curta com "Contém" avisa sobre palavras parecidas', async () => {
  routes['POST /api/replies'] = (req) => { db = [...db, { ...JSON.parse(req.opts.body), id: '4', active: true }]; return { id: 4 }; };
  fill(' ola ', 'contains', 'Oi!', '50');
  await submit('#form-reply');
  assert.deepEqual(body('POST /api/replies'), { keyword: ' ola ', match_type: 'contains', reply: 'Oi!', priority: '50' });
  assert.match(status(), /^Resposta criada: "ola". Atenção: com "Contém", "ola" também bate/);
  assert.equal($('#r-keyword').value, '');
  assert.equal(rows().length, 4);
});

test('criar resposta longa não avisa', async () => {
  fill('cardápio', 'contains', 'Segue', '1');
  await submit('#form-reply');
  assert.equal(status(), 'Resposta criada: "cardápio".');
});

test('erros 422 marcam os campos; erro geral mostra a mensagem', async () => {
  routes['POST /api/replies'] = json({ errors: { keyword: 'Falta a palavra.', reply: 'Falta a resposta.' } }, 422);
  await submit('#form-reply');
  assert.equal($('#r-keyword').getAttribute('aria-invalid'), 'true');
  assert.equal($('#r-reply-err').textContent, 'Falta a resposta.');
  assert.equal(document.activeElement, $('#r-keyword'));
  assert.equal(status(), 'Corrija 2 campos para salvar.');
  routes['POST /api/replies'] = json({ errors: { priority: 'Número de 0 a 1000.' } }, 422);
  await submit('#form-reply');
  assert.equal(status(), 'Corrija 1 campo para salvar.');
  assert.equal($('#r-keyword').hasAttribute('aria-invalid'), false);
  routes['POST /api/replies'] = json({ error: 'Banco fora.' }, 500);
  await submit('#form-reply');
  assert.equal(status(), 'Banco fora.');
  assert.equal($('[data-bind="reply-submit"]').disabled, false);
});

test('editar preenche o formulário, salva com PUT e volta ao normal', async () => {
  await click('[data-ract="edit"][data-id="2"]');
  assert.equal($('#r-keyword').value, 'oi');
  assert.equal($('#r-match').value, 'exact');
  assert.equal($('[data-bind="reply-submit"]').textContent, 'Salvar alterações');
  assert.equal($('[data-bind="reply-cancel"]').hidden, false);
  assert.equal(status(), 'Editando "oi".');
  assert.equal(document.activeElement, $('#r-keyword'));
  // enquanto edita, a atualização automática não redesenha
  reset();
  await tick(20000);
  assert.equal(called('GET /api/replies').length, 0);
  routes['PUT /api/replies/2'] = { ok: true };
  $('#r-reply').value = 'Olá!';
  await submit('#form-reply');
  assert.equal(body('PUT /api/replies/2').reply, 'Olá!');
  assert.equal(status(), 'Resposta atualizada: "oi".');
  assert.equal($('[data-bind="reply-submit"]').textContent, 'Salvar resposta');
  assert.equal($('[data-bind="reply-cancel"]').hidden, true);
});

test('cancelar edição limpa e recarrega', async () => {
  await click('[data-ract="edit"][data-id="1"]');
  await click('[data-bind="reply-cancel"]');
  assert.equal($('#r-keyword').value, '');
  assert.equal(status(), '');
  assert.equal(called('GET /api/replies').length, 1);
});

test('editar id que sumiu não faz nada', async () => {
  const b = $('[data-ract="edit"][data-id="1"]');
  b.dataset.id = '999';
  await click(b);
  assert.equal($('[data-bind="reply-cancel"]').hidden, true);
  b.dataset.id = '1';
});

test('ligar/desligar chama a API e recarrega', async () => {
  routes['POST /api/replies/2/toggle'] = () => { db = db.map((r) => (r.id === '2' ? { ...r, active: true } : r)); return { ok: true }; };
  await click('[data-ract="toggle"][data-id="2"]');
  assert.equal(called('POST /api/replies/2/toggle').length, 1);
  assert.equal(rows()[1].querySelector('[data-ract="toggle"]').textContent, 'Desligar');
});

test('ligar/desligar durante uma edição atualiza a lista sem sair da edição', async () => {
  await click('[data-ract="edit"][data-id="1"]');
  await click('[data-ract="toggle"][data-id="2"]');
  assert.equal($('[data-bind="reply-cancel"]').hidden, false);
  assert.equal(called('GET /api/replies').length, 1);
  await click('[data-bind="reply-cancel"]');
});

test('apagar pede confirmação; clicar fora desiste', async () => {
  await click('[data-ract="ask-delete"][data-id="3"]');
  const confirm = $('[data-ract="delete"][data-id="3"]');
  assert.equal(confirm.textContent, 'Confirmar exclusão');
  assert.equal(document.activeElement, confirm);
  reset();
  await tick(20000);
  assert.equal(called('GET /api/replies').length, 0, 'não redesenha durante a confirmação');
  await click('#respostas-h');
  assert.equal($('[data-ract="delete"]'), null);
  await click('#respostas-h');
});

test('apagar confirmado chama DELETE e some da lista', async () => {
  routes['DELETE /api/replies/3'] = () => { db = db.filter((r) => r.id !== '3'); return { ok: true }; };
  await click('[data-ract="ask-delete"][data-id="3"]');
  await click('[data-ract="delete"][data-id="3"]');
  assert.equal(called('DELETE /api/replies/3').length, 1);
  assert.equal($('[data-id="3"]'), null);
});

test('apagar a regra que está sendo editada encerra a edição', async () => {
  routes['DELETE /api/replies/1'] = () => { db = db.filter((r) => r.id !== '1'); return { ok: true }; };
  await click('[data-ract="edit"][data-id="1"]');
  await click('[data-ract="ask-delete"][data-id="1"]');
  await click('[data-ract="delete"][data-id="1"]');
  assert.equal($('[data-bind="reply-cancel"]').hidden, true);
  assert.equal($('[data-id="1"]'), null);
});

test('apagar outra regra durante a edição mantém a edição', async () => {
  routes['DELETE /api/replies/4'] = () => { db = db.filter((r) => r.id !== '4'); return { ok: true }; };
  await click('[data-ract="edit"][data-id="2"]');
  await click('[data-ract="ask-delete"][data-id="4"]');
  await click('[data-ract="delete"][data-id="4"]');
  assert.equal($('[data-bind="reply-cancel"]').hidden, false);
  await click('[data-bind="reply-cancel"]');
});

test('erro ao apagar mostra a mensagem e libera o botão', async () => {
  routes['DELETE /api/replies/2'] = json({ error: 'Não apagou.' }, 500);
  await click('[data-ract="ask-delete"][data-id="2"]');
  const b = $('[data-ract="delete"][data-id="2"]');
  await click(b);
  assert.equal(text('replies-info'), 'Não apagou.');
  assert.equal(b.disabled, false);
  await click('#respostas-h');
});

test('clique na tabela fora dos botões não faz nada; lista vazia mostra o convite', async () => {
  await click('[data-bind="replies"] td');
  db = [];
  await tick(20000);
  assert.match(text('replies'), /Nenhuma resposta cadastrada/);
  assert.equal(text('replies-info'), '');
});
