// Ambiente de navegador para testar public/app.js no Node: o index.html real num DOM do jsdom, fetch simulado
// por rota e relógio falso (node:test mock.timers). O app.js é importado como módulo do Node, então a cobertura
// V8 mede o código dele. Cada arquivo de teste roda num processo próprio e importa o app.js uma vez só.
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
export const iso = (s) => new Date(s).toISOString();

// Respostas padrão da API do painel; cada teste troca o que precisar em `routes`.
export function defaults() {
  return {
    'GET /api/overview': {
      state: 'open',
      counts: { pending: 2, failed: 1, sent_today: 3, replies_today: 1, received_today: 4, groups: 5 },
      days: [{ day: '2026-11-29', label: '29/11', sent: 2 }, { day: '2026-11-30', label: '30/11', sent: 0 }],
      next: [{ id: 1, phone: '5511999990000', contact_name: 'Ana', send_at: iso('2026-11-30T18:00:00Z') }],
      activity: [
        { id: 1, direction: 'in', phone: '5511999990000', contact_name: 'Ana', source: 'contact', text: 'oi', created_at: iso('2026-11-30T11:00:00Z') },
        { id: 2, direction: 'out', phone: '1203@g.us', group_name: 'Família', source: 'rule', text: null, created_at: iso('2026-11-29T11:00:00Z') },
        { id: 3, direction: 'out', phone: '1204@g.us', source: 'outro', text: 'x', created_at: iso('2026-11-20T11:00:00Z') },
      ],
    },
    'GET /api/flows': [],
    'GET /api/schedules': { total: 0, counts: { pending: 0, sent: 0, failed: 0, canceled: 0 }, items: [] },
    'GET /api/replies': [],
    'GET /api/changelog': [],
    'GET /api/whatsapp/state': { state: 'open', instance: 'pessoal' },
  };
}

export const routes = {};
export const calls = [];
export const errors = [];   // console.error do app (report)
export const scrolled = []; // elementos que receberam scrollIntoView
export const clip = { text: null, fail: false, secure: true, exec: true };
let trusted = false;

const define = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

export async function loadApp({ now = '2026-11-30T12:00:00Z', routes: extra = {} } = {}) {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost:3000/', pretendToBeVisual: true });
  const { window } = dom;
  for (const k of ['document', 'HTMLElement', 'HTMLImageElement', 'Element', 'Event', 'FormData', 'File', 'Node']) define(k, window[k]);
  define('window', window);
  define('navigator', window.navigator);

  // o que o jsdom não tem
  window.Element.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this.id || this.className); };
  window.document.execCommand = (cmd) => { if (!clip.exec) throw new Error('sem execCommand'); clip.text = `exec:${cmd}`; return true; };
  Object.defineProperty(window, 'isSecureContext', { get: () => clip.secure, configurable: true });
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (t) => { if (clip.fail) throw new Error('negado'); clip.text = t; } },
  });
  URL.createObjectURL = () => 'blob:teste';
  URL.revokeObjectURL = () => {};
  // guarda só os erros do app; no Node 22 o mock.timers ainda é experimental e avisa pelo console.error
  console.error = (...a) => {
    const msg = a.map(String).join(' ');
    if (!/ExperimentalWarning/.test(msg)) errors.push(msg);
  };

  // eventos "do usuário": o jsdom não deixa marcar isTrusted, então os ouvintes recebem um Proxy quando
  // o teste usa user()
  const add = window.EventTarget.prototype.addEventListener;
  window.EventTarget.prototype.addEventListener = function addEventListener(type, fn, opts) {
    const wrapped = typeof fn !== 'function' ? fn : function listener(e) {
      if (!trusted) return fn.call(this, e);
      return fn.call(this, new Proxy(e, { get: (t, k) => (k === 'isTrusted' ? true : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) }));
    };
    return add.call(this, type, wrapped, opts);
  };

  Object.assign(routes, defaults(), extra);
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url, 'http://localhost:3000');
    const key = `${opts.method ?? 'GET'} ${u.pathname}`;
    calls.push({ key, url: u, opts });
    const h = routes[key];
    if (h === undefined) return json({ error: `sem rota ${key}` }, 404);
    const v = typeof h === 'function' ? await h({ url: u, opts }) : h;
    return v instanceof Response ? v : json(v);
  };

  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.parse(now) });
  await import('../public/app.js');
  await flush();
  return window;
}

// espera promessas e respostas do fetch simulado (setImmediate não é afetado pelo relógio falso)
export async function flush(n = 12) { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }
export async function tick(ms) { mock.timers.tick(ms); await flush(); }

export const $ = (s) => document.querySelector(s);
export const $$ = (s) => [...document.querySelectorAll(s)];
export const bound = (name) => $(`[data-bind="${name}"]`);
export const text = (name) => bound(name).textContent.trim();
export async function click(sel) { (typeof sel === 'string' ? $(sel) : sel).click(); await flush(); }
export function fire(sel, type, init = {}) {
  const el = typeof sel === 'string' ? $(sel) : sel;
  const Ev = type.startsWith('key') ? window.KeyboardEvent : type === 'mousedown' ? window.MouseEvent : window.Event;
  const e = new Ev(type, { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
}
export async function type(sel, value, ev = 'input') { $(sel).value = value; fire(sel, ev); await flush(); }
// dispara como se fosse o usuário (isTrusted = true)
export async function user(sel, type, value) {
  if (value !== undefined) $(sel).value = value;
  trusted = true;
  try { fire(sel, type); } finally { trusted = false; }
  await flush();
}
export async function submit(sel) { fire(sel, 'submit'); await flush(); }
export const reset = () => { calls.length = 0; errors.length = 0; scrolled.length = 0; };
export const called = (key) => calls.filter((c) => c.key === key);
