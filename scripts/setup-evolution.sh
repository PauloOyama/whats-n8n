#!/usr/bin/env bash
# Cria a instância do WhatsApp na Evolution API, aponta o webhook para o n8n
# e gera o QR Code (ou código de pareamento) para conectar o celular.
#
#   ./scripts/setup-evolution.sh                 # QR Code em qrcode.png
#   ./scripts/setup-evolution.sh 5511999999999   # código de pareamento
#
# Requer: curl e python3 (para ler JSON).
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || { echo "Arquivo .env não encontrado. Copie .env.example para .env primeiro."; exit 1; }
set -a; . ./.env; set +a

BASE="http://localhost:${EVOLUTION_PORT:-8080}"
INST="$EVOLUTION_INSTANCE"
WEBHOOK_URL="http://n8n:5678/webhook/whatsapp-in"   # endereço interno da rede Docker
PHONE="${1:-}"
PY=$(command -v python3 || command -v python)

api() { curl -sS -H "apikey: $EVOLUTION_API_KEY" -H "Content-Type: application/json" "$@"; }
json() { "$PY" -c "import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1"; }

echo "Evolution API: $BASE | instância: $INST"

if api "$BASE/instance/fetchInstances" | json "any(i.get('name')=='$INST' for i in d)" | grep -q True; then
  echo "Instância '$INST' já existe."
else
  echo "Criando instância '$INST'..."
  api -X POST "$BASE/instance/create" -d "{\"instanceName\":\"$INST\",\"integration\":\"WHATSAPP-BAILEYS\",\"qrcode\":true,\"groupsIgnore\":true}" >/dev/null
fi

echo "Configurando webhook -> $WEBHOOK_URL"
api -X POST "$BASE/webhook/set/$INST" -d "{\"webhook\":{\"enabled\":true,\"url\":\"$WEBHOOK_URL\",\"webhookByEvents\":false,\"webhookBase64\":false,\"events\":[\"MESSAGES_UPSERT\"]}}" >/dev/null

STATE=$(api "$BASE/instance/connectionState/$INST" | json "d['instance']['state']")
if [ "$STATE" = "open" ]; then
  echo "WhatsApp já está conectado. Nada mais a fazer."
  exit 0
fi

URL="$BASE/instance/connect/$INST"
if [ -n "$PHONE" ]; then
  URL="$URL?number=$PHONE"
  # Uma sessão pendente iniciada por QR Code não gera código de pareamento: reinicia antes
  [ "$STATE" = "connecting" ] && api -X DELETE "$BASE/instance/logout/$INST" >/dev/null
fi
RESP=$(api "$URL")

if [ -n "$PHONE" ]; then
  echo
  echo "Código de pareamento: $(echo "$RESP" | json "d.get('pairingCode')")"
  echo "No celular: WhatsApp > Dispositivos conectados > Conectar dispositivo > Conectar com número de telefone."
else
  echo "$RESP" | "$PY" -c "
import json,sys,base64
try:
    b=json.load(sys.stdin).get('base64') or ''
except Exception:
    b=''
if not b: sys.exit('QR Code ainda não disponível. Rode o script de novo em alguns segundos ou use o painel: $BASE/manager')
open('qrcode.png','wb').write(base64.b64decode(b.split(',',1)[-1]))"
  echo
  echo "QR Code salvo em $(pwd)/qrcode.png (válido por ~40 s; rode de novo se expirar)."
  echo "No celular: WhatsApp > Dispositivos conectados > Conectar dispositivo."
fi
