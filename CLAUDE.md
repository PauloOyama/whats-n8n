# whats-n8n

Automação de WhatsApp com n8n + Evolution API em Docker, com um painel web em `dashboard/`. Documentação em `docs/`.

## Regras para todo commit
1. **Changelog**: todo commit adiciona (ou completa) uma entrada no topo do `CHANGELOG.md`, no formato
   `## AAAA-MM-DD — Título` seguido de itens `- `. O painel mostra esse arquivo na seção **Changelog**
   (`dashboard/changelog.js`, rota `GET /api/changelog`).
2. **Testes**: a cobertura dos testes do painel precisa ficar **acima de 90%** (linhas, ramos e funções).
   Rode `cd dashboard && npm test`; o próprio comando falha abaixo do mínimo. Código novo em `dashboard/*.js`
   vem com testes em `dashboard/test/` e entra no `--test-coverage-include` do `package.json`.
3. O hook `.githooks/pre-commit` confere as duas regras. Ative uma vez por clone: `git config core.hooksPath .githooks`.
   Não pule o hook (`--no-verify`).

## Testes
- `node:test` nativo. A única dependência de desenvolvimento é o `jsdom` (testes da interface); não adicione outras.
  `test/server.test.js` simula o Postgres (`pg.Pool.prototype.query`) e as chamadas externas (`globalThis.fetch`);
  nada de rede ou banco de verdade.
- A interface (`public/app.js`) é testada em `test/ui-*.test.js` com `test/dom.js` (index.html real no jsdom, API
  simulada por rota, relógio falso). Mudou a página? Atualize esses testes; o `app.js` entra na cobertura.
- O GitHub Actions (`.github/workflows/test.yml`) roda `npm test` em todo push/PR (Node 22 e 24) e, em PR,
  exige mudança no `CHANGELOG.md`.
- `server.js` exporta `app` e só abre a porta quando é executado direto (`node server.js`).
