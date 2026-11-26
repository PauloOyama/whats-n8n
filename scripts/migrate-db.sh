#!/usr/bin/env bash
# Aplica no banco existente as atualizações de schema (db/init/02-*.sql em diante).
# Seguro para rodar várias vezes.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
for f in $(ls db/init/*.sql | grep -v '/01-' | sort); do
  echo "Aplicando $f..."
  docker exec -i whats-postgres psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d postgres < "$f"
done
echo "Banco atualizado."
