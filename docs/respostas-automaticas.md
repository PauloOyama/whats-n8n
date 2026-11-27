# Respostas automáticas

O workflow **03 - Responder mensagens** recebe cada mensagem nova da Evolution API e decide se responde.

## Ordem de decisão

1. **Filtros** — ignora:
   - mensagens enviadas por você (pelo celular ou pelo próprio bot), o que evita loops;
   - grupos, status e canais;
   - mensagens sem texto (áudio, figurinha, localização...);
   - contatos fora de `REPLY_ALLOWED_NUMBERS`, se essa lista estiver preenchida.
2. **Duplicadas** — se a mesma mensagem chegar duas vezes, só a primeira é processada.
3. **Cooldown** — se o bot respondeu esse contato há menos de `REPLY_COOLDOWN_SECONDS`
   (padrão 10 s), não responde de novo.
4. **Regras** — procura em `auto_replies` (por `priority`); a primeira que bater é usada.
5. **IA** — sem regra e com `ANTHROPIC_API_KEY` definida, o Claude responde.
6. Sem regra e sem IA → não responde (a mensagem fica registrada em `message_log`).

## Regras de palavra-chave

As regras ficam na tabela `auto_replies`. O jeito mais fácil de cadastrar, editar, ligar/desligar ou apagar
é pelo painel, na seção **Respostas** (http://localhost:3000/#respostas). O SQL abaixo continua funcionando.

Exemplos que vêm instalados:

| keyword | match_type | resposta |
|---|---|---|
| `menu` | exact | Menu com opções 1 e 2 |
| `1` | exact | Horário de atendimento |
| `2` | exact | "Assim que eu puder te respondo pessoalmente" |
| `horario` / `horário` | contains | Horário de atendimento |

Tipos de comparação (sempre ignorando maiúsculas/minúsculas):

- `exact` — a mensagem inteira é igual à palavra (`menu`, mas não `ver menu`);
- `contains` — a palavra aparece em qualquer parte (`qual o horário?`);
- `starts_with` — a mensagem começa com a palavra (`pedido 123`).

Use `{nome}` na resposta para inserir o nome do contato.

```sql
-- Nova regra
INSERT INTO auto_replies (keyword, match_type, reply, priority)
VALUES ('pix', 'contains', 'Olá {nome}! Minha chave Pix é o meu e-mail: exemplo@email.com', 30);

-- Desligar uma regra
UPDATE auto_replies SET active = false WHERE keyword = 'menu';

-- Ver regras
SELECT id, keyword, match_type, priority, active, left(reply, 50) FROM auto_replies ORDER BY priority;
```

As mudanças valem imediatamente, sem reiniciar nada.

> Cuidado com `contains` em palavras curtas: `oi` também bate com "d**oi**s" e "bisc**oi**to".
> Prefira `exact` para cumprimentos.

## Respostas com IA (Claude)

1. Crie uma chave em https://console.anthropic.com (é cobrada por uso).
2. No `.env`:

   ```env
   ANTHROPIC_API_KEY=sk-ant-...
   AI_MODEL=claude-opus-5-5
   AI_SYSTEM_PROMPT=
   ```

3. Aplique: `docker compose up -d` (recria o container do n8n com a nova variável).

Como funciona:

- O pedido inclui as **últimas 12 mensagens** da conversa com aquele contato (de `message_log`),
  então a IA tem contexto do que já foi dito.
- O prompt padrão pede respostas curtas, em português, sem inventar informações, e que diga que
  você responderá pessoalmente quando não souber. Para personalizar, preencha `AI_SYSTEM_PROMPT`
  (uma linha) ou edite o nó **Montar pedido IA** no n8n. Exemplo:

  ```env
  AI_SYSTEM_PROMPT=Você é o assistente da padaria do Paulo. Responda curto e simpático. Funcionamos de 7h às 19h. Não fazemos entregas.
  ```

- Usa `effort: "low"` (respostas rápidas e baratas, adequado para conversa).
- Se o modelo recusar uma mensagem, o pedido usa o *fallback* automático do servidor da
  Anthropic; se ainda assim houver recusa, o bot simplesmente não responde.

### Modelo e custo

O padrão é `claude-opus-5-5`, o modelo mais capaz da família atual. Para reduzir custos, troque
`AI_MODEL` para `claude-sonnet-5-5` ou `claude-haiku-5-5` (bem mais barato e suficiente para
conversas simples). Os preços atualizados estão em https://www.anthropic.com/pricing.

### Desligar a IA

Deixe `ANTHROPIC_API_KEY=` vazio e rode `docker compose up -d`. Só as regras continuarão respondendo.

## Restringir quem recebe respostas

Para testar sem incomodar seus contatos, limite as respostas a alguns números:

```env
REPLY_ALLOWED_NUMBERS=5511999999999,5511988888888
```

e rode `docker compose up -d`.

## Pausar tudo

No n8n, desative (unpublish) o workflow **03 - Responder mensagens**. As mensagens deixam de ser
processadas; o agendamento continua funcionando.

## Limitações conhecidas

- Se o contato mandar várias mensagens seguidas enquanto a IA ainda está gerando a primeira
  resposta, o cooldown ainda não "vê" essa resposta e o bot pode responder mais de uma vez.
  Aumente `REPLY_COOLDOWN_SECONDS` se isso incomodar.
- O bot não sabe se você já respondeu manualmente pelo celular; para conversas que você quer
  atender pessoalmente, desative o workflow 03 ou use `REPLY_ALLOWED_NUMBERS`.
