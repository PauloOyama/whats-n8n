# whats-n8n

[![Testes](https://github.com/PauloOyama/whats-n8n/actions/workflows/test.yml/badge.svg)](https://github.com/PauloOyama/whats-n8n/actions/workflows/test.yml)

Automação do **seu WhatsApp** com **n8n** rodando em Docker:

- 📅 **Agendar mensagens** — texto, **fotos, vídeos e documentos** — para contatos ou **grupos**
  (pelo nome ou ID), por formulário web ou API.
- 🤖 **Responder automaticamente** a mensagens recebidas: primeiro por regras de palavra-chave
  (ex.: `menu`, `horário`) e, opcionalmente, com IA (Claude) quando nenhuma regra servir.
- 🗂️ Histórico de tudo que entrou e saiu, num Postgres local.
- 🖥️ **Painel web** (http://localhost:3000) com a fila, um formulário de agendamento com prévia e os fluxos
  explicados com diagramas.

A conexão com o WhatsApp é feita pela [Evolution API](https://doc.evolution-api.com)
(não oficial, via QR Code, como o WhatsApp Web). Leia [docs/seguranca.md](docs/seguranca.md) antes de usar.

```
WhatsApp (celular) ⇄ Evolution API ──webhook──▶ n8n ──HTTP──▶ Evolution API (envio)
                          │                      │
                        Redis           Postgres (bancos: evolution, n8n, app)
```

## Pré-requisitos

- Docker Desktop (Windows/macOS) ou Docker Engine + Compose v2 (Linux)
- Um celular com WhatsApp para conectar
- (Opcional) Uma chave da API da Anthropic para respostas com IA

## Início rápido

```powershell
# 1. Configuração
copy .env.example .env      # depois edite o .env e troque as senhas/chaves "troque-..."

# 2. Subir a stack
docker compose up -d

# 3. Importar e ativar os workflows no n8n
.\scripts\import-workflows.ps1

# 4. Conectar o WhatsApp: no painel (http://localhost:3000/#conexao) clique em "Gerar QR Code"
#    ou, pelo terminal:
.\scripts\setup-evolution.ps1

# 5. Criar sua conta de administrador no n8n
start http://localhost:5678

# 6. Abrir o painel
start http://localhost:3000
```

No Linux/macOS use `cp`, `./scripts/import-workflows.sh` e `./scripts/setup-evolution.sh`.

Pronto:

| O quê | Onde |
|---|---|
| **Painel web** (fila, agendar, fluxos) | http://localhost:3000 |
| Editor do n8n | http://localhost:5678 |
| Formulário para agendar | http://localhost:5678/form/agendar |
| API para agendar | `POST http://localhost:5678/webhook/agendar-api` |
| Listar grupos | `.\scripts\list-groups.ps1 [filtro]` |
| Painel da Evolution API | http://localhost:8080/manager (login com `EVOLUTION_API_KEY`) |

## Estrutura

```
docker-compose.yml        # Postgres 17, Redis 7, Evolution API v2, n8n 2, painel
dashboard/                # painel web (Node + Express): fila, agendamento e fluxos
.env.example              # todas as variáveis de configuração
db/init/01-init.sql       # cria os bancos e as tabelas do app (1ª inicialização)
db/init/02-grupos-e-midia.sql  # grupos + mídia (também aplicado por migrate-db)
workflows/                # workflows do n8n (importados pelo script)
  01-agendar-mensagem.json
  02-enviar-agendadas.json
  03-responder-mensagens.json
  04-sincronizar-grupos.json
scripts/
  setup-evolution.ps1|.sh # cria instância, configura webhook, gera QR Code / código
  import-workflows.ps1|.sh# credencial + importação + publicação dos workflows
  list-groups.ps1|.sh     # lista nome e ID dos seus grupos
  migrate-db.ps1|.sh      # aplica atualizações de banco em instalações existentes
  n8n-bootstrap.sh        # roda dentro do container do n8n
docs/                     # documentação detalhada
```

## Documentação

1. [Instalação passo a passo](docs/instalacao.md)
2. [Arquitetura e banco de dados](docs/arquitetura.md)
3. [Agendamento de mensagens](docs/agendamento.md)
4. [Respostas automáticas (regras e IA)](docs/respostas-automaticas.md)
5. [Evolution API: endpoints e webhook](docs/evolution-api.md)
6. [Segurança e risco de banimento](docs/seguranca.md)
7. [Solução de problemas, backup e manutenção](docs/troubleshooting.md)
8. [Painel web](docs/painel.md)

## Atualizando uma instalação existente

Depois de baixar uma versão nova deste projeto:

```powershell
docker compose up -d                 # aplica mudanças no docker-compose.yml
.\scripts\migrate-db.ps1             # aplica mudanças no banco (seguro repetir)
.\scripts\import-workflows.ps1       # atualiza os workflows (sobrescreve edições feitas no editor)
```

## Comandos úteis

```bash
docker compose ps                 # status
docker compose logs -f n8n        # logs do n8n
docker compose logs -f evolution-api
docker compose down               # para tudo (dados ficam nos volumes)
docker compose down -v            # ⚠️ apaga tudo, inclusive a sessão do WhatsApp
```
