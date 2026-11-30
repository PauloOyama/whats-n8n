// Conexão do WhatsApp pela Evolution API: o mesmo que scripts/setup-evolution.* faz (cria a instância,
// aponta o webhook para o n8n e gera o QR Code ou o código de pareamento), para o painel fazer o passo 5.

export class EvolutionError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

// Telefone com DDI (55...). Aceita 10/11 dígitos com DDD e completa com 55, como o resto do painel.
export function normalizePhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return /^\d{12,13}$/.test(d) ? d : null;
}

const OFFLINE = 'A Evolution API não respondeu. Confira: docker compose ps';

export function evolution({ url, key, instance, webhookUrl, timeout = 10000 }) {
  const inst = encodeURIComponent(instance);

  async function call(method, path, body) {
    if (!key) throw new EvolutionError('EVOLUTION_API_KEY não está definida para o painel (confira o .env).', 500);
    let r;
    try {
      r = await fetch(`${url}${path}`, {
        method,
        headers: { apikey: key, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeout),
      });
    } catch { throw new EvolutionError(OFFLINE); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const detail = [j?.response?.message, j?.message, j?.error].flat().find((m) => typeof m === 'string');
      throw new EvolutionError(`A Evolution API recusou o pedido (${r.status}${detail ? `: ${detail}` : ''}).`);
    }
    return j;
  }

  // Estado da conexão: open, connecting, close; "offline" se a Evolution não responde e "unknown" se a
  // resposta não traz o estado (ex.: instância ainda não criada). Nunca lança.
  async function state() {
    try {
      const r = await fetch(`${url}/instance/connectionState/${inst}`, {
        headers: { apikey: key }, signal: AbortSignal.timeout(5000),
      });
      const j = await r.json();
      return j?.instance?.state ?? 'unknown';
    } catch { return 'offline'; }
  }

  async function connect(phone = null) {
    const list = await call('GET', '/instance/fetchInstances');
    const exists = Array.isArray(list) && list.some((i) => (i?.name ?? i?.instance?.instanceName) === instance);
    if (!exists) {
      await call('POST', '/instance/create', {
        instanceName: instance, integration: 'WHATSAPP-BAILEYS', qrcode: true,
        groupsIgnore: true, alwaysOnline: false, readMessages: false,
      });
    }
    await call('POST', `/webhook/set/${inst}`, {
      webhook: { enabled: true, url: webhookUrl, webhookByEvents: false, webhookBase64: false, events: ['MESSAGES_UPSERT'] },
    });

    const current = (await call('GET', `/instance/connectionState/${inst}`))?.instance?.state ?? 'unknown';
    if (current === 'open') return { state: 'open', created: !exists };

    // uma sessão pendente iniciada por QR Code não gera código de pareamento: reinicia antes
    if (phone && current === 'connecting') await call('DELETE', `/instance/logout/${inst}`).catch(() => {});

    const c = await call('GET', `/instance/connect/${inst}${phone ? `?number=${phone}` : ''}`);
    if (phone) {
      if (!c?.pairingCode) throw new EvolutionError('A Evolution API não devolveu o código de pareamento. Tente de novo em alguns segundos.');
      return { state: 'connecting', created: !exists, pairingCode: c.pairingCode };
    }
    if (!c?.base64) throw new EvolutionError('A Evolution API ainda não gerou o QR Code. Tente de novo em alguns segundos.');
    const qr = String(c.base64).startsWith('data:') ? c.base64 : `data:image/png;base64,${c.base64}`;
    return { state: 'connecting', created: !exists, qr };
  }

  async function logout() {
    await call('DELETE', `/instance/logout/${inst}`);
    return { state: await state() };
  }

  return { state, connect, logout };
}
