#!/bin/sh
# Executado DENTRO do container n8n (veja scripts/import-workflows.ps1 / .sh).
# 1. Cria/atualiza a credencial "Postgres (app)" usando as variáveis do container
# 2. Importa os workflows de /workflows
# 3. Publica (ativa) os workflows
set -e

CREDS=/tmp/whats-creds.json
node -e '
const e = process.env;
const cred = [{
  id: "whatsPgApp000001",
  name: "Postgres (app)",
  type: "postgres",
  data: {
    host: e.DB_POSTGRESDB_HOST, port: Number(e.DB_POSTGRESDB_PORT || 5432),
    database: "app", user: e.DB_POSTGRESDB_USER, password: e.DB_POSTGRESDB_PASSWORD,
    ssl: "disable", allowUnauthorizedCerts: false, sshTunnel: false,
  },
}];
require("fs").writeFileSync(process.argv[1], JSON.stringify(cred));
' "$CREDS"
n8n import:credentials --input="$CREDS"
rm -f "$CREDS"

n8n import:workflow --separate --input=/workflows

for id in whatsAgendar0001 whatsEnviar00001 whatsResponder01 whatsGrupos00001; do
  n8n publish:workflow --id="$id"
done
echo "Workflows importados e publicados (o n8n em execução aplica em alguns segundos)."
