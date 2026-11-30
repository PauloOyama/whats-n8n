// Interface: formulário de agendamento — sugestões, etiquetas do Para, prévia, dia/hora, repetição e envio.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, routes, json, $, $$, bound, text, tick, flush, click, fire, type, user, submit, reset, called } from './dom.js';

const SUGGEST = [
  { kind: 'contact', value: '5511999990000', name: 'Ana', meta: '5511999990000' },
  { kind: 'group', value: '120363@g.us', name: 'Família', meta: '12 membros' },
];

before(async () => { await loadApp({ routes: { 'GET /api/destinations': SUGGEST } }); });
beforeEach(() => reset());

const chips = () => $$('[data-bind="to-chips"] .chip');
const status = () => $('[data-form-status]').textContent;
const list = () => $('#f-to-list');
const key = (k) => fire('#f-to', 'keydown', { key: k });
function setFile(file) {
  Object.defineProperty($('#f-file'), 'files', { value: file ? [file] : [], configurable: true });
  fire('#f-file', 'change');
}
const sentForm = () => called('POST /api/schedules').at(-1).opts.body;

test('começa com o dia e a hora de agora e a prévia vazia', () => {
  assert.equal($('#f-date').value, '2026-11-30');
  assert.equal($('#f-time').value, '09:00');
  assert.equal(text('pv-time'), '09:00');
  assert.equal(text('pv-name'), 'Escolha para quem enviar');
  assert.equal(text('pv-meta'), 'contato ou grupo');
  assert.equal(text('pv-text'), 'A mensagem aparece aqui enquanto você escreve.');
  assert.equal($('[data-repeat-custom]').hidden, true);
  assert.equal($('[data-repeat-until]').hidden, true);
});

test('dia e hora acompanham o relógio enquanto ninguém mexe', async () => {
  await tick(60000);
  assert.equal($('#f-time').value, '09:01');
  await tick(15 * 3600e3);
  assert.equal($('#f-date').value, '2026-12-01');
  assert.equal($('#f-time').value, '00:01');
});

test('sugestões: espera 2 letras, busca depois de 200 ms e mostra contato e grupo', async () => {
  await type('#f-to', 'a');
  await tick(300);
  assert.equal(called('GET /api/destinations').length, 0);
  assert.equal(list().hidden, true);
  await type('#f-to', 'an');
  await tick(200);
  assert.equal(called('GET /api/destinations')[0].url.searchParams.get('q'), 'an');
  const items = $$('#f-to-list li');
  assert.equal(items.length, 2);
  assert.match(items[0].textContent, /Contato[\s\S]*Ana[\s\S]*\(11\) 99999-0000/);
  assert.match(items[1].textContent, /Grupo[\s\S]*Família[\s\S]*12 membros/);
  assert.equal($('#f-to').getAttribute('aria-expanded'), 'true');
  assert.equal(text('pv-name'), 'an');
});

test('setas navegam em volta e Enter escolhe', async () => {
  key('ArrowDown');
  assert.equal($('#opt-0').getAttribute('aria-selected'), 'true');
  key('ArrowUp');
  assert.equal($('#opt-1').getAttribute('aria-selected'), 'true');
  assert.equal($('#f-to').getAttribute('aria-activedescendant'), 'opt-1');
  key('ArrowDown');
  assert.equal($('#opt-0').getAttribute('aria-selected'), 'true');
  key('Tab'); // outras teclas: nada
  key('Enter');
  await flush();
  assert.equal(chips().length, 1);
  assert.match(chips()[0].textContent, /Contato[\s\S]*Ana/);
  assert.equal(list().hidden, true);
  assert.equal($('#f-to').value, '');
  assert.equal(document.activeElement, $('#f-to'));
  assert.equal(text('pv-name'), 'Ana');
  assert.equal(text('pv-meta'), '(11) 99999-0000');
});

test('clique numa sugestão escolhe; Escape e perder o foco fecham a lista', async () => {
  await type('#f-to', 'fa');
  await tick(200);
  fire($$('#f-to-list li')[1].querySelector('span'), 'mousedown');
  await flush();
  assert.equal(chips().length, 2);
  assert.equal(text('pv-name'), 'Ana e mais 1');
  assert.equal(text('pv-meta'), '2 destinos · cada um recebe individualmente');
  fire(list(), 'mousedown'); // fora de um item
  await type('#f-to', 'fa');
  await tick(200);
  key('Escape');
  assert.equal(list().hidden, true);
  await type('#f-to', 'fa');
  await tick(200);
  fire('#f-to', 'blur');
  await tick(120);
  assert.equal(list().hidden, true);
  $('#f-to').value = '';
});

test('busca de destinos com erro só esconde a lista', async () => {
  routes['GET /api/destinations'] = json({ error: 'x' }, 500);
  await type('#f-to', 'zz');
  await tick(200);
  assert.equal(list().hidden, true);
  routes['GET /api/destinations'] = SUGGEST;
  $('#f-to').value = '';
});

test('Enter adiciona o que foi digitado; repetido e Backspace', async () => {
  key('Enter'); // campo vazio: nada
  assert.equal(chips().length, 2);
  $('#f-to').value = '11 98888-7777';
  key('Enter');
  assert.equal(chips().length, 3);
  assert.match(chips()[2].textContent, /A conferir[\s\S]*11 98888-7777/);
  $('#f-to').value = 'Ana';
  key('Enter');
  $('#f-to').value = 'Ana';
  key('Enter');
  assert.equal(status(), 'Ana já está na lista.');
  assert.equal(chips().length, 4);
  key('Backspace');
  assert.equal(chips().length, 3);
  $('#f-to').value = 'x';
  key('Backspace'); // com texto no campo não apaga etiqueta
  assert.equal(chips().length, 3);
  $('#f-to').value = '';
});

test('botão × remove a etiqueta e clique fora dele não', async () => {
  await click($('[data-bind="to-chips"] .chip__name'));
  assert.equal(chips().length, 3);
  await click('[data-rm="0"]');
  assert.equal(chips().length, 2);
  assert.equal(text('pv-name'), 'Família e mais 1');
});

test('prévia com um destino: grupo, telefone digitado e texto livre', async () => {
  await click('[data-rm="1"]');
  assert.equal(text('pv-name'), 'Família');
  assert.equal(text('pv-meta'), '12 membros');
  await click('[data-rm="0"]');
  assert.equal(bound('to-chips').hidden, true);
  $('#f-to').value = '11 97777-6666'; key('Enter');
  assert.equal(text('pv-meta'), 'telefone');
  assert.ok($('[data-bind="pv-initial"] img'), 'telefone válido tem foto');
  await click('[data-rm="0"]');
  await type('#f-to', 'Grupo da Escola');
  assert.equal(text('pv-meta'), 'contato ou grupo');
  await type('#f-to', '11999990000');
  assert.equal(text('pv-meta'), 'telefone');
  await type('#f-to', '');
  await type('#f-text', 'Bom dia');
  assert.equal(text('pv-text'), 'Bom dia');
});

test('no máximo 50 destinos', async () => {
  for (let i = 0; i < 51; i++) { $('#f-to').value = `5511900000${String(i).padStart(3, '0')}`; key('Enter'); }
  assert.equal(chips().length, 50);
  assert.equal(status(), 'No máximo 50 destinos por agendamento.');
  while (chips().length) key('Backspace');
});

test('arquivo: foto, vídeo, documento e sem arquivo na prévia', async () => {
  await type('#f-text', '');
  setFile(new File(['x'], 'a.png', { type: 'image/png' }));
  assert.equal($('[data-bind="pv-media"] img').getAttribute('src'), 'blob:teste');
  assert.equal(text('pv-text'), '');
  setFile(new File(['x'], 'v.mp4', { type: 'video/mp4' }));
  assert.ok($('[data-bind="pv-media"] video'));
  setFile(new File(['x'], 'nota <1>.pdf', { type: 'application/pdf' }));
  assert.match(text('pv-media'), /nota <1>\.pdf/);
  setFile(null);
  assert.equal(bound('pv-media').hidden, true);
});

test('repetição mostra "a cada" só no personalizado e "até" em qualquer repetição', () => {
  $('#f-repeat').value = 'custom'; fire('#f-repeat', 'change');
  assert.equal($('[data-repeat-custom]').hidden, false);
  assert.equal($('[data-repeat-until]').hidden, false);
  $('#f-repeat').value = 'weekly'; fire('#f-repeat', 'change');
  assert.equal($('[data-repeat-custom]').hidden, true);
  assert.equal($('[data-repeat-until]').hidden, false);
});

test('erros por campo (422): marca, foca o primeiro e conta', async () => {
  routes['POST /api/schedules'] = json({ errors: { to: 'Escolha um destino.', time: 'Hora no passado.' } }, 422);
  await submit('#form-novo');
  assert.equal($('#f-to').getAttribute('aria-invalid'), 'true');
  assert.equal($('#f-to-err').textContent, 'Escolha um destino.');
  assert.equal($('#f-time-err').hidden, false);
  assert.equal(document.activeElement, $('#f-to'));
  assert.equal(status(), 'Corrija 2 campos para agendar.');
  routes['POST /api/schedules'] = json({ errors: { text: 'Escreva algo.' } }, 422);
  await submit('#form-novo');
  assert.equal($('#f-to').hasAttribute('aria-invalid'), false, 'erros antigos limpos');
  assert.equal(status(), 'Corrija 1 campo para agendar.');
});

test('erro geral demorado mostra "Enviando" e depois a mensagem', async () => {
  let release;
  routes['POST /api/schedules'] = () => new Promise((r) => { release = () => r(json({ error: 'O n8n não gravou.' }, 502)); });
  fire('#form-novo', 'submit');
  await flush();
  assert.equal($('#form-novo [type="submit"]').disabled, true);
  await tick(300);
  assert.equal(status(), 'Enviando');
  release();
  await flush();
  assert.equal(status(), 'O n8n não gravou.');
  assert.equal($('#form-novo [type="submit"]').disabled, false);
});

test('envio para vários com repetição: monta o formulário, limpa tudo e volta para Pendentes', async () => {
  $('#f-to').value = '11 98888-7777'; key('Enter');
  $('#f-to').value = 'Família'; // fica no campo: entra no envio
  $('#f-repeat').value = 'weekly'; fire('#f-repeat', 'change');
  $('#f-repeat-until').value = '2026-12-31';
  setFile(new File(['x'], 'a.png', { type: 'image/png' }));
  await type('#f-text', 'Reunião');
  await click('#fila [data-status="failed"]');
  routes['POST /api/schedules'] = { total: 2, envio_em: '30/11 às 09:00', repete: { a_cada: 1, unidade: 'week', ate: '2026-12-31' } };
  reset();
  await submit('#form-novo');
  const fd = sentForm();
  assert.deepEqual(fd.getAll('to'), ['11 98888-7777', 'Família']);
  assert.equal(fd.get('repeat'), 'weekly');
  assert.equal(fd.has('repeat_every'), false);
  assert.equal(fd.has('repeat_unit'), false);
  assert.equal(fd.has('file'), true);
  assert.equal(status(), 'Mensagem agendada para 2 destinos a partir de 30/11 às 09:00. Cada um recebe individualmente e já aparece na fila. Repete toda semana até o dia escolhido.');
  assert.equal(chips().length, 0);
  assert.equal($('#f-text').value, '');
  assert.equal($('#f-repeat').value, 'none');
  assert.equal($('#fila [data-status="pending"]').getAttribute('aria-pressed'), 'true');
  assert.equal(called('GET /api/schedules')[0].url.searchParams.get('status'), 'pending');
  assert.equal(called('GET /api/overview').length, 1);
});

test('envio simples personalizado: manda "a cada" e sem arquivo', async () => {
  setFile(null);
  $('#f-to').value = '11 98888-7777'; key('Enter');
  $('#f-repeat').value = 'custom'; fire('#f-repeat', 'change');
  routes['POST /api/schedules'] = { total: 1, envio_em: '01/12 às 00:01', repete: { a_cada: 3, unidade: 'day' } };
  await submit('#form-novo');
  const fd = sentForm();
  assert.equal(fd.get('repeat_every'), '3');
  assert.equal(fd.get('repeat_unit'), 'day');
  assert.equal(fd.has('file'), false);
  assert.equal(status(), 'Mensagem agendada para 01/12 às 00:01. Ela já aparece na fila. Repete a cada 3 dias.');
  routes['POST /api/schedules'] = { total: 1, envio_em: 'x' };
  await submit('#form-novo');
  assert.equal(status(), 'Mensagem agendada para x. Ela já aparece na fila.');
});

test('hora escolhida que já passou vai para amanhã, com aviso', async () => {
  // agora: 01/12 00:01 em São Paulo
  await tick(9 * 3600e3); // 09:01
  assert.equal($('#f-time').value, '09:01');
  await user('#f-time', 'input', '08:00');
  assert.equal($('#f-date').value, '2026-12-02');
  assert.match($('#f-time-hint').textContent, /Fica para amanhã: 08:00 de hoje já passou/);
  assert.equal($('#f-time-hint').hidden, false);
  await user('#f-time', 'change', '10:00');
  assert.equal($('#f-date').value, '2026-12-01');
  assert.equal($('#f-time-hint').hidden, true);
  await user('#f-time', 'input', '');
  assert.equal($('#f-date').value, '2026-12-01', 'hora incompleta: não mexe');
  await user('#f-time', 'input', '10:00');
  await tick(60000);
  assert.equal($('#f-time').value, '10:00', 'mexeu: para de acompanhar o relógio');
});

test('dia escolhido de propósito não muda mais sozinho', async () => {
  await user('#f-time', 'input', '08:00');
  await user('#f-date', 'change', '2026-12-25');
  assert.equal($('#f-time-hint').hidden, true);
  await user('#f-time', 'input', '07:00');
  assert.equal($('#f-date').value, '2026-12-25');
  fire('#f-time', 'input'); // evento de script (não do usuário): ignorado
  assert.equal($('#f-date').value, '2026-12-25');
});
