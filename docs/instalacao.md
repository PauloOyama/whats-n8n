# Instalação passo a passo

## 1. Pré-requisitos

- **Docker Desktop** aberto (Windows/macOS) ou Docker Engine com Compose v2.
  Confira com `docker compose version`.
- Portas livres em `127.0.0.1`: **3000** (painel), **5678** (n8n), **8080** (Evolution) e **5433** (Postgres).
  Se alguma estiver ocupada, troque `DASHBOARD_PORT`, `N8N_PORT`, `EVOLUTION_PORT` ou `POSTGRES_PORT` no `.env`.

## 2. Configurar o `.env`

```powershell
copy .env.example .env
```

Edite o `.env` e troque os valores:

| Variável | O que é |
|---|---|
| `POSTGRES_PASSWORD` | Senha do Postgres. Qualquer senha forte. |
| `EVOLUTION_API_KEY` | Chave global da Evolution API. Gere uma aleatória (ex.: `openssl rand -hex 32` ou um gerador de senhas). |
| `N8N_ENCRYPTION_KEY` | Criptografa as credenciais salvas no n8n. **Não troque depois** da primeira inicialização, senão o n8n não consegue ler as credenciais. |
| `EVOLUTION_INSTANCE` | Nome da sua instância do WhatsApp (padrão `pessoal`). |
| `GENERIC_TIMEZONE` | Fuso horário usado nos agendamentos (padrão `America/Sao_Paulo`). |
| `ANTHROPIC_API_KEY` | Opcional. Preencha para ativar respostas com IA. Veja [respostas-automaticas.md](respostas-automaticas.md). |

> As variáveis `POSTGRES_*` só são aplicadas quando o volume do Postgres é criado.
> Se mudar a senha depois, veja [troubleshooting.md](troubleshooting.md#trocar-a-senha-do-postgres).

## 3. Subir os containers

```bash
docker compose up -d
docker compose ps
```

Na primeira vez o Docker baixa as imagens (alguns minutos). Postgres e Redis devem aparecer como
`healthy`. Teste:

```bash
curl http://localhost:5678/healthz            # {"status":"ok"}
curl http://localhost:8080/                   # "Welcome to the Evolution API..."
```

Os scripts de `db/init/` rodam sozinhos na primeira inicialização e criam os bancos
`n8n`, `evolution` e `app` (com as tabelas e algumas regras de exemplo). Em instalações já
existentes, aplique atualizações de banco com `.\scripts\migrate-db.ps1`.

## 4. Importar os workflows

```powershell
.\scripts\import-workflows.ps1      # Linux/macOS: ./scripts/import-workflows.sh
```

O script, executado dentro do container do n8n:

1. cria a credencial **Postgres (app)** com os dados do `.env`;
2. importa os 4 workflows de `workflows/`;
3. publica (ativa) os workflows.

Pode rodar de novo quando quiser restaurar os workflows originais — ele sobrescreve pelos mesmos IDs.
⚠️ Isso descarta alterações feitas no editor nesses workflows; exporte antes se quiser guardá-las.

## 5. Conectar o WhatsApp

**Pelo painel (mais fácil):** abra http://localhost:3000/#conexao e clique em **Gerar QR Code**. O painel cria a
instância, configura o webhook do n8n e mostra o QR Code, que se renova sozinho a cada ~40 s. Prefere digitar um
código? Use a aba **Código pelo número**. Quando o celular conecta, o painel avisa sozinho.

**Pelo terminal:**

```powershell
.\scripts\setup-evolution.ps1
```

O script cria a instância, configura o webhook para `http://n8n:5678/webhook/whatsapp-in`
(endereço interno da rede Docker) e salva o QR Code em `qrcode.png`, abrindo a imagem.

No celular: **WhatsApp → ⋮ / Configurações → Dispositivos conectados → Conectar dispositivo** e escaneie.
O QR Code expira em ~40 segundos; se expirar, rode o script de novo.

Prefere digitar um código em vez de escanear?

```powershell
.\scripts\setup-evolution.ps1 -Phone 5511999999999     # bash: ./scripts/setup-evolution.sh 5511999999999
```

e use **Conectar com número de telefone** no celular.

Também dá para fazer tudo pelo painel da Evolution: http://localhost:8080/manager (login com a `EVOLUTION_API_KEY`).

Confirme a conexão (deve retornar `"state": "open"`):

```powershell
Invoke-RestMethod http://localhost:8080/instance/connectionState/pessoal -Headers @{apikey="SUA_CHAVE"}
```

Depois de conectar, a lista de grupos é sincronizada automaticamente a cada 6 horas. Para fazer
a primeira sincronização agora (e ver seus grupos):

```powershell
.\scripts\list-groups.ps1 -Sync
```

## 6. Criar a conta no n8n

Abra http://localhost:5678 e cadastre o usuário administrador (fica só no seu computador).
Você verá os 4 workflows já ativos.

## 7. Testar

1. Abra http://localhost:5678/form/agendar, agende uma mensagem para o seu próprio número
   para daqui 2 minutos. Ela deve chegar no WhatsApp e aparecer como `sent` no banco.
2. De **outro** número, mande `menu` para o seu WhatsApp. Você deve receber o menu automático.

Detalhes de cada fluxo em [agendamento.md](agendamento.md) e [respostas-automaticas.md](respostas-automaticas.md).

## Atualizar versões

As imagens estão fixadas no `docker-compose.yml` (ex.: `n8nio/n8n:2.49.7`,
`evoapicloud/evolution-api:v2.3.8`). Para atualizar, faça um [backup](troubleshooting.md#backup-e-restauração),
troque a tag e rode `docker compose up -d`.
