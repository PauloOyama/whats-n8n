# Solução de problemas e manutenção

## Diagnóstico rápido

```bash
docker compose ps                         # todos "Up"? postgres/redis "healthy"?
docker compose logs --tail 50 n8n
docker compose logs --tail 50 evolution-api
curl http://localhost:5678/healthz
```

No n8n, o menu **Executions** mostra cada execução dos workflows, com os dados de cada nó —
é o melhor lugar para entender por que algo não foi enviado ou respondido.

## Problemas comuns

### `ports are not available` / `bind: Only one usage of each socket address`

Outra aplicação usa a porta (ex.: um Postgres local na 5432). Troque `POSTGRES_PORT`, `N8N_PORT` ou
`EVOLUTION_PORT` no `.env` e rode `docker compose up -d`.

### `failed to connect to the docker API`

O Docker Desktop não está aberto. Abra-o e espere ficar "Running".

### O QR Code não aparece ou expira

- Rode `.\scripts\setup-evolution.ps1` de novo (cada QR vale ~40 s).
- Use o código de pareamento: `.\scripts\setup-evolution.ps1 -Phone 5511999999999`.
- Use o painel http://localhost:8080/manager.
- Veja `docker compose logs evolution-api`. Se o QR nunca é gerado, pode ser incompatibilidade com a
  versão do WhatsApp Web: atualize a imagem da Evolution para a versão mais recente.

### Mensagens agendadas não saem

1. O workflow **02** está ativo (published)?
2. `SELECT id, status, attempts, error FROM scheduled_messages ORDER BY id DESC LIMIT 10;`
3. Erro `Cannot read properties of undefined` ou envio demorando ~1 min = **WhatsApp desconectado**.
   Confira o estado (`/instance/connectionState/pessoal`) e reconecte.
4. Horário errado? Verifique `GENERIC_TIMEZONE` e lembre que `AAAA-MM-DD HH:MM` é horário de Brasília.

### Agendei pelo formulário e nada foi gravado

Provavelmente o formulário foi aberto pelo editor (**Test workflow / Execute step**, endereço
`/form-test/...`). No modo de teste só o nó do formulário roda. Use http://localhost:5678/form/agendar.

### "Error in workflow" ao agendar

O agendamento foi recusado. Abra **Executions** no n8n, workflow **01**, e veja a mensagem do nó
vermelho. Os motivos mais comuns:

- **Telefone inválido** — use DDD + número (`11999999999`).
- **Nenhum grupo chamado "..."** — confira com `.\scripts\list-groups.ps1 parte-do-nome`; se o grupo
  é novo ou mudou de nome, rode `.\scripts\list-groups.ps1 -Sync`.
- **Existem N grupos chamados "..."** — use o ID mostrado na mensagem.
- **Arquivo muito grande** — máximo 50 MB.

### Foto ou vídeo não é enviado

- Veja o erro em `SELECT id, status, error FROM scheduled_messages ORDER BY id DESC LIMIT 5;`.
- Vídeo: use MP4 (H.264). `.mov` e codecs incomuns podem ser recusados pelo WhatsApp.
- `media_url` precisa ser pública (sem login) e acessível pelo container da Evolution.
- Arquivos grandes demoram: o envio tem limite de 3 minutos por mensagem.

### A sincronização de grupos demora ou falha

Com centenas de grupos a Evolution leva 1–2 minutos para responder; é normal. Se falhar, confira se
o WhatsApp está conectado (`connectionState` = `open`) e rode de novo `.\scripts\list-groups.ps1 -Sync`.

### O bot não responde

1. O workflow **03** está ativo?
2. Há execuções dele em **Executions**? Se não há nenhuma, o webhook não está chegando: rode
   `.\scripts\setup-evolution.ps1` de novo (reconfigura o webhook) e confira em
   `GET /webhook/find/pessoal`.
3. Se há execuções que terminam logo no início, a mensagem foi filtrada: veio de grupo, de você
   mesmo, sem texto, fora de `REPLY_ALLOWED_NUMBERS`, dentro do cooldown ou sem regra/IA.
   Lembre-se: **mandar mensagem para você mesmo não dispara resposta** (é `fromMe`). Teste com outro número.
4. Erro no nó **Claude**: `401` = chave inválida; `400` = veja a mensagem (modelo inexistente etc.);
   `429` = limite de uso.

### Respostas duplicadas

Aumente `REPLY_COOLDOWN_SECONDS`. Se a mesma mensagem gera duas execuções, confira se não há dois
webhooks configurados (painel da Evolution) ou duas cópias do workflow 03 ativas.

### Workflows sumiram / quero restaurar os originais

```powershell
.\scripts\import-workflows.ps1
```

### Trocar a senha do Postgres

A senha do `.env` só é usada na criação do volume. Para trocar depois:

```bash
docker exec -it whats-postgres psql -U whats -d postgres -c "ALTER USER whats PASSWORD 'nova-senha';"
```

Atualize `POSTGRES_PASSWORD` no `.env`, rode `docker compose up -d` e depois
`.\scripts\import-workflows.ps1` (atualiza a credencial do n8n).

## Backup e restauração

Backup de todos os bancos (n8n, evolution, app):

```bash
mkdir backups
docker exec whats-postgres pg_dumpall -U whats > backups/whats-$(date +%F).sql
```

PowerShell:

```powershell
New-Item -ItemType Directory -Force backups | Out-Null
docker exec whats-postgres pg_dumpall -U whats | Out-File -Encoding utf8 "backups\whats-$(Get-Date -Format yyyy-MM-dd).sql"
```

Guarde junto uma cópia do `.env` (principalmente `N8N_ENCRYPTION_KEY`).

Restaurar em uma instalação nova (volumes vazios):

```bash
docker compose up -d postgres
# espere ficar healthy; o init cria bancos vazios, então apague-os antes de restaurar:
docker exec whats-postgres psql -U whats -d postgres -c "DROP DATABASE n8n; DROP DATABASE evolution; DROP DATABASE app;"
docker exec -i whats-postgres psql -U whats -d postgres < backups/whats-AAAA-MM-DD.sql
docker compose up -d
```

## Começar do zero

```bash
docker compose down -v      # ⚠️ apaga bancos, sessão do WhatsApp e dados do n8n
docker compose up -d
```

Depois repita os passos 4 a 6 de [instalacao.md](instalacao.md).
