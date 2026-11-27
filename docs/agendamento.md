# Agendamento de mensagens

O workflow **01 - Agendar mensagem** grava os agendamentos e o **02 - Enviar mensagens agendadas**
os envia. Dá para agendar **texto, foto, vídeo ou documento**, para **contatos ou grupos**.

## Destinos aceitos

| Você informa | Exemplo | Observação |
|---|---|---|
| Telefone | `11999999999` | Sem DDI, o Brasil (`55`) é adicionado. Outros países: número completo com DDI (`351912345678`). |
| ID do grupo | `120363025246125486@g.us` | Forma mais segura para grupos. |
| Nome do grupo | `Família Silva` | Sem diferenciar maiúsculas/minúsculas. Precisa ser o nome **exato** e **único**. |

Só números com **10 a 15 dígitos** são tratados como telefone. Um grupo cujo nome é um número curto
(ex.: `2099`) é encontrado pelo nome normalmente; no painel ele também aparece nas sugestões.

### Descobrir o ID/nome dos grupos

```powershell
.\scripts\list-groups.ps1            # todos
.\scripts\list-groups.ps1 familia    # filtra por parte do nome
.\scripts\list-groups.ps1 -Sync      # atualiza a lista antes (grupo novo ou renomeado)
```

Linux/macOS: `./scripts/list-groups.sh [filtro] [--sync]`.

A lista vem da tabela `whatsapp_groups`, que o workflow **04 - Sincronizar grupos** atualiza a cada
6 horas. Buscar os grupos direto no WhatsApp é lento (1–2 min com centenas de grupos), por isso o
agendamento consulta essa cópia. Se você entrou num grupo novo ou um grupo mudou de nome, sincronize
(`-Sync` ou abrindo http://localhost:5678/webhook/sincronizar-grupos).

Se o nome não existir ou houver dois grupos com o mesmo nome, o agendamento **falha** (nada é gravado)
e o erro aparece em **Executions** no n8n — nesse caso use o ID.

## Fotos, vídeos e documentos

| Tipo | Formatos recomendados | Como é enviado |
|---|---|---|
| Foto | JPG, PNG, WEBP | Imagem com legenda |
| Vídeo | **MP4** (H.264) | Vídeo com legenda |
| Documento | PDF, DOCX, XLSX, ZIP, ... | Arquivo com legenda |

- O texto da mensagem vira a **legenda** e é opcional quando há arquivo.
- Tamanho máximo: **50 MB** por arquivo. Na prática o WhatsApp comprime/limita vídeos grandes;
  prefira vídeos curtos (até ~16 MB envia de forma mais confiável).
- Vídeos `.mov` do iPhone podem falhar; converta para MP4 se acontecer.
- O arquivo fica guardado no banco (coluna `media_base64`) até ser enviado. Veja a limpeza em
  [Consultas úteis](#consultas-úteis).

## 1. Formulário web

Abra **http://localhost:5678/form/agendar** (no navegador, fora do editor) e preencha:

- **Para**: telefone, nome do grupo ou ID do grupo;
- **Mensagem**: texto, ou legenda se anexar arquivo (aceita emojis e `*negrito*`, `_itálico_`);
- **Arquivo** (opcional): foto, vídeo ou documento;
- **Data** e **Hora** (`HH:MM`, horário de Brasília).

> ⚠️ Não use o botão **Test workflow / Execute step** do editor para agendar: no modo de teste
> só o formulário roda e nada é gravado. Use sempre o endereço `/form/agendar`.

## 2. API (webhook)

`POST http://localhost:5678/webhook/agendar-api` com JSON:

| Campo | Obrigatório | Descrição |
|---|---|---|
| `to` | sim | Telefone, ID ou nome do grupo (`phone` e `group` também são aceitos). Pode ser uma **lista** (até 50): cada destino recebe a mensagem individualmente. |
| `text` | sim, se não houver mídia | Texto ou legenda. |
| `send_at` | não | `AAAA-MM-DD HH:MM` (Brasília) ou ISO 8601 com fuso. Sem ele = agora. Com repetição, é o primeiro envio. |
| `repeat` | não | `daily`, `weekly` ou `monthly`. |
| `repeat_every` + `repeat_unit` | não | Repetição personalizada: `3` + `day` = a cada 3 dias; `2` + `week`; `6` + `month`. De 1 a 365. |
| `repeat_until` | não | `AAAA-MM-DD`: último dia em que a mensagem pode sair. Sem ele, repete até ser cancelada. |
| `media_url` | não | URL pública do arquivo (a Evolution baixa na hora do envio). |
| `media_base64` | não | Arquivo em base64 (alternativa a `media_url`). |
| `media_mimetype` | recomendado com base64 | Ex.: `image/jpeg`, `video/mp4`, `application/pdf`. |
| `media_filename` | não | Nome do arquivo (usado também para detectar o tipo). |
| `media_type` | não | Força `image`, `video` ou `document`. |

Exemplos:

```bash
# Texto para contato
curl -X POST http://localhost:5678/webhook/agendar-api -H "Content-Type: application/json" \
  -d '{"to": "11999999999", "text": "Bom dia! 🌞", "send_at": "2026-12-01 09:00"}'

# Foto por URL para um grupo (pelo nome)
curl -X POST http://localhost:5678/webhook/agendar-api -H "Content-Type: application/json" \
  -d '{"to": "Família Silva", "text": "Olha essa foto!", "send_at": "2026-12-01 09:00",
       "media_url": "https://exemplo.com/foto.jpg"}'
```

Vários destinos (cada um recebe no privado ou no próprio grupo) e repetição:

```bash
# Mesma mensagem para 2 contatos e 1 grupo, toda segunda às 8h, até o fim do ano
curl -X POST http://localhost:5678/webhook/agendar-api -H "Content-Type: application/json" \
  -d '{"to": ["11999999999", "11988888888", "Família Silva"], "text": "Bom dia! 🌞",
       "send_at": "2026-11-30 08:00", "repeat": "weekly", "repeat_until": "2026-12-31"}'

# A cada 3 dias
curl -X POST http://localhost:5678/webhook/agendar-api -H "Content-Type: application/json" \
  -d '{"to": "11999999999", "text": "Lembrete do remédio", "send_at": "2026-12-01 09:00",
       "repeat_every": 3, "repeat_unit": "day"}'
```

PowerShell enviando um vídeo do computador:

```powershell
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\videos\aniversario.mp4"))
$body = @{
  to = "120363025246125486@g.us"; text = "Parabéns! 🎉"; send_at = "2026-12-01 09:00"
  media_base64 = $b64; media_mimetype = "video/mp4"; media_filename = "aniversario.mp4"
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:5678/webhook/agendar-api `
  -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body))
```

Resposta de sucesso:

```json
{"id":"12","destino":"120363025246125486@g.us","envio_em":"01/12/2026 09:00","tipo":"video","status":"pending",
 "ids":["12"],"destinos":["120363025246125486@g.us"],"total":1,"repete":null}
```

Com vários destinos, `ids`/`destinos` trazem todas as linhas criadas (`id` e `destino` são as do primeiro).

## Vários destinos

Cada destino vira **uma linha** na fila: sai individualmente (no privado do contato ou no grupo), aparece
separada no painel e pode ser cancelada ou reenviada sem afetar as outras. Se o mesmo grupo for informado
duas vezes (pelo nome e pelo ID), só uma linha é criada. Se **qualquer** destino for inválido, nada é gravado.

- O envio leva ~3 s por mensagem (até 20 por minuto), então 50 destinos saem em uns 3 minutos.
- Com arquivo, cada linha guarda sua cópia do arquivo no banco: um vídeo de 15 MB para 30 destinos ocupa
  ~450 MB até a limpeza. Para arquivos grandes e muitos destinos, prefira `media_url`.

## Mensagens recorrentes

No painel, escolha **Repetir** (todo dia, toda semana, todo mês ou "a cada N dias/semanas/meses") e,
se quiser, **Até o dia**. Pela API, use `repeat` ou `repeat_every` + `repeat_unit` (tabela acima).

Como funciona (trigger no banco, `db/init/03-recorrencia.sql`):

- Só a **próxima** ocorrência fica na fila. Quando ela é enviada (ou falha nas 3 tentativas), o banco cria a
  seguinte com o mesmo conteúdo. Na fila do painel ela aparece com **↻ toda semana**, **↻ a cada 3 dias** etc.
- A conta parte sempre do primeiro envio: "todo mês, começando dia 31" sai no último dia dos meses curtos e
  volta para o dia 31 nos outros.
- Se o n8n ficou parado, os horários perdidos são pulados (não chega uma rajada de mensagens atrasadas).
- **Cancelar** a ocorrência pendente **para a série**. **Enviar de novo** nela retoma a série.
- Com vários destinos, cada destino tem a sua série. Para parar todas, cancele cada uma (ou use SQL, abaixo).

Em caso de erro (telefone inválido, grupo não encontrado, sem texto nem arquivo...) a resposta é
`{"message":"Error in workflow"}` e o motivo aparece em **Executions** no n8n.

## 3. SQL direto

```sql
-- Texto
INSERT INTO scheduled_messages (phone, text, send_at)
VALUES ('5511999999999', 'Lembrete: reunião às 15h', '2026-12-01 14:45');

-- Imagem por URL para um grupo
INSERT INTO scheduled_messages (phone, text, send_at, media_type, media_mimetype, media_filename, media_url)
VALUES ('120363025246125486@g.us', 'Bom dia, grupo!', '2026-12-01 08:00',
        'image', 'image/jpeg', 'bomdia.jpg', 'https://exemplo.com/bomdia.jpg');
```

## Como o envio funciona

A cada minuto o workflow 02:

1. Reserva até 20 mensagens com `status = 'pending'` e `send_at <= now()` (marca como `sending`,
   usando `FOR UPDATE SKIP LOCKED` para nunca pegar a mesma duas vezes).
2. Envia uma a uma, com 3 s de intervalo: `sendText` para texto, `sendMedia` para arquivos.
3. Sucesso → `sent`, `sent_at` preenchido e registro em `message_log`.
4. Erro → volta para `pending` com o erro em `error`; na 3ª falha vira `failed`.

Se a mensagem é recorrente, ao sair da fila (passo 3, ou na 3ª falha) o banco já cria a próxima ocorrência.

Os workflows 01 e 02 **não salvam execuções com sucesso** (para não duplicar arquivos grandes no banco
do n8n); execuções com erro continuam aparecendo em **Executions**. O resultado de cada envio fica
na tabela `scheduled_messages`.

## Consultas úteis

```sql
-- Próximos envios
SELECT id, phone, left(text, 40), media_type, send_at FROM scheduled_messages
WHERE status = 'pending' ORDER BY send_at;

-- Cancelar
UPDATE scheduled_messages SET status = 'canceled' WHERE id = 42;

-- Reenviar uma que falhou
UPDATE scheduled_messages SET status = 'pending', attempts = 0, error = NULL WHERE id = 42;

-- Destravar mensagens presas em "sending" (só acontece se o n8n caiu no meio de um envio)
UPDATE scheduled_messages SET status = 'pending'
WHERE status = 'sending' AND send_at < now() - interval '10 minutes';

-- Liberar espaço: apagar agendamentos enviados há mais de 30 dias (inclui os arquivos)
DELETE FROM scheduled_messages WHERE status IN ('sent', 'canceled') AND send_at < now() - interval '30 days';

-- Séries recorrentes ativas
SELECT series_id, phone, repeat_every, repeat_unit, repeat_until, send_at AS proximo FROM scheduled_messages
WHERE status = 'pending' AND series_id IS NOT NULL ORDER BY send_at;

-- Parar uma série
UPDATE scheduled_messages SET status = 'canceled' WHERE status = 'pending' AND series_id = 42;
```

Para repetições que o painel não cobre (ex.: só em dias úteis), dá para criar um workflow no n8n:
**Schedule Trigger** (Cron) → **HTTP Request** `POST http://localhost:5678/webhook/agendar-api`
com o JSON da mensagem (sem `send_at`, para enviar na hora).
