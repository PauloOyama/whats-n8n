# Changelog

Tudo o que muda no projeto, do mais novo para o mais antigo. Cada commit adiciona (ou completa) uma entrada aqui;
o hook `.githooks/pre-commit` recusa commits sem mudança neste arquivo. O painel mostra esta página na seção **Changelog**.

Formato de cada entrada: `## AAAA-MM-DD — Título`, seguido de uma lista com `- `.

## 2026-11-30 — Testes da interface e GitHub Actions
- A interface do painel (`public/app.js`) agora tem testes e entra na cobertura: topo, fluxos, changelog, fila, agendamento, respostas automáticas e a seção **Conexão** (QR renovado, código, copiar, desconectar)
- Os testes abrem o `index.html` real no **jsdom** (única dependência de desenvolvimento, fora da imagem Docker), com a API simulada e relógio falso (`test/dom.js`)
- 124 testes; cobertura total de 99,8% das linhas, 97,3% dos ramos e 99,5% das funções (mínimo continua 90%)
- Novo workflow do **GitHub Actions** (`.github/workflows/test.yml`): `npm test` em todo push e pull request, no Node 22 e 24; em PR também exige mudança no `CHANGELOG.md`. Badge no README
- No Node 22 o relógio falso do `node:test` ainda é experimental e avisa no console; os testes ignoram esse aviso
- Corrigido: as abas **QR Code / Código pelo número** da Conexão também disparavam a troca de aba da fila (pedindo `status=undefined`); o seletor da fila agora vale só dentro de `#fila`

## 2026-11-30 — Conexão do WhatsApp pelo painel
- Nova seção **Conexão** (`#conexao`): faz o passo 5 da instalação sem terminal. Cria a instância se preciso, aponta o webhook para o n8n e mostra o QR Code, renovado sozinho a cada 40 s (até 5 vezes)
- Aba **Código pelo número** com o código de pareamento em letras grandes e botão **Copiar**; o painel avisa sozinho quando o celular conecta
- Conectado, aparece **Desconectar** (com confirmação) para trocar de número; o card do topo ganha o link **Conectar agora** quando o WhatsApp está desconectado
- Funciona em qualquer navegador atual (testado no Chrome e no Firefox), com avisos para leitor de tela e foco no QR/código
- Rotas `GET /api/whatsapp/state`, `POST /api/whatsapp/connect` e `POST /api/whatsapp/logout` (novo `dashboard/whatsapp.js`, com testes)

## 2026-11-28 — Painel responsivo para celular e tablet
- O painel deixa de exigir 1200 px de largura: funciona no celular (alvo: Redmi Note 13, 393×873 em pé e 873×393 deitado), no tablet e no desktop
- Menu em tela cheia abaixo de 1024 px; no celular estreito o botão **Agendar mensagem** do topo sai e fica no hero e no menu
- Fila e respostas automáticas viram cartões no celular e no tablet, sem rolagem interna; trocar de página leva de volta ao topo da fila
- Campos com 16 px e 48 px de altura, abas da fila rolando de lado, dia e hora lado a lado, gráfico e números de envio ajustados à tela
- Hero mostra os números da fila também no celular, e o estado da conexão fica embaixo do diagrama; deitado, texto e diagrama ficam lado a lado

## 2026-11-28 — Fotos de perfil, changelog no painel e testes com cobertura mínima
- Foto de perfil de contatos e grupos no preview, nas etiquetas do **Para** e na coluna **Para** da fila (rota `GET /api/avatar/:id`, buscada na Evolution e guardada em memória por 6 h; sem foto fica a inicial)
- Nova seção **Changelog** no painel, lida deste arquivo (rota `GET /api/changelog`)
- Testes automatizados do painel (`npm test` em `dashboard/`) com cobertura mínima de 90% de linhas, ramos e funções
- Hook de commit (`.githooks/pre-commit`) que exige entrada no CHANGELOG.md e roda os testes com a cobertura mínima

## 2026-11-26 — Vários destinos, repetição, respostas no painel e hora atual no agendamento
- Agendamento para vários contatos e/ou grupos (painel e API): cada destino vira uma linha na fila e recebe a mensagem individualmente
- Mensagens recorrentes (todo dia, semana, mês ou a cada N dias/semanas/meses, com "até o dia" opcional) via trigger no banco (`db/init/03-recorrencia.sql`)
- Cadastro das respostas automáticas no painel (criar, editar, ligar/desligar, apagar)
- Dia/Hora começam no horário atual e acompanham o relógio; hora que já passou hoje muda o dia para amanhã e horário no passado é recusado

## 2026-11-26 — Fila do painel com rolagem própria e 50 mensagens por página
- A lista rola dentro do cartão com o cabeçalho da tabela fixo
- A paginação só aparece depois de 50 mensagens
- Corrige o espaçamento da coluna Envio

## 2026-11-26 — Aceita grupos com nome numérico (ex.: "2099") no painel e no workflow 01
- Só números com 10 a 15 dígitos são telefone; o resto é buscado como nome de grupo
- O painel também sugere grupos ao digitar números

## 2026-11-26 — Painel web para a fila de mensagens e os fluxos do n8n
- Novo serviço dashboard (Node 22 + Express) na porta 3000, só localhost
- Fila com abas por situação, busca, miniaturas, cancelar e enviar de novo
- Formulário de agendamento com sugestões de contatos e grupos e prévia no estilo do WhatsApp; grava pelo webhook do workflow 01
- Cartões dos 4 workflows com diagramas, estado, métricas e erros de 24 h
- Gráfico de envios dos últimos 14 dias e últimas mensagens
- Visual feito com o skill design-taste-frontend (paleta blue-black-cornflower, Schibsted Grotesk), só para desktop
- `docs/painel.md` e atualizações no README e na arquitetura

## 2026-11-26 — Automação de WhatsApp com n8n + Evolution API em Docker
- Stack Docker: Postgres 17, Redis, Evolution API v2.3.8 e n8n 2.49.7
- Workflows: agendar (texto, foto, vídeo, documento; contatos e grupos), enviar agendadas, responder (regras + IA opcional) e sincronizar grupos
- Scripts de setup (QR Code/código de pareamento), importação, migração e listagem de grupos
- Documentação em `docs/`
