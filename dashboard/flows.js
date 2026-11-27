// Descrição legível dos workflows do n8n, mostrada na página "Fluxos" do painel.
// Os IDs são os mesmos dos JSONs em ../workflows. O desenho de cada fluxo está no index.html.
export const FLOWS = [
  {
    id: 'whatsAgendar0001',
    key: 'agendar',
    title: 'Agenda mensagens',
    trigger: 'Formulário, painel ou API',
    steps: [
      'Recebe um ou vários destinos, texto, arquivo, horário e repetição',
      'Confere os telefones e acha os grupos pelo nome',
      'Grava uma linha por destino na fila de envio',
    ],
  },
  {
    id: 'whatsEnviar00001',
    key: 'enviar',
    title: 'Envia a fila no horário',
    trigger: 'A cada minuto',
    steps: [
      'Separa até 20 mensagens vencidas',
      'Envia texto ou mídia, 3 s entre cada uma',
      'Marca como enviada ou tenta de novo (até 3 vezes)',
      'Se a mensagem repete, a próxima já entra na fila',
    ],
  },
  {
    id: 'whatsResponder01',
    key: 'responder',
    title: 'Responde mensagens recebidas',
    trigger: 'Cada mensagem nova no WhatsApp',
    steps: [
      'Ignora grupos, status e mensagens suas',
      'Procura uma regra de palavra-chave',
      'Sem regra, o Claude responde (se ligado)',
    ],
  },
  {
    id: 'whatsGrupos00001',
    key: 'grupos',
    title: 'Copia a lista de grupos',
    trigger: 'A cada 6 horas',
    steps: [
      'Busca nome e ID de todos os grupos',
      'Atualiza a tabela usada para agendar pelo nome',
    ],
  },
];
