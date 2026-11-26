# Cria a credencial do Postgres no n8n, importa e publica os workflows de ./workflows.
# Pode ser executado de novo sempre que você alterar os JSONs (sobrescreve pelo mesmo ID).
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
docker compose exec -T n8n sh /scripts/n8n-bootstrap.sh
