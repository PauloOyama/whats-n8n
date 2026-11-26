# Arquitetura

```
                 ┌────────────── rede Docker "whats-n8n_default" ───────────────┐
                 │                                                               │
 Celular  ◀────▶ │  evolution-api :8080 ──POST /webhook/whatsapp-in──▶ n8n :5678 │
 (WhatsApp)      │       │   ▲                                         │   │     │
                 │       │   └──── POST /message/sendText/{instância} ─┘   │     │
                 │       ▼                                                 ▼     │
                 │    redis :6379                         postgres :5432         │
                 │                                (bancos: n8n, evolution, app)  │
                 └───────────────────────────────────────────────────────────────┘
       Portas publicadas só em 127.0.0.1: 3000 (painel), 5678 (n8n), 8080 (Evolution), 5433 (Postgres)
```

## Serviços

| Serviço | Imagem | Papel |
|---|---|---|
| `postgres` | `postgres:17-alpine` | Banco único com 3 bancos lógicos: `n8n` (workflows, credenciais, execuções), `evolution` (sessão, contatos, mensagens da Evolution) e `app` (tabelas deste projeto). |
| `redis` | `redis:7-alpine` | Cache da Evolution API. |
| `evolution-api` | `evoapicloud/evolution-api:v2.3.8` | Conecta ao WhatsApp como um "WhatsApp Web" (biblioteca Baileys). Envia mensagens via REST e notifica o n8n via webhook. |
| `n8n` | `n8nio/n8n:2.49.7` | Orquestra os fluxos: agendamento, envio e respostas automáticas. |
| `dashboard` | build de `dashboard/` (`node:22-alpine`) | Painel web na porta 3000: fila, agendamento e status dos fluxos ([painel.md](painel.md)). |

Volumes nomeados guardam os dados entre reinicializações: `postgres_data`, `redis_data`,
`evolution_instances` (sessão do WhatsApp) e `n8n_data`.

## Como o n8n fala com a Evolution

Os workflows não usam credenciais do n8n para a Evolution: eles leem variáveis de ambiente
do container (definidas no `docker-compose.yml` a partir do `.env`):

| Variável no n8n | Valor |
|---|---|
| `EVOLUTION_URL` | `http://evolution-api:8080` |
| `EVOLUTION_API_KEY` | igual ao `.env` |
| `EVOLUTION_INSTANCE` | igual ao `.env` |
| `ANTHROPIC_API_KEY`, `AI_MODEL`, `AI_SYSTEM_PROMPT` | configuração da IA |
| `REPLY_COOLDOWN_SECONDS`, `REPLY_ALLOWED_NUMBERS` | comportamento das respostas |

Para isso o compose define `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`. Se mudar alguma dessas
variáveis no `.env`, rode `docker compose up -d` para recriar o container.

A única credencial do n8n é **Postgres (app)** (id `whatsPgApp000001`), criada pelo
`scripts/import-workflows`.

## Workflows

| Workflow | Gatilho | O que faz |
|---|---|---|
| **01 - Agendar mensagem** | Formulário `/form/agendar` e webhook `POST /webhook/agendar-api` | Valida destino (telefone, ID ou nome de grupo), data e arquivo; resolve nome de grupo em `whatsapp_groups`; insere em `scheduled_messages`. |
| **02 - Enviar mensagens agendadas** | A cada 1 minuto | Reserva até 20 mensagens vencidas, envia pela Evolution (`sendText` ou `sendMedia`, 3 s entre cada) e marca como `sent`; em erro volta para `pending` (até 3 tentativas, depois `failed`). |
| **03 - Responder mensagens** | Webhook `POST /webhook/whatsapp-in` (chamado pela Evolution) | Filtra, registra a mensagem, aplica regra de palavra-chave ou IA, registra e envia a resposta. |
| **04 - Sincronizar grupos** | A cada 6 horas e `GET /webhook/sincronizar-grupos` | Copia nome e ID de todos os grupos da Evolution para `whatsapp_groups`. |

Os workflows 01 e 02 não salvam execuções bem-sucedidas (configuração do workflow), para não
duplicar arquivos de mídia no banco do n8n; execuções com erro são salvas normalmente.

Fluxo do 03 em detalhe:

```
Evolution webhook → Extrair mensagem → Registrar e buscar regra → Decidir → Usar IA?
                                                                   ├─ não (regra) ─────────────────────────┐
                                                                   └─ sim → Histórico → Montar pedido IA   │
                                                                            → Claude → Resposta da IA ─────┤
                                                                                                           ▼
                                                                         Registrar resposta → Enviar resposta
```

## Banco `app`

### `scheduled_messages`

| Coluna | Tipo | Descrição |
|---|---|---|
| `id` | bigserial | |
| `phone` | text | Destino: telefone só com dígitos e DDI (`5511999999999`) **ou** ID de grupo (`...@g.us`). |
| `text` | text | Texto, ou legenda quando há mídia (pode ser vazio se houver mídia). |
| `media_type` | text | `image`, `video`, `document` ou vazio (só texto). |
| `media_mimetype`, `media_filename` | text | Tipo MIME e nome do arquivo. |
| `media_url` / `media_base64` | text | Origem do arquivo: URL pública ou conteúdo em base64. |
| `send_at` | timestamptz | Quando enviar. |
| `status` | text | `pending` → `sending` → `sent` / `failed`; ou `canceled` (manual). |
| `attempts` | int | Tentativas de envio. |
| `error` | text | Último erro. |
| `created_at`, `sent_at` | timestamptz | |

### `whatsapp_groups`

Cópia da lista de grupos (preenchida pelo workflow 04): `id` (`...@g.us`), `subject` (nome),
`size` (membros) e `updated_at`. Usada para agendar pelo nome do grupo e pelo `scripts/list-groups`.

### `auto_replies`

| Coluna | Descrição |
|---|---|
| `keyword` | Palavra/frase a procurar (sem diferenciar maiúsculas). |
| `match_type` | `exact` (mensagem inteira igual), `contains` (contém) ou `starts_with` (começa com). |
| `reply` | Texto da resposta. `{nome}` é substituído pelo nome do contato. |
| `priority` | Menor número = avaliado primeiro. |
| `active` | Liga/desliga a regra. |

### `message_log`

Toda mensagem recebida (`direction = 'in'`, `source = 'contact'`) e toda resposta/envio
(`direction = 'out'`, `source = 'rule' | 'ai' | 'scheduled'`). É usado para:

- evitar processar a mesma mensagem duas vezes (índice único em `message_id`);
- o *cooldown* entre respostas para o mesmo contato;
- o histórico enviado à IA (últimas 12 mensagens da conversa).

Conecte-se ao banco com qualquer cliente SQL em `localhost:5433`, banco `app`, usuário e senha do `.env`, ou:

```bash
docker exec -it whats-postgres psql -U whats -d app
```
