#!/usr/bin/env bash
# Lista seus grupos do WhatsApp (nome e ID) a partir da tabela whatsapp_groups.
#
#   ./scripts/list-groups.sh             # todos os grupos
#   ./scripts/list-groups.sh familia     # filtra pelo nome
#   ./scripts/list-groups.sh --sync      # atualiza a lista antes (demora 1-2 min)
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a

SYNC=0; FILTER=""
for a in "$@"; do
  if [ "$a" = "--sync" ]; then SYNC=1; else FILTER="$a"; fi
done

COUNT=$(docker exec whats-postgres psql -U "$POSTGRES_USER" -d app -tAc "SELECT count(*) FROM whatsapp_groups")
if [ "$SYNC" = 1 ] || [ "$COUNT" = 0 ]; then
  echo "Sincronizando grupos com o WhatsApp (pode levar 1-2 minutos)..."
  curl -sS -m 400 "http://localhost:${N8N_PORT:-5678}/webhook/sincronizar-grupos"; echo
fi

echo "SELECT subject AS grupo, id, size AS membros FROM whatsapp_groups WHERE subject ILIKE '%' || :'f' || '%' ORDER BY lower(subject);" \
  | docker exec -i whats-postgres psql -U "$POSTGRES_USER" -d app -v "f=$FILTER"
