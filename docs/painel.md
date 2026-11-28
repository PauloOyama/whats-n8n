# Painel web

**http://localhost:3000**. É uma página só, feita para notebook e desktop (a partir de 1200 px de largura), que
mostra a fila de mensagens, permite agendar e mostra os quatro fluxos do n8n de um jeito mais simples que o editor.

Ela se atualiza sozinha a cada 20 segundos e quando você volta para a aba.

## O que tem em cada parte

| Parte | O que mostra / faz |
|---|---|
| **Topo** | Estado da conexão com o WhatsApp, quantas mensagens estão na fila, o próximo envio e as falhas. O diagrama mostra como as peças se ligam (n8n no centro). |
| **Fila** (`#fila`) | Mensagens por situação: pendentes, enviadas, falhas e canceladas. Tem busca por texto, número ou nome do grupo, miniatura de fotos e link para abrir o arquivo. **Cancelar envio** só aparece nas pendentes e **Enviar de novo** nas que falharam ou foram canceladas. |
| **Agendar** (`#novo`) | Formulário com sugestões de **contatos** (nomes vindos do WhatsApp) e **grupos** enquanto você digita. No **Para** dá para juntar vários destinos (cada um vira uma etiqueta; Enter adiciona um telefone ou nome digitado, Backspace remove o último) e cada um recebe a mensagem individualmente. **Dia** e **Hora** começam no horário de agora e acompanham o relógio até você mexer neles. Se você escolher uma hora que já passou hoje sem mexer no dia, o dia vai sozinho para amanhã (com um aviso); um horário no passado é recusado, para nada sair na hora sem querer. **Repetir** oferece todo dia, toda semana, todo mês ou "a cada N dias/semanas/meses", com um **Até o dia** opcional. Também tem mensagem e arquivo (foto, vídeo ou documento de até 50 MB), e uma prévia de como a mensagem vai aparecer no WhatsApp. |
| **Respostas** (`#respostas`) | Cadastro das respostas automáticas (tabela `auto_replies`): palavra, como comparar (é exatamente / contém / começa com), resposta (com `{nome}`) e prioridade. Na lista dá para **Editar**, **Ligar/Desligar** e **Apagar**. As mudanças valem na próxima mensagem que chegar. |
| **Fluxos** (`#fluxos`) | Um cartão por workflow com um diagrama animado (passe o mouse para tocar) e os passos em português. Mostra se o workflow está ativo, o número de execuções nas últimas 24 h, os erros (o link abre as execuções com erro no n8n) e o botão **Abrir no n8n**. |
| **Envios** (`#envios`) | Números do dia, gráfico de mensagens enviadas nos últimos 14 dias e as últimas mensagens que entraram ou saíram. |
| **Changelog** (`#changelog`) | O que mudou no projeto, lido do `CHANGELOG.md` da raiz (montado no container, então aparece sem rebuild). |

## Como funciona

```
navegador ──▶ dashboard (Node 22 + Express, porta 3000)
                ├─ lê   banco app        (fila, histórico, grupos)
                ├─ lê   banco n8n        (workflows ativos, execuções com erro)   — só leitura
                ├─ lê   banco evolution  (nomes dos contatos)                     — só leitura
                ├─ GET  Evolution API    (estado da conexão e fotos de perfil; a chave fica no servidor)
                └─ POST n8n /webhook/agendar-api  (novos agendamentos)
```

O painel **não grava agendamentos direto no banco**. Ele valida os campos (para mostrar o erro embaixo de cada
um) e repassa para o workflow **01 - Agendar mensagem**. Assim formulário, API e painel seguem a mesma regra.
Cancelar e reenviar são `UPDATE`s simples na tabela `scheduled_messages`, e só nas transições permitidas.
As respostas automáticas são gravadas direto na tabela `auto_replies` (o workflow 03 lê a tabela a cada mensagem).

A leitura do banco do n8n (`workflow_entity`, `execution_entity`) depende do schema da versão fixada
(`n8nio/n8n:2.49.7`). Se atualizar o n8n e os cartões de fluxo pararem de mostrar dados, é aí que se ajusta
(`dashboard/server.js`, rota `/api/flows`).

## Arquivos

```
dashboard/
  Dockerfile, package.json   # imagem node:22-alpine
  server.js                  # API + arquivos estáticos
  flows.js                   # textos dos cartões de fluxo
  public/
    index.html               # a página
    app.js, app.css          # comportamento e estilos da página
    assets/                  # kit visual (design-taste-frontend): system.css/js, diagramas, ícones, movimento
```

`public/` é montado no container como volume, então mudanças em `index.html`, `app.js` e `app.css` aparecem
ao recarregar a página. Mudanças em `server.js` ou `flows.js` pedem `docker compose up -d --build dashboard`.

## API

| Rota | Descrição |
|---|---|
| `GET /api/health` | Verificação de saúde (usada pelo Docker). |
| `GET /api/avatar/:id` | Foto de perfil de um telefone (`5517...`) ou grupo (`...@g.us`), buscada na Evolution (`/chat/fetchProfilePictureUrl`) e guardada em memória por 6 h. Responde 404 quando não há foto (ou a pessoa esconde a foto na privacidade); aí o painel mostra a inicial. Aparece no preview, nas etiquetas do **Para** e na coluna **Para** da fila. |
| `GET /api/changelog` | Entradas do `CHANGELOG.md` como JSON (`date`, `title`, `items`). |
| `GET /api/overview` | Conexão, contagens do dia, gráfico de 14 dias, próximos envios, últimas mensagens. |
| `GET /api/flows` | Os 4 workflows com estado, métricas de 24 h, erros e links para o n8n. |
| `GET /api/schedules?status=pending\|sent\|failed\|canceled&q=&page=` | Fila paginada (50 por página; a lista rola dentro do cartão). |
| `GET /api/schedules/:id/media` | O arquivo do agendamento (ou redireciona para a `media_url`). |
| `POST /api/schedules` | `multipart/form-data`: `to` (repita o campo para vários destinos, até 50), `text`, `date` (AAAA-MM-DD), `time` (HH:MM), `file`, `repeat` (`none`, `daily`, `weekly`, `monthly`, `custom`), `repeat_every` + `repeat_unit` (`day`, `week`, `month`, com `custom`), `repeat_until` (AAAA-MM-DD). Retorna 422 com `{errors: {campo: motivo}}` quando algo falta. |
| `POST /api/schedules/:id/cancel` | Pendente → cancelada. |
| `POST /api/schedules/:id/retry` | Falha ou cancelada → pendente (zera as tentativas). |
| `GET /api/destinations?q=` | Sugestões de contatos e grupos para o campo **Para**. |
| `GET /api/replies` | Respostas automáticas, por prioridade. |
| `POST /api/replies` / `PUT /api/replies/:id` | JSON `{keyword, match_type, reply, priority}`: cria / edita. 422 com `{errors}` quando algo falta. |
| `POST /api/replies/:id/toggle` | Liga ou desliga a regra. |
| `DELETE /api/replies/:id` | Apaga a regra. |

## Segurança

- A porta é publicada só em `127.0.0.1:3000`. O painel **não tem login**, como o resto da stack, porque é feito
  para rodar no seu computador. Não exponha essa porta na internet sem colocar autenticação na frente (veja
  [seguranca.md](seguranca.md)).
- A chave da Evolution e as senhas do banco ficam só no container do painel (variáveis de ambiente) e nunca vão
  para o navegador.
- A seção **Envios** mostra trechos das mensagens recebidas (tabela `message_log`). Tenha isso em mente ao
  compartilhar a tela.

## Problemas comuns

- **"Não consegui falar com o painel"** no topo: `docker compose ps` e `docker compose logs dashboard`.
- **Estado "Sem resposta"**: a Evolution API está fora do ar (`docker compose logs evolution-api`).
- **Cartões de fluxo com "não importado"**: rode `.\scripts\import-workflows.ps1`.
- **"O n8n não gravou o agendamento"**: o workflow 01 está desativado ou deu erro; veja as execuções dele no n8n.
- **A porta 3000 está ocupada**: troque `DASHBOARD_PORT` no `.env` e rode `docker compose up -d`.

## Visual

A interface foi feita com o skill `design-taste-frontend`:

- **Paleta:** *blue-black-cornflower*, fundo quase preto com destaque azul-céu.
- **Fontes:** Schibsted Grotesk e JetBrains Mono.
- **Kit:** botões, cartões, diagramas animados com ícones reais e movimento.

Por ser um painel interno só para desktop, a verificação final do skill foi encerrada sem as regras de site
público (versão para celular, uma seção por tela, chamada no rodapé).

## Testes

```
cd dashboard
npm install
npm test        # node:test + cobertura; falha se linhas, ramos ou funções ficarem abaixo de 90%
```

O banco e as chamadas para a Evolution e o n8n são simulados, então os testes rodam sem Docker.
Todo commit precisa de uma entrada no `CHANGELOG.md` e dos testes passando. O hook `.githooks/pre-commit`
confere isso; ative uma vez por clone com `git config core.hooksPath .githooks`.
