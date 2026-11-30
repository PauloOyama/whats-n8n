// Painel whats-n8n: carrega a API (/api/*), preenche a página e cuida da fila e do formulário.
const TZ = 'America/Sao_Paulo';
const PAGE_SIZE = 50;
const REFRESH_MS = 20000;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const bind = (name, root = document) => $(`[data-bind="${name}"]`, root);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || `Erro ${r.status}`); e.status = r.status; e.body = j; throw e; }
  return j;
}

// ---------------------------------------------------------------- formatação
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const hm = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(d);
const dm = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' }).format(d);
function when(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  const k = dayKey(d), today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getTime() + 864e5)), yesterday = dayKey(new Date(now.getTime() - 864e5));
  const day = k === today ? 'hoje' : k === tomorrow ? 'amanhã' : k === yesterday ? 'ontem' : dm(d);
  return `${day}, ${hm(d)}`;
}
function phone(p) {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(p ?? '');
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : (p ?? '');
}
function who(r) {
  if (r.group_name) return { name: r.group_name, meta: 'grupo' };
  if (String(r.phone).endsWith('@g.us')) return { name: 'Grupo', meta: r.phone };
  return { name: r.contact_name || phone(r.phone), meta: r.contact_name ? phone(r.phone) : 'contato' };
}
const UNIT = { day: ['dia', 'dias'], week: ['semana', 'semanas'], month: ['mês', 'meses'] };
function repeatLabel(every, unit) {
  const n = Number(every);
  if (n === 1) return { day: 'todo dia', week: 'toda semana', month: 'todo mês' }[unit] ?? '';
  return `a cada ${n} ${UNIT[unit]?.[1] ?? unit}`;
}
const MEDIA_LABEL = { image: 'Foto', video: 'Vídeo', document: 'Documento' };

// Foto de perfil (via /api/avatar, que busca na Evolution); sem foto, fica a inicial.
const noAvatar = new Set();
const initial = (name) => (String(name ?? '').match(/[\p{L}\d]/u)?.[0] ?? '?').toUpperCase();
function avatarId(v) {
  const s = String(v ?? '').trim();
  if (/^[\d-]+@g\.us$/i.test(s)) return s.toLowerCase();
  if (!/^[\d\s()+\-.]+$/.test(s)) return null;
  let d = s.replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return /^\d{12,15}$/.test(d) ? d : null;
}
function avatarImg(id) {
  return id && !noAvatar.has(id) ? `<img class="avatar__img" src="/api/avatar/${encodeURIComponent(id)}" alt="" loading="lazy" data-avatar="${esc(id)}">` : '';
}
function avatar(id, name, cls = '') {
  return `<span class="avatar ${cls}" aria-hidden="true"><span>${esc(initial(name))}</span>${avatarImg(id)}</span>`;
}
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.dataset.avatar) { noAvatar.add(img.dataset.avatar); img.remove(); }
}, true);

// ---------------------------------------------------------------- visão geral
const STATE = {
  open: ['Conectado', 'WhatsApp conectado e enviando'],
  connecting: ['Aguardando', 'WhatsApp esperando o QR Code ou o código'],
  close: ['Desconectado', 'WhatsApp desconectado: conecte pelo painel'],
  unknown: ['Sem instância', 'O WhatsApp ainda não foi conectado'],
  offline: ['Sem resposta', 'A Evolution API não respondeu'],
};
let lastFigures = {};

async function loadOverview() {
  const o = await api('/api/overview');
  const c = o.counts;
  bind('updated').textContent = `Atualizado às ${hm(new Date())}`;
  bind('pending').textContent = c.pending;
  bind('failed').textContent = c.failed;
  bind('next').textContent = o.next[0] ? when(o.next[0].send_at) : 'nenhum';

  const float = $('[data-bind-state]');
  const [label, title] = STATE[o.state] ?? ['Desconhecido', `Estado da conexão: ${o.state}`];
  float.dataset.state = o.state;
  bind('state-label').textContent = label;
  bind('state-title').textContent = title;
  bind('state-link').hidden = !['connecting', 'close', 'unknown'].includes(o.state);
  waSetState(o.state);

  for (const k of ['sent_today', 'replies_today', 'received_today', 'groups']) {
    if (lastFigures[k] === c[k]) continue;
    const el = bind(k);
    if (el.querySelector('.mo-cr__col')) { el.classList.remove('mo-cr'); el.removeAttribute('aria-label'); }
    el.textContent = c[k];
    lastFigures[k] = c[k];
  }

  const max = Math.max(1, ...o.days.map((d) => d.sent));
  bind('chart').innerHTML = o.days.map((d) => `
    <div class="chart__col"><span class="chart__n">${d.sent}</span>
      <span class="chart__bar" style="height:${Math.round((d.sent / max) * 100)}%"></span>
      <span class="chart__d">${esc(d.label)}</span></div>`).join('');

  bind('feed').innerHTML = o.activity.length ? o.activity.slice(0, 6).map((a) => {
    const w = who(a);
    const src = { contact: 'recebida', rule: 'regra', ai: 'Claude', scheduled: 'agendada' }[a.source] ?? a.source;
    return `<li><span class="feed__dir" aria-hidden="true">${a.direction === 'in' ? '↓' : '↑'}</span>
      <span class="feed__who">${esc(w.name)}</span>
      <span class="feed__what">${esc(src)} · ${esc(when(a.created_at))} · ${esc(a.text || '')}</span></li>`;
  }).join('') : '<li class="t-small muted">Nenhuma mensagem registrada ainda.</li>';
}

// ---------------------------------------------------------------- fluxos
async function loadFlows() {
  const flows = await api('/api/flows');
  for (const f of flows) {
    const card = $(`[data-flow="${f.id}"]`);
    if (!card) continue;
    const badge = bind('flow-state', card);
    badge.textContent = !f.found ? 'não importado' : f.active ? 'ativo' : 'desativado';
    badge.dataset.on = String(f.found && f.active);
    bind('flow-trigger', card).textContent = `Quando roda: ${f.trigger}`;
    bind('flow-steps', card).innerHTML = f.steps.map((s) => `<li>${esc(s)}</li>`).join('');
    const errors = f.errors_24h ? ` · <a class="flow__errors" href="${esc(f.executions_url)}" target="_blank" rel="noopener">${f.errors_24h} com erro em 24 h</a>` : '';
    const at = f.metric.at ? `, ${when(f.metric.at)}` : '';
    bind('flow-metric', card).innerHTML = `<strong>${f.metric.value}</strong> ${esc(f.metric.label)}${esc(at)}${errors}`;
    const link = bind('flow-link', card);
    link.href = f.n8n_url; link.target = '_blank'; link.rel = 'noopener';
  }
}

// ---------------------------------------------------------------- fila
const queue = { status: 'pending', q: '', page: 0, total: 0 };

function queueRow(r) {
  const w = who(r);
  const sentInfo = r.status === 'sent' && r.sent_at ? `<small>saiu ${esc(when(r.sent_at))}</small>` : '';
  const repeatInfo = r.repeat_every ? `<span class="queue__repeat" title="Cancelar esta ocorrência para a repetição">↻ ${esc(repeatLabel(r.repeat_every, r.repeat_unit))}${r.repeat_until ? ` até ${esc(r.repeat_until)}` : ''}</span>` : '';
  let thumb = '<span class="muted">—</span>';
  if (r.has_media) {
    const url = `/api/schedules/${r.id}/media`;
    thumb = r.media_type === 'image'
      ? `<a class="thumb" href="${url}" target="_blank" rel="noopener" aria-label="Abrir a foto ${esc(r.media_filename || '')}"><img src="${url}" alt="" loading="lazy"></a>`
      : `<a class="thumb" href="${url}" target="_blank" rel="noopener" aria-label="Abrir o arquivo ${esc(r.media_filename || '')}">${MEDIA_LABEL[r.media_type] ?? 'Arquivo'}</a>`;
  }
  const label = { pending: 'Pendente', sending: 'Enviando', sent: 'Enviada', failed: 'Falhou', canceled: 'Cancelada' }[r.status];
  const tries = r.attempts > 1 || r.status === 'failed' ? ` · ${r.attempts} tentativas` : '';
  let action = '';
  if (r.status === 'pending') action = `<button class="btn btn--secondary btn--sm" type="button" data-act="cancel" data-id="${r.id}">${r.repeat_every ? 'Cancelar e parar repetição' : 'Cancelar envio'}</button>`;
  if (r.status === 'failed' || r.status === 'canceled') action = `<button class="btn btn--secondary btn--sm" type="button" data-act="retry" data-id="${r.id}">Enviar de novo</button>`;
  return `<tr>
    <td class="queue__when" data-label="Envio">${esc(when(r.send_at))}${sentInfo}${repeatInfo}</td>
    <td class="queue__to">${avatar(avatarId(r.phone), w.name, 'avatar--md')}<span><strong>${esc(w.name)}</strong><small>${esc(w.meta)}</small></span></td>
    <td class="queue__msg"><p>${esc(r.text || (r.media_filename ? r.media_filename : ''))}</p>${r.error ? `<small>${esc(r.error.slice(0, 140))}</small>` : ''}</td>
    <td class="queue__file${r.has_media ? '' : ' is-empty'}" data-label="Arquivo">${thumb}</td>
    <td class="queue__state"><span class="status status--${r.status}">${label}${tries}</span></td>
    <td class="queue__actions${action ? '' : ' is-empty'}">${action}</td>
  </tr>`;
}

const EMPTY = { pending: 'Nenhuma mensagem esperando a hora de sair.', sent: 'Nenhuma mensagem enviada ainda.', failed: 'Nenhuma falha. Tudo saiu como agendado.', canceled: 'Nenhuma mensagem cancelada.' };

async function loadQueue() {
  const p = new URLSearchParams({ status: queue.status, q: queue.q, page: queue.page });
  const r = await api(`/api/schedules?${p}`);
  queue.total = r.total;
  for (const [k, v] of Object.entries(r.counts)) { const el = $(`[data-count="${k}"]`); if (el) el.textContent = v; }
  $('.queue__scroll').scrollTop = 0;
  bind('queue').innerHTML = r.items.length ? r.items.map(queueRow).join('')
    : `<tr class="queue__empty"><td colspan="6">${queue.q ? 'Nada encontrado com essa busca.' : EMPTY[queue.status]}</td></tr>`;
  const from = r.total ? queue.page * PAGE_SIZE + 1 : 0, to = Math.min(r.total, (queue.page + 1) * PAGE_SIZE);
  bind('queue-info').textContent = r.total ? `Mostrando ${from} a ${to} de ${r.total}` : '';
  $('[data-page="-1"]').disabled = queue.page === 0;
  $('[data-page="1"]').disabled = to >= r.total;
}

function setupQueue() {
  $$('#fila .tabs .tab').forEach((t) => t.addEventListener('click', () => {
    $$('#fila .tabs .tab').forEach((x) => x.setAttribute('aria-pressed', String(x === t)));
    Object.assign(queue, { status: t.dataset.status, page: 0 });
    loadQueue().catch(report);
  }));
  let timer;
  $('#busca').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { Object.assign(queue, { q: e.target.value.trim(), page: 0 }); loadQueue().catch(report); }, 250);
  });
  $$('[data-page]').forEach((b) => b.addEventListener('click', () => {
    queue.page = Math.max(0, queue.page + Number(b.dataset.page));
    // no celular a lista não rola por dentro (cresce com a página): volta ao topo da fila
    const box = $('.queue__scroll');
    loadQueue().then(() => { if (box.scrollHeight <= box.clientHeight) $('#fila').scrollIntoView({ block: 'start' }); }).catch(report);
  }));
  bind('queue').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    b.disabled = true;
    try {
      await api(`/api/schedules/${b.dataset.id}/${b.dataset.act}`, { method: 'POST' });
      await Promise.all([loadQueue(), loadOverview()]);
    } catch (err) { bind('queue-info').textContent = err.message; b.disabled = false; }
  });
}

// ---------------------------------------------------------------- novo agendamento
const form = $('#form-novo');
const toInput = $('#f-to');
const list = $('#f-to-list');
const MAX_RECIPIENTS = 50;
let recipients = [];     // [{ value, name, kind: 'contact'|'group'|'raw', meta }] — cada um recebe individualmente
let options = [];
let active = -1;

const KIND_LABEL = { contact: 'Contato', group: 'Grupo', raw: 'A conferir' };
function renderChips() {
  const ul = bind('to-chips');
  ul.innerHTML = recipients.map((r, i) => `<li class="chip">${avatar(r.kind === 'group' || r.kind === 'contact' ? r.value : avatarId(r.value), r.name, 'avatar--sm')}<span class="chip__kind">${KIND_LABEL[r.kind]}</span>
      <span class="chip__name" title="${esc(r.name)}">${esc(r.name)}</span>
      <button class="chip__x" type="button" data-rm="${i}" aria-label="Remover ${esc(r.name)}">×</button></li>`).join('');
  ul.hidden = !recipients.length;
}
function addRecipient(r) {
  const status = $('[data-form-status]', form);
  if (recipients.some((x) => x.value === r.value)) { status.textContent = `${r.name} já está na lista.`; return; }
  if (recipients.length >= MAX_RECIPIENTS) { status.textContent = `No máximo ${MAX_RECIPIENTS} destinos por agendamento.`; return; }
  status.textContent = '';
  recipients.push(r); renderChips(); preview();
}
function addTyped() {
  const v = toInput.value.trim();
  if (!v) return false;
  addRecipient({ value: v, name: v, kind: 'raw', meta: /^[\d\s()+\-.]+$/.test(v) ? 'telefone' : 'contato ou grupo' });
  toInput.value = ''; showList([]);
  return true;
}

function showList(items) {
  options = items; active = -1;
  list.innerHTML = items.map((o, i) => `<li role="option" id="opt-${i}" aria-selected="false" data-i="${i}">
      <span><span class="suggest__kind">${o.kind === 'group' ? 'Grupo' : 'Contato'}</span>${esc(o.name)}</span><small>${esc(o.kind === 'group' ? o.meta : phone(o.meta))}</small></li>`).join('');
  list.hidden = !items.length;
  toInput.setAttribute('aria-expanded', String(!list.hidden));
}
function choose(i) {
  const o = options[i]; if (!o) return;
  toInput.value = ''; showList([]);
  addRecipient({ value: o.value, name: o.name, kind: o.kind, meta: o.meta });
  toInput.focus();
}
function setupSuggest() {
  let timer;
  bind('to-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    recipients.splice(Number(b.dataset.rm), 1); renderChips(); preview(); toInput.focus();
  });
  toInput.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' && !toInput.value && recipients.length) { recipients.pop(); renderChips(); preview(); }
    else if (e.key === 'Enter' && (list.hidden || active < 0)) { e.preventDefault(); addTyped(); }
  });
  toInput.addEventListener('input', () => {
    preview();
    clearTimeout(timer);
    const term = toInput.value.trim();
    if (term.length < 2) { showList([]); return; }
    timer = setTimeout(() => api(`/api/destinations?q=${encodeURIComponent(term)}`).then(showList).catch(() => showList([])), 200);
  });
  toInput.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      $$('li', list).forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
      toInput.setAttribute('aria-activedescendant', `opt-${active}`);
    } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') showList([]);
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); choose(Number(li.dataset.i)); } });
  toInput.addEventListener('blur', () => setTimeout(() => showList([]), 120));
}

let mediaUrl = null;
function preview() {
  const first = recipients[0];
  const name = first?.name || toInput.value.trim();
  const extra = recipients.length - 1;
  bind('pv-name').textContent = !name ? 'Escolha para quem enviar' : extra > 0 ? `${name} e mais ${extra}` : name;
  bind('pv-meta').textContent = extra > 0 ? `${recipients.length} destinos · cada um recebe individualmente`
    : first ? (first.kind === 'group' ? first.meta : first.kind === 'contact' ? phone(first.meta) : first.meta)
    : (/^[\d\s()+-]{10,}$/.test(name) ? 'telefone' : 'contato ou grupo');
  const pv = bind('pv-initial');
  const id = first ? (first.kind === 'raw' ? avatarId(first.value) : first.value) : null;
  if (pv.dataset.for !== `${id}|${initial(name)}`) {
    pv.dataset.for = `${id}|${initial(name)}`;
    pv.innerHTML = `<span>${esc(initial(name))}</span>${avatarImg(id)}`;
  }
  const text = $('#f-text').value;
  bind('pv-text').textContent = text || ($('#f-file').files[0] ? '' : 'A mensagem aparece aqui enquanto você escreve.');
  bind('pv-time').textContent = $('#f-time').value || '--:--';
}
function previewFile() {
  const f = $('#f-file').files[0];
  const box = bind('pv-media');
  if (mediaUrl) URL.revokeObjectURL(mediaUrl);
  mediaUrl = null; box.innerHTML = ''; box.hidden = !f;
  if (f) {
    if (f.type.startsWith('image/')) { mediaUrl = URL.createObjectURL(f); box.innerHTML = `<img src="${mediaUrl}" alt="">`; }
    else if (f.type.startsWith('video/')) { mediaUrl = URL.createObjectURL(f); box.innerHTML = `<video src="${mediaUrl}" muted playsinline></video>`; }
    else box.innerHTML = `<div class="bubble__doc">📄 ${esc(f.name)}</div>`;
  }
  preview();
}

// Dia/Hora mostram o horário de agora e acompanham o relógio até você mexer neles.
let whenTouched = false;
let dateTouched = false;   // o usuário escolheu o dia de propósito
function nowParts(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
function defaultWhen() {
  const { date, time } = nowParts();
  if ($('#f-date').value !== date) $('#f-date').value = date;
  if ($('#f-time').value !== time) $('#f-time').value = time;
  bind('pv-time').textContent = time;
}
function followClock() {
  whenTouched = false; dateTouched = false; defaultWhen(); timeHint('');
}
function timeHint(msg) {
  const p = $('#f-time-hint'); p.textContent = msg; p.hidden = !msg;
}
// Hora escolhida sem mexer no dia: se já passou hoje, vai para amanhã (evita enviar na hora sem querer).
function autoDay() {
  if (dateTouched) return;
  const t = $('#f-time').value;
  if (!/^\d{2}:\d{2}$/.test(t)) return;
  const now = nowParts();
  const tomorrow = nowParts(new Date(Date.now() + 864e5)).date;
  const date = t < now.time ? tomorrow : now.date;
  $('#f-date').value = date;
  timeHint(date === tomorrow ? `Fica para amanhã: ${t} de hoje já passou. Se quiser outro dia, mude o campo Dia.` : '');
}
function clearErrors() {
  $$('.field__error', form).forEach((p) => { p.hidden = true; p.textContent = ''; });
  $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
}
const FIELD = { to: '#f-to', text: '#f-text', date: '#f-date', time: '#f-time', file: '#f-file',
  repeat: '#f-repeat', repeat_every: '#f-repeat-every', repeat_until: '#f-repeat-until' };

function syncRepeat() {
  const mode = $('#f-repeat').value;
  $('[data-repeat-custom]', form).hidden = mode !== 'custom';
  $('[data-repeat-until]', form).hidden = mode === 'none';
}

function setupForm() {
  followClock();
  ['#f-text', '#f-time'].forEach((s) => $(s).addEventListener('input', preview));
  ['#f-date', '#f-time'].forEach((s) => ['input', 'change'].forEach((ev) => $(s).addEventListener(ev, (e) => { if (e.isTrusted) whenTouched = true; })));
  ['input', 'change'].forEach((ev) => {
    $('#f-date').addEventListener(ev, (e) => { if (e.isTrusted) { dateTouched = true; timeHint(''); } });
    $('#f-time').addEventListener(ev, (e) => { if (e.isTrusted) autoDay(); });
  });
  setInterval(() => { if (!whenTouched) defaultWhen(); }, 10000);
  $('#f-file').addEventListener('change', previewFile);
  $('#f-repeat').addEventListener('change', syncRepeat);
  syncRepeat();
  preview();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();
    const status = $('[data-form-status]', form);
    const btn = $('button[type="submit"]', form);
    addTyped(); // texto que ficou no campo "Para" também entra
    const fd = new FormData(form);
    fd.delete('to');
    if (fd.get('repeat') !== 'custom') { fd.delete('repeat_every'); fd.delete('repeat_unit'); }
    recipients.forEach((r) => fd.append('to', r.value));
    if (!$('#f-file').files[0]) fd.delete('file');
    btn.disabled = true;
    const slow = setTimeout(() => { status.textContent = 'Enviando'; }, 300);
    try {
      const r = await api('/api/schedules', { method: 'POST', body: fd });
      clearTimeout(slow);
      const rep = r.repete ? ` Repete ${repeatLabel(r.repete.a_cada, r.repete.unidade)}${r.repete.ate ? ' até o dia escolhido' : ''}.` : '';
      status.textContent = (r.total > 1
        ? `Mensagem agendada para ${r.total} destinos a partir de ${r.envio_em}. Cada um recebe individualmente e já aparece na fila.`
        : `Mensagem agendada para ${r.envio_em}. Ela já aparece na fila.`) + rep;
      form.reset(); recipients = []; renderChips(); previewFile(); syncRepeat(); followClock(); preview();
      Object.assign(queue, { status: 'pending', page: 0 });
      $$('#fila .tabs .tab').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.status === 'pending')));
      await Promise.all([loadQueue(), loadOverview()]);
    } catch (err) {
      clearTimeout(slow);
      const errors = err.body?.errors;
      if (errors) {
        const keys = Object.keys(errors);
        for (const k of keys) {
          const input = $(FIELD[k]); const p = $(`#${input.id}-err`);
          input.setAttribute('aria-invalid', 'true'); p.textContent = errors[k]; p.hidden = false;
        }
        $(FIELD[keys[0]]).focus();
        status.textContent = keys.length === 1 ? 'Corrija 1 campo para agendar.' : `Corrija ${keys.length} campos para agendar.`;
      } else {
        status.textContent = err.message;
      }
    } finally { btn.disabled = false; }
  });
}

// ---------------------------------------------------------------- respostas automáticas
const replyForm = $('#form-reply');
const MATCH_LABEL = { exact: 'É exatamente', contains: 'Contém', starts_with: 'Começa com' };
const REPLY_FIELD = { keyword: '#r-keyword', match_type: '#r-match', reply: '#r-reply', priority: '#r-priority' };
let replies = [];
let editingId = null;
let confirmDelete = null; // id com o botão "Apagar" pedindo confirmação

function replyRow(r) {
  const del = confirmDelete === r.id
    ? `<button class="btn btn--secondary btn--sm" type="button" data-ract="delete" data-id="${r.id}">Confirmar exclusão</button>`
    : `<button class="btn btn--secondary btn--sm" type="button" data-ract="ask-delete" data-id="${r.id}">Apagar</button>`;
  return `<tr class="${r.active ? '' : 'reply__off'}">
    <td class="reply__kw">${esc(r.keyword)}</td>
    <td class="reply__match" data-label="Quando">${esc(MATCH_LABEL[r.match_type] ?? r.match_type)}</td>
    <td class="queue__msg"><p>${esc(r.reply)}</p></td>
    <td class="reply__prio" data-label="Prioridade">${r.priority}</td>
    <td class="reply__state"><span class="status ${r.active ? 'status--on' : ''}">${r.active ? 'Ativa' : 'Desligada'}</span></td>
    <td class="queue__actions">
      <button class="btn btn--secondary btn--sm" type="button" data-ract="edit" data-id="${r.id}">Editar</button>
      <button class="btn btn--secondary btn--sm" type="button" data-ract="toggle" data-id="${r.id}">${r.active ? 'Desligar' : 'Ligar'}</button>
      ${del}
    </td>
  </tr>`;
}

function renderReplies() {
  bind('replies').innerHTML = replies.length ? replies.map(replyRow).join('')
    : '<tr class="queue__empty"><td colspan="6">Nenhuma resposta cadastrada. Crie a primeira no formulário acima.</td></tr>';
  const on = replies.filter((r) => r.active).length;
  bind('replies-info').textContent = replies.length ? `${replies.length} regras, ${on} ativas. Valem na próxima mensagem que chegar.` : '';
}

// o id vem do Postgres como texto (BIGSERIAL); converte para número para comparar
const fetchReplies = async () => { replies = (await api('/api/replies')).map((r) => ({ ...r, id: Number(r.id) })); };
async function loadReplies() {
  if (editingId || confirmDelete) return; // não redesenha no meio de uma edição/confirmação
  await fetchReplies();
  renderReplies();
}

function clearReplyErrors() {
  $$('.field__error', replyForm).forEach((p) => { p.hidden = true; p.textContent = ''; });
  $$('[aria-invalid]', replyForm).forEach((el) => el.removeAttribute('aria-invalid'));
}

function stopEditing() {
  editingId = null;
  replyForm.reset(); clearReplyErrors();
  bind('reply-submit').textContent = 'Salvar resposta';
  bind('reply-cancel').hidden = true;
}

function setupReplies() {
  const status = $('[data-reply-status]', replyForm);
  bind('reply-cancel').addEventListener('click', () => { stopEditing(); status.textContent = ''; loadReplies().catch(report); });

  replyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearReplyErrors();
    const body = Object.fromEntries(new FormData(replyForm));
    const btn = bind('reply-submit');
    btn.disabled = true;
    try {
      const url = editingId ? `/api/replies/${editingId}` : '/api/replies';
      await api(url, { method: editingId ? 'PUT' : 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const kw = body.keyword.trim();
      const warn = body.match_type === 'contains' && kw.length <= 3
        ? ` Atenção: com "Contém", "${kw}" também bate dentro de outras palavras. Para cumprimentos prefira "É exatamente".` : '';
      status.textContent = `${editingId ? 'Resposta atualizada' : 'Resposta criada'}: "${kw}".${warn}`;
      stopEditing();
      await loadReplies();
    } catch (err) {
      const errors = err.body?.errors;
      if (errors) {
        const keys = Object.keys(errors);
        for (const k of keys) {
          const input = $(REPLY_FIELD[k]); const p = $(`#${input.id}-err`);
          input.setAttribute('aria-invalid', 'true'); p.textContent = errors[k]; p.hidden = false;
        }
        $(REPLY_FIELD[keys[0]]).focus();
        status.textContent = keys.length === 1 ? 'Corrija 1 campo para salvar.' : `Corrija ${keys.length} campos para salvar.`;
      } else status.textContent = err.message;
    } finally { btn.disabled = false; }
  });

  bind('replies').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ract]');
    if (!b) return;
    const id = Number(b.dataset.id);
    const act = b.dataset.ract;
    if (act === 'edit') {
      const r = replies.find((x) => x.id === id);
      if (!r) return;
      clearReplyErrors(); confirmDelete = null;
      editingId = r.id;
      $('#r-keyword').value = r.keyword; $('#r-match').value = r.match_type;
      $('#r-reply').value = r.reply; $('#r-priority').value = r.priority;
      bind('reply-submit').textContent = 'Salvar alterações';
      bind('reply-cancel').hidden = false;
      status.textContent = `Editando "${r.keyword}".`;
      renderReplies();
      $('#r-keyword').focus();
      return;
    }
    if (act === 'ask-delete') { confirmDelete = id; renderReplies(); $(`[data-ract="delete"][data-id="${id}"]`)?.focus(); return; }
    b.disabled = true;
    try {
      if (act === 'toggle') await api(`/api/replies/${id}/toggle`, { method: 'POST' });
      if (act === 'delete') {
        await api(`/api/replies/${id}`, { method: 'DELETE' });
        if (editingId === id) stopEditing();
      }
      confirmDelete = null;
      if (!editingId) await loadReplies();
      else { await fetchReplies(); renderReplies(); }
    } catch (err) { bind('replies-info').textContent = err.message; b.disabled = false; }
  });
  // clicar fora do "Confirmar exclusão" desiste de apagar
  document.addEventListener('click', (e) => {
    if (confirmDelete && !e.target.closest('[data-ract="delete"], [data-ract="ask-delete"]')) { confirmDelete = null; renderReplies(); }
  });
}

// ---------------------------------------------------------------- conexão do WhatsApp (passo 5)
// Gera o QR Code (renovado a cada 40 s, até WA_RENEWS vezes) ou o código de pareamento e consulta o estado
// a cada 3 s enquanto há algo na tela; quando o celular conecta, para tudo e atualiza o painel.
const WA_QR_TTL = 40, WA_RENEWS = 5, WA_POLL_MS = 3000, WA_CODE_MS = 3 * 60e3;
const WA_STATE = {
  checking: ['Verificando', 'Conferindo a conexão com o WhatsApp'],
  open: ['Conectado', 'O WhatsApp está conectado e enviando. Para trocar de número, desconecte primeiro.'],
  connecting: ['Aguardando o celular', 'Gere o QR Code ou o código e conecte pelo celular.'],
  close: ['Desconectado', 'Gere o QR Code ou o código e conecte pelo celular.'],
  unknown: ['Ainda não conectado', 'A instância é criada sozinha quando você gerar o QR Code ou o código.'],
  offline: ['Evolution API fora do ar', 'A Evolution API não respondeu. Confira: docker compose ps'],
};
const QR_EMPTY = '<p class="t-small muted">O QR Code aparece aqui e se renova sozinho.</p>';
const wa = { state: 'checking', mode: 'qr', active: false, poll: 0, tick: 0, expires: 0, renews: 0, until: 0, askLogout: false, busy: false };
const waSay = (msg) => { const el = bind('wa-live'); el.textContent = ''; setTimeout(() => { el.textContent = msg; }, 50); };
function waError(msg) { const el = bind('wa-error'); el.textContent = msg || ''; el.hidden = !msg; }

function waStop() {
  clearInterval(wa.poll); clearInterval(wa.tick);
  wa.poll = wa.tick = 0; wa.active = false;
  bind('wa-timer').textContent = '';
}
function waQrBox(html, hasQr = false) {
  const el = bind('wa-qr');
  el.innerHTML = html;
  el.classList.toggle('has-qr', hasQr);
  return el;
}
function waClear() {
  waQrBox(QR_EMPTY);
  bind('wa-code-box').hidden = true;
  $('[data-wa="qr"]').textContent = 'Gerar QR Code';
}

function waRender() {
  const [label, text] = WA_STATE[wa.state] ?? [wa.state, `Estado da conexão: ${wa.state}`];
  $('[data-connect]').dataset.state = wa.state;
  bind('wa-label').textContent = label;
  bind('wa-text').textContent = text;
  const open = wa.state === 'open';
  $('[data-wa-closed]').hidden = open || wa.state === 'checking';
  const out = $('[data-wa="logout"]');
  out.hidden = !open;
  out.textContent = wa.askLogout ? 'Confirmar: desconectar' : 'Desconectar';
  out.classList.toggle('is-confirm', wa.askLogout);
  for (const b of $$('[data-wa-mode]')) b.setAttribute('aria-pressed', String(b.dataset.waMode === wa.mode));
  for (const p of $$('[data-wa-panel]')) p.hidden = p.dataset.waPanel !== wa.mode;
  for (const li of $$('[data-wa-step]')) li.hidden = li.dataset.waStep !== wa.mode;
}

function waSetState(state) {
  const was = wa.state;
  if (state === was) return;
  wa.state = state;
  if (state === 'open') {
    if (wa.active) { waStop(); waClear(); waSay('WhatsApp conectado.'); }
    if (was !== 'checking') loadOverview().catch(report);
  } else wa.askLogout = false;
  waRender();
}

async function waCheck() {
  if (wa.mode === 'code' && Date.now() > wa.until) {
    waStop(); bind('wa-code-box').hidden = true; waError('O código expirou. Gere outro.'); return;
  }
  const s = await api('/api/whatsapp/state').catch(() => null);
  if (s) waSetState(s.state);
}
function waPoll() { if (!wa.poll) wa.poll = setInterval(waCheck, WA_POLL_MS); wa.active = true; }

function waTick() {
  const left = Math.max(0, Math.ceil((wa.expires - Date.now()) / 1000));
  bind('wa-timer').textContent = left ? `Vale por mais ${left} s` : '';
  if (left) return;
  clearInterval(wa.tick); wa.tick = 0;
  if (wa.renews < WA_RENEWS) { wa.renews += 1; waQr(true); return; }
  waStop();
  waQrBox('<p class="t-small muted">O QR Code expirou.</p>');
  $('[data-wa="qr"]').textContent = 'Gerar de novo';
  waSay('O QR Code expirou. Use Gerar de novo.');
}

async function waConnect(body) {
  if (wa.busy) return null;
  wa.busy = true; waError('');
  try {
    const r = await api('/api/whatsapp/connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (r.state === 'open') { waStop(); waClear(); waSetState('open'); waSay('O WhatsApp já está conectado.'); return null; }
    waSetState('connecting');
    return r;
  } catch (err) { waStop(); waClear(); waError(err.message); return null; }
  finally { wa.busy = false; }
}

async function waQr(renew = false) {
  const btn = $('[data-wa="qr"]');
  btn.disabled = true;
  if (!renew) { wa.renews = 0; waQrBox('<p class="t-small muted">Gerando o QR Code…</p>'); }
  const r = await waConnect({});
  btn.disabled = false;
  if (!r || wa.mode !== 'qr') return;
  const qr = waQrBox(`<img src="${esc(r.qr)}" width="264" height="264" alt="QR Code para conectar o WhatsApp (instância ${esc(r.instance)}). Escaneie com o celular em Dispositivos conectados.">`, true);
  btn.textContent = 'Gerar outro';
  wa.expires = Date.now() + WA_QR_TTL * 1000;
  clearInterval(wa.tick); wa.tick = setInterval(waTick, 1000); waTick();
  waPoll();
  if (renew) waSay('QR Code renovado.');
  else { qr.focus(); waSay(`QR Code pronto. Vale por ${WA_QR_TTL} segundos e se renova sozinho.`); }
}

// copiar funciona em qualquer navegador: Clipboard API (só em HTTPS ou localhost) ou, sem ela, um campo
// temporário com execCommand('copy')
async function waCopy(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch { /* tenta o outro jeito */ }
  const t = document.createElement('textarea');
  t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
  document.body.appendChild(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  t.remove();
  return ok;
}
const waFormatCode = (c) => (/^[A-Z0-9]{8}$/i.test(c) ? `${c.slice(0, 4)}-${c.slice(4)}` : c);
async function waCode(phone) {
  const btn = $('#form-wa-code [type="submit"]');
  btn.disabled = true;
  const r = await waConnect({ phone });
  btn.disabled = false;
  if (!r || wa.mode !== 'code') return;
  const code = bind('wa-code');
  code.textContent = waFormatCode(r.pairingCode);
  code.dataset.raw = r.pairingCode;
  bind('wa-code-box').hidden = false;
  wa.until = Date.now() + WA_CODE_MS;
  waPoll();
  code.focus();
  waSay(`Código pronto: ${r.pairingCode.split('').join(' ')}`);
}

function setupConnect() {
  waRender();
  $('[data-wa="qr"]').addEventListener('click', () => waQr());
  for (const b of $$('[data-wa-mode]')) {
    b.addEventListener('click', () => {
      if (wa.mode === b.dataset.waMode) return;
      waStop(); waClear(); waError('');
      wa.mode = b.dataset.waMode;
      waRender();
    });
  }
  $('#form-wa-code').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#wa-phone').value.trim();
    if (v.replace(/\D/g, '').length < 10) { waError('Digite o número com DDD, ex.: 11 99999-9999.'); $('#wa-phone').focus(); return; }
    waCode(v);
  });
  $('[data-wa="copy"]').addEventListener('click', async () => {
    const raw = bind('wa-code').dataset.raw ?? '';
    if (await waCopy(raw)) waSay('Código copiado.');
    else waSay(`Não deu para copiar. O código é ${raw.split('').join(' ')}`);
  });
  const out = $('[data-wa="logout"]');
  out.addEventListener('click', async () => {
    if (!wa.askLogout) { wa.askLogout = true; waRender(); return; }
    out.disabled = true;
    try {
      const r = await api('/api/whatsapp/logout', { method: 'POST' });
      wa.askLogout = false;
      waSetState(r.state === 'open' ? 'close' : r.state);
      waSay('WhatsApp desconectado. Gere um QR Code para conectar de novo.');
      loadOverview().catch(report);
    } catch (err) { wa.askLogout = false; waRender(); bind('wa-text').textContent = err.message; }
    finally { out.disabled = false; }
  });
  // clicar fora do "Confirmar: desconectar" desiste
  document.addEventListener('click', (e) => {
    if (wa.askLogout && !e.target.closest('[data-wa="logout"]')) { wa.askLogout = false; waRender(); }
  });
}

// ---------------------------------------------------------------- changelog
// `código` vira <code>; o resto é texto escapado
const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
const longDate = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`));
let changelogLoaded = false;
async function loadChangelog() {
  if (changelogLoaded) return;
  const entries = await api('/api/changelog');
  changelogLoaded = true;
  bind('changelog').innerHTML = entries.length ? entries.map((e) => `<li class="card m-nolift changelog__entry">
      <p class="changelog__date"><time datetime="${esc(e.date)}">${esc(longDate(e.date))}</time></p>
      <h3>${inline(e.title)}</h3>
      <ul>${e.items.map((i) => `<li>${inline(i)}</li>`).join('')}</ul></li>`).join('')
    : '<li class="t-small muted">Nenhuma entrada no changelog ainda.</li>';
}

// ---------------------------------------------------------------- início
function report(err) { console.error(err); bind('updated').textContent = 'Não consegui falar com o painel. Confira: docker compose ps'; }
async function refresh() {
  if (document.hidden) return;
  await Promise.all([loadOverview(), loadFlows(), loadQueue(), loadReplies(), loadChangelog()]).catch(report);
}

setupConnect();
setupQueue();
setupSuggest();
setupForm();
setupReplies();
refresh();
setInterval(refresh, REFRESH_MS);
document.addEventListener('visibilitychange', refresh);
