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
const MEDIA_LABEL = { image: 'Foto', video: 'Vídeo', document: 'Documento' };

// ---------------------------------------------------------------- visão geral
const STATE = {
  open: ['Conectado', 'WhatsApp conectado e enviando'],
  connecting: ['Aguardando', 'WhatsApp esperando o QR Code ou o código'],
  close: ['Desconectado', 'WhatsApp desconectado: rode o setup-evolution'],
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
  if (r.status === 'pending') action = `<button class="btn btn--secondary btn--sm" type="button" data-act="cancel" data-id="${r.id}">Cancelar envio</button>`;
  if (r.status === 'failed' || r.status === 'canceled') action = `<button class="btn btn--secondary btn--sm" type="button" data-act="retry" data-id="${r.id}">Enviar de novo</button>`;
  return `<tr>
    <td class="queue__when">${esc(when(r.send_at))}${sentInfo}</td>
    <td class="queue__to"><strong>${esc(w.name)}</strong><small>${esc(w.meta)}</small></td>
    <td class="queue__msg"><p>${esc(r.text || (r.media_filename ? r.media_filename : ''))}</p>${r.error ? `<small>${esc(r.error.slice(0, 140))}</small>` : ''}</td>
    <td>${thumb}</td>
    <td><span class="status status--${r.status}">${label}${tries}</span></td>
    <td class="queue__actions">${action}</td>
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
  $$('.tabs .tab').forEach((t) => t.addEventListener('click', () => {
    $$('.tabs .tab').forEach((x) => x.setAttribute('aria-pressed', String(x === t)));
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
    loadQueue().catch(report);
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
let picked = null;       // { value, name, meta } escolhido na lista
let options = [];
let active = -1;

function showList(items) {
  options = items; active = -1;
  list.innerHTML = items.map((o, i) => `<li role="option" id="opt-${i}" aria-selected="false" data-i="${i}">
      <span><span class="suggest__kind">${o.kind === 'group' ? 'Grupo' : 'Contato'}</span>${esc(o.name)}</span><small>${esc(o.kind === 'group' ? o.meta : phone(o.meta))}</small></li>`).join('');
  list.hidden = !items.length;
  toInput.setAttribute('aria-expanded', String(!list.hidden));
}
function choose(i) {
  const o = options[i]; if (!o) return;
  picked = o; toInput.value = o.name; showList([]); preview();
}
function setupSuggest() {
  let timer;
  toInput.addEventListener('input', () => {
    picked = null; preview();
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
  const name = picked?.name || toInput.value.trim();
  bind('pv-name').textContent = name || 'Escolha para quem enviar';
  bind('pv-meta').textContent = picked ? (picked.kind === 'group' ? picked.meta : phone(picked.meta)) : (/^[\d\s()+-]{10,}$/.test(name) ? 'telefone' : 'contato ou grupo');
  bind('pv-initial').textContent = (name.match(/[\p{L}\d]/u)?.[0] ?? '?').toUpperCase();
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

function defaultWhen() {
  const d = new Date(Date.now() + 5 * 60000);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((p) => [p.type, p.value]));
  $('#f-date').value = `${parts.year}-${parts.month}-${parts.day}`;
  $('#f-time').value = `${parts.hour}:${parts.minute}`;
}

function clearErrors() {
  $$('.field__error', form).forEach((p) => { p.hidden = true; p.textContent = ''; });
  $$('[aria-invalid]', form).forEach((el) => el.removeAttribute('aria-invalid'));
}
const FIELD = { to: '#f-to', text: '#f-text', date: '#f-date', time: '#f-time', file: '#f-file' };

function setupForm() {
  defaultWhen();
  ['#f-text', '#f-time'].forEach((s) => $(s).addEventListener('input', preview));
  $('#f-file').addEventListener('change', previewFile);
  preview();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearErrors();
    const status = $('[data-form-status]', form);
    const btn = $('button[type="submit"]', form);
    const fd = new FormData(form);
    fd.set('to', picked && toInput.value.trim() === picked.name ? picked.value : toInput.value.trim());
    if (!$('#f-file').files[0]) fd.delete('file');
    btn.disabled = true;
    const slow = setTimeout(() => { status.textContent = 'Enviando'; }, 300);
    try {
      const r = await api('/api/schedules', { method: 'POST', body: fd });
      clearTimeout(slow);
      status.textContent = `Mensagem agendada para ${r.envio_em}. Ela já aparece na fila.`;
      form.reset(); picked = null; previewFile(); defaultWhen(); preview();
      Object.assign(queue, { status: 'pending', page: 0 });
      $$('.tabs .tab').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.status === 'pending')));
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

// ---------------------------------------------------------------- início
function report(err) { console.error(err); bind('updated').textContent = 'Não consegui falar com o painel. Confira: docker compose ps'; }
async function refresh() {
  if (document.hidden) return;
  await Promise.all([loadOverview(), loadFlows(), loadQueue()]).catch(report);
}

setupQueue();
setupSuggest();
setupForm();
refresh();
setInterval(refresh, REFRESH_MS);
document.addEventListener('visibilitychange', refresh);
