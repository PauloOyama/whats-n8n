import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseChangelog } from '../changelog.js';

test('separa entradas, itens e linhas de continuação', () => {
  const md = [
    '# Changelog', '', 'Texto de introdução.', '- item solto antes da primeira entrada',
    '## 2026-11-28 — Fotos de perfil', '- Primeiro item', '  continua aqui', '* Segundo item', '',
    '## 2026-11-26 - Hífen simples', '  continuação sem item é ignorada', 'parágrafo é ignorado', '- Único',
    '## sem data', '- vai para a entrada anterior',
  ].join('\r\n');
  assert.deepEqual(parseChangelog(md), [
    { date: '2026-11-28', title: 'Fotos de perfil', items: ['Primeiro item continua aqui', 'Segundo item'] },
    { date: '2026-11-26', title: 'Hífen simples', items: ['Único', 'vai para a entrada anterior'] },
  ]);
});

test('entrada vazia ou nula', () => {
  assert.deepEqual(parseChangelog(''), []);
  assert.deepEqual(parseChangelog(null), []);
  assert.deepEqual(parseChangelog('## 2026-01-01 – Travessão curto'), [{ date: '2026-01-01', title: 'Travessão curto', items: [] }]);
});

test('o CHANGELOG.md do projeto segue o formato e tem itens em todas as entradas', async () => {
  const entries = parseChangelog(await readFile(new URL('../../CHANGELOG.md', import.meta.url), 'utf8'));
  assert.ok(entries.length >= 6);
  for (const e of entries) assert.ok(e.items.length > 0, `entrada sem itens: ${e.title}`);
  const dates = entries.map((e) => e.date);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'mais novo primeiro');
});
