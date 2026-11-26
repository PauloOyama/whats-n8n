# Evolution API

A [Evolution API](https://doc.evolution-api.com) v2 é um servidor que se conecta ao WhatsApp como um
dispositivo vinculado (igual ao WhatsApp Web) e expõe uma API REST. Todas as chamadas exigem o
header `apikey: <EVOLUTION_API_KEY>`.

Base: `http://localhost:8080` (do seu computador) ou `http://evolution-api:8080` (de dentro da rede Docker, ex.: n8n).

## Endpoints usados no projeto

| Método | Caminho | Uso |
|---|---|---|
| `GET` | `/instance/fetchInstances` | Lista instâncias (script de setup). |
| `POST` | `/instance/create` | Cria a instância (script de setup). |
| `POST` | `/webhook/set/{instância}` | Aponta o webhook para o n8n (script de setup). |
| `GET` | `/instance/connect/{instância}` | Gera QR Code (`base64`) ou, com `?number=55...`, código de pareamento. |
| `GET` | `/instance/connectionState/{instância}` | Estado: `open`, `connecting` ou `close`. |
| `POST` | `/message/sendText/{instância}` | Envia texto (workflows 02 e 03). |

Envio de texto:

```bash
curl -X POST http://localhost:8080/message/sendText/pessoal \
  -H "apikey: $EVOLUTION_API_KEY" -H "Content-Type: application/json" \
  -d '{"number": "5511999999999", "text": "Olá!", "delay": 1200}'
```

`delay` (ms) mostra "digitando..." antes de enviar, o que deixa o envio mais natural.

Outros endpoints úteis (imagens, áudio, documentos, listas, reações...) estão na
[documentação oficial](https://doc.evolution-api.com/v2/api-reference). Para enviar mídia em um
workflow, copie o nó "Enviar WhatsApp" e troque a URL para, por exemplo, `/message/sendMedia/{instância}`.

## Webhook

O script de setup configura:

```json
{
  "enabled": true,
  "url": "http://n8n:5678/webhook/whatsapp-in",
  "webhookByEvents": false,
  "events": ["MESSAGES_UPSERT"]
}
```

Exemplo resumido do que chega no n8n:

```json
{
  "event": "messages.upsert",
  "instance": "pessoal",
  "data": {
    "key": { "remoteJid": "5511999999999@s.whatsapp.net", "fromMe": false, "id": "3EB0..." },
    "pushName": "Maria",
    "message": { "conversation": "menu" },
    "messageType": "conversation"
  }
}
```

O nó **Extrair mensagem** trata:

- texto simples (`conversation`) e texto com formatação/resposta (`extendedTextMessage.text`);
- legendas de imagem/vídeo;
- contatos com identificador anônimo (`@lid`), usando `remoteJidAlt`/`senderPn` quando disponível.

Para receber outros eventos (ex.: `CONNECTION_UPDATE`, para ser avisado se o WhatsApp desconectar),
adicione-os em `events` no script e crie o tratamento no n8n.

## Painel (Manager)

http://localhost:8080/manager — faça login com a URL `http://localhost:8080` e a `EVOLUTION_API_KEY`.
Permite ver o estado da instância, reconectar, ver o QR Code e alterar configurações.

## Reconectar / trocar de número

```powershell
# Desconectar (logout) — depois rode o setup de novo para novo QR Code
Invoke-RestMethod -Method Delete http://localhost:8080/instance/logout/pessoal -Headers @{apikey="SUA_CHAVE"}
.\scripts\setup-evolution.ps1
```

A sessão fica salva no volume `evolution_instances` e no banco `evolution`, então sobrevive a
`docker compose down`/`up` e a reinicializações do computador. Só é perdida com `docker compose down -v`,
com logout, ou se você remover o dispositivo pelo celular.
