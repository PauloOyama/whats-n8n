// Lê o CHANGELOG.md da raiz do projeto: entradas "## AAAA-MM-DD — Título" seguidas de itens "- ".
const HEADING = /^##\s+(\d{4}-\d{2}-\d{2})\s+[—–-]\s+(.+?)\s*$/;

export function parseChangelog(md) {
  const entries = [];
  let cur = null;
  for (const raw of String(md ?? '').split(/\r?\n/)) {
    const h = HEADING.exec(raw);
    if (h) { cur = { date: h[1], title: h[2], items: [] }; entries.push(cur); continue; }
    if (!cur) continue;
    const item = /^\s*[-*]\s+(.+)$/.exec(raw);
    if (item) cur.items.push(item[1].trim());
    else if (/^\s{2,}\S/.test(raw) && cur.items.length) cur.items[cur.items.length - 1] += ` ${raw.trim()}`;
  }
  return entries;
}
