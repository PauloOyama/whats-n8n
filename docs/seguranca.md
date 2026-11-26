# Segurança e boas práticas

## Risco de banimento

A Evolution API **não é oficial**: ela usa o protocolo do WhatsApp Web. Isso viola os Termos de
Serviço do WhatsApp para automação e a Meta pode **restringir ou banir o número**, principalmente se
detectar comportamento de spam.

Para reduzir o risco:

- Use para **conversas com quem já fala com você**, não para disparos em massa a desconhecidos.
- Evite enviar a mesma mensagem para muitos números em sequência. O workflow 02 já espaça os envios
  em 3 s; para listas grandes, espalhe os horários de `send_at`.
- Não responda grupos (o projeto já ignora) e evite agendar a mesma mensagem para muitos grupos ao
  mesmo tempo — envios em massa para grupos são um gatilho comum de banimento.
- Mantenha o *cooldown* das respostas e textos de IA curtos e naturais.
- Se possível, use um **número secundário** para testes.

Se precisar de algo comercial e com garantia, a alternativa é a **WhatsApp Cloud API** oficial da
Meta (exige conta Business, número dedicado e templates aprovados), que o n8n suporta com um nó nativo.

## Segredos

- O `.env` contém senhas e chaves e está no `.gitignore`. **Nunca** faça commit dele.
- `N8N_ENCRYPTION_KEY` protege as credenciais salvas no n8n; guarde uma cópia em local seguro
  (sem ela, um backup do n8n não consegue ler as credenciais).
- A `ANTHROPIC_API_KEY` é lida pelo nó "Claude" só na hora da execução; ela não é gravada nos dados
  das execuções.
- Troque `EVOLUTION_API_KEY` se suspeitar de vazamento (edite o `.env` e `docker compose up -d`).

## Rede

- Todas as portas são publicadas apenas em `127.0.0.1`: nada fica acessível para outros
  computadores da rede ou da internet.
- Os webhooks `/webhook/agendar-api` e `/form/agendar` **não têm autenticação**, o que é aceitável
  porque só respondem localmente. Se for expor o n8n (ex.: VPS, túnel, Cloudflare), antes:
  - coloque HTTPS (proxy reverso como Caddy/Traefik/Nginx);
  - ative autenticação nos nós Webhook/Formulário (Header Auth ou Basic Auth);
  - ajuste `N8N_WEBHOOK_URL`, `N8N_HOST`, `N8N_PROTOCOL` e remova `N8N_SECURE_COOKIE=false`;
  - nunca exponha a porta da Evolution (8080) nem a do Postgres.

## Dados pessoais

`message_log` guarda o texto das conversas que passam pelo bot, e o banco `evolution` guarda
contatos e mensagens. Esses dados ficam só no seu computador, mas trate os backups com o mesmo
cuidado. Para limpar o histórico antigo:

```sql
DELETE FROM message_log WHERE created_at < now() - interval '90 days';
```

Com a IA ativa, o texto das últimas mensagens de cada conversa é enviado para a API da Anthropic
para gerar a resposta.
