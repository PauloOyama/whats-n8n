#!/usr/bin/env bash
# Cria a credencial do Postgres no n8n, importa e publica os workflows de ./workflows.
# Pode ser executado de novo sempre que você alterar os JSONs (sobrescreve pelo mesmo ID).
set -euo pipefail
cd "$(dirname "$0")/.."
# MSYS_NO_PATHCONV evita que o Git Bash no Windows reescreva o caminho /scripts
MSYS_NO_PATHCONV=1 docker compose exec -T n8n sh /scripts/n8n-bootstrap.sh
