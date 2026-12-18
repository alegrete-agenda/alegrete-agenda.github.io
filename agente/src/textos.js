// Textos enviados pelo WhatsApp. Ficam juntos para manter o tom e a revisão
// num lugar só. Nada aqui fala em robô, agente ou IA: para quem envia, é a
// equipe da Agenda respondendo.

import { formatar } from './numeros.js';

/** Troca o travessão por pontuação comum, em textos e objetos (recursivo). */
export function semTravessao(valor) {
  if (typeof valor === 'string') return valor.replace(/\s*—\s*/g, ', ').replace(/–/g, '-');
  if (Array.isArray(valor)) return valor.map(semTravessao);
  if (valor && typeof valor === 'object') {
    const saida = {};
    for (const [k, v] of Object.entries(valor)) saida[k] = semTravessao(v);
    return saida;
  }
  return valor;
}

const FALTAS = { nome: 'o nome do evento', data: 'a data', horario: 'o horário', local: 'o local' };

/**
 * Pergunta a quem enviou um pedido incompleto. Montada aqui, a partir da
 * lista fechada do que falta, e nunca escrita pelo Claude: assim nenhum texto
 * induzido por uma mensagem maliciosa chega ao grupo sem aprovação.
 */
export function perguntaPadrao(faltando) {
  const itens = [...new Set(faltando)].map((f) => FALTAS[f]).filter(Boolean);
  const lista = itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : itens[0] || 'algumas informações';
  return `Olá! Para divulgar o evento na Agenda Alegrete, falta informar ${lista}. Pode mandar aqui mesmo?`;
}

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

export function dataCurta(data) {
  if (!data) return '?';
  const [a, m, d] = data.split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return `${SEMANA[dia]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${a}`;
}

function hora(h) {
  if (!h) return '';
  const [hh, mm] = h.split(':');
  return mm === '00' ? `${Number(hh)}h` : `${Number(hh)}h${mm}`;
}

export function quando(ev) {
  let t = dataCurta(ev.data_inicio);
  if (ev.data_fim) t += ` a ${dataCurta(ev.data_fim)}`;
  if (ev.hora_inicio) t += `, ${hora(ev.hora_inicio)}${ev.hora_fim ? ` às ${hora(ev.hora_fim)}` : ''}`;
  else t += ', horário não informado';
  return t;
}

/** Ficha do evento em texto de WhatsApp (negrito com asteriscos). */
export function fichaEvento(ev, nomeCategoria) {
  const local = ev.local || {};
  const linhas = [
    `*${ev.titulo || '(sem nome)'}*`,
    `📅 ${quando(ev)}`,
    `📍 ${[local.nome, local.endereco, local.bairro].filter(Boolean).join(', ') || 'local não informado'}`,
    `🏷️ ${nomeCategoria || ev.categoria}`,
  ];
  if (ev.situacao && ev.situacao !== 'confirmado') linhas.push(`⚠️ Situação: ${ev.situacao}${ev.observacao ? ` (${ev.observacao})` : ''}`);
  if (ev.preco || ev.gratuito !== null) linhas.push(`💲 ${ev.preco || (ev.gratuito ? 'Gratuito' : 'Pago')}`);
  if (ev.organizador) linhas.push(`👥 ${ev.organizador}`);
  const c = ev.contato || {};
  const contatos = [c.whatsapp, c.telefone, c.email, c.instagram, c.site].filter(Boolean);
  if (contatos.length) linhas.push(`☎️ ${contatos.join(' · ')}`);
  if (ev.link) linhas.push(`🔗 ${ev.link}`);
  if (ev.resumo) linhas.push('', ev.resumo);
  return linhas.join('\n');
}

/** Linha curta do cartão dos operadores sobre as versões em espanhol e inglês do site. */
export function linhaTraducoes(evento) {
  const t = (evento && evento.traducoes) || {};
  const tem = [['es', 'espanhol'], ['en', 'inglês']].filter(([i]) => t[i] && t[i].titulo).map(([, nome]) => nome);
  if (tem.length === 2) return '🌐 Traduções em espanhol e inglês preparadas para o site.';
  if (tem.length) return `🌐 Tradução preparada só em ${tem[0]}; no outro idioma o site mostra o texto em português.`;
  return '🌐 Sem tradução: nas versões em espanhol e inglês o site mostra o texto em português.';
}

export function cartaoPedido(pedido, nomeCategoria) {
  const tipo = pedido.tipo === 'alteracao' ? 'ALTERAÇÃO de evento publicado' : 'Novo evento';
  const origem = `${pedido.origem.autorNome || 'membro'} (${formatar(pedido.origem.autor)})${pedido.origem.grupoNome ? `, no grupo ${pedido.origem.grupoNome}` : ', em conversa direta'}`;
  const partes = [`📥 *Pedido #${pedido.numero}*: ${tipo}`, `De: ${origem}`, '', fichaEvento(pedido.evento, nomeCategoria)];
  if (pedido.analise && pedido.analise.resumo_para_operadores) partes.push('', `📝 ${pedido.analise.resumo_para_operadores}`);
  if (pedido.analise && pedido.analise.alertas && pedido.analise.alertas.length) partes.push(`🚩 ${pedido.analise.alertas.join('; ')}`);
  if (pedido.problemas && pedido.problemas.length) partes.push(`❗ Falta resolver: ${pedido.problemas.join('; ')}`);
  partes.push(linhaTraducoes(pedido.evento));
  if (!pedido.cartaz && pedido.tipo !== 'alteracao' && pedido.analise && pedido.analise.ilustracao) {
    partes.push('🎨 Sem cartaz: depois de aprovado, o evento ganha uma ilustração gerada por IA (fica pronta em alguns minutos ou horas).');
  }
  partes.push(
    '',
    `Responda: *aprovar ${pedido.numero}*, *rejeitar ${pedido.numero} motivo* ou *editar ${pedido.numero} o que mudar*.`,
  );
  return partes.join('\n');
}

export const AJUDA_OPERADOR = `*Agenda Alegrete: comandos da equipe*

Pedidos que chegam do grupo:
• *pendentes*: lista os pedidos aguardando aprovação
• *ver 12*: mostra o pedido 12
• *aprovar 12*: publica o pedido 12
• *rejeitar 12 motivo*: recusa e avisa quem pediu
• *editar 12 hora de início 20h30*: corrige o rascunho antes de aprovar

Eventos já publicados (o código aparece em *eventos*):
• *eventos*: lista os próximos eventos
• *alterar evento 7 novo local: Praça Nova* (ou só *quero alterar evento 7*, e eu pergunto o que mudar)
• *adiar evento 7 motivo* · *cancelar evento 7 motivo*
• *destacar evento 7* (liga ou desliga o destaque na página inicial)
• *remover evento 7*: tira do site

Site:
• *site* seguido do pedido (ex.: *site mudar o texto da página Divulgue*): prepara a mudança e mostra o resultado; depois *confirmar site 3* ou *descartar site 3*
• *status*: situação do sistema

Os comandos valem aqui e também no grupo da Agenda; as respostas com listas e detalhes chegam aqui, na conversa direta.
Também dá para escrever do seu jeito, por exemplo: "pode publicar o 12" ou "o rodeio foi adiado para o dia 20".
Você também pode mandar um evento aqui mesmo (texto, áudio, cartaz, PDF ou link): ele entra como pedido e passa pela aprovação.`;
