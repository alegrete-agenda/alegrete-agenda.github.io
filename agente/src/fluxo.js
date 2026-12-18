// Fluxo dos pedidos de divulgação:
//   mensagens do grupo -> pacote -> Claude monta o rascunho ->
//   (falta algo? pergunta a quem enviou) -> prévia não listada no site
//   (previa/<token>/) -> quando ela está no ar, cartão com o link para os
//   operadores -> aprovação -> publicação no site -> aviso a quem enviou e
//   aos operadores. Nada é publicado sem a aprovação de um operador.

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { config, lerSetup } from './config.js';
import { log } from './registro.js';
import { Agrupador } from './agrupador.js';
import { prepararAnexos, converterCartaz } from './midia.js';
import { analisarPedido, novaPasta } from './interprete.js';
import { ErroClaude } from './claude.js';
import { mesmoNumero } from './numeros.js';
import { cartaoPedido, fichaEvento, perguntaPadrao } from './textos.js';
import { contemSegredo } from './seguranca.js';
import { normalizar, problemas, novoId, estaPorVir } from '../../ferramentas/lib/eventos.mjs';
import { comTraducoes } from './traducoes.js';
import { pedirIlustracao } from './ilustracao.js';
import { hojeNoFuso } from '../../ferramentas/lib/datas.mjs';

const MAX_TENTATIVAS = 6;
const RE_LINK = /https?:\/\/\S+/i;
export const AVISO_RECEBIDO = 'Recebemos sua mensagem e já estamos processando. Em instantes respondemos aqui.';

/** Conversa curta, sem anexo nem link: não é pedido de divulgação. */
function msgTrivial({ texto, anexo }) {
  const t = String(texto || '').trim();
  return !anexo && !RE_LINK.test(t) && t.length < 25;
}

// Indícios de divulgação de evento num texto do grupo: horário, data, dia da
// semana, mês ou palavra típica de evento. Sem nenhum deles, é conversa.
const RE_INDICIO_EVENTO = new RegExp(
  '(?<![\\p{L}\\d])(?:\\d{1,2}\\s*(?:h|hs|horas?)|\\d{1,2}[:h]\\d{2}|\\d{1,2}\\/\\d{1,2}|dia\\s+\\d{1,2}|hoje|amanhã|amanha|domingo|segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|feriado|janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|eventos?|shows?|festas?|feiras?|festivais|festival|encontros?|palestras?|cursos?|oficinas?|apresentaç(?:ão|ões)|espetáculos?|ingressos?|inscriç(?:ão|ões)|programação|exposiç(?:ão|ões)|torneios?|campeonatos?|missas?|cultos?|baile|rodeios?)(?![\\p{L}\\d])',
  'iu',
);
const TIPOS_DE_PUBLICACAO = new Set(['imagem', 'video', 'documento']);

/**
 * No grupo, só publicações de eventos contam (pedido do Operador): imagem,
 * vídeo, documento, link ou texto com indício de evento. Áudio e conversa
 * são descartados em silêncio.
 */
export function pareceEvento(msg) {
  if (msg.tipo === 'audio') return false;
  if (msg.anexo && TIPOS_DE_PUBLICACAO.has(msg.tipo)) return true;
  const t = String(msg.texto || '').trim();
  if (RE_LINK.test(t)) return true;
  return t.length >= 25 && RE_INDICIO_EVENTO.test(t);
}

/** Fila em série: uma tarefa de cada vez, na ordem de chegada. */
export class Fila {
  constructor() {
    this.cauda = Promise.resolve();
    this.tamanho = 0;
  }

  adicionar(tarefa) {
    this.tamanho += 1;
    const proxima = this.cauda.then(tarefa).finally(() => {
      this.tamanho -= 1;
    });
    this.cauda = proxima.catch(() => {});
    return proxima;
  }
}

export class Agente {
  constructor({ armazem, whatsapp, site }) {
    this.armazem = armazem;
    this.wa = whatsapp;
    this.site = site;
    this.filaPedidos = new Fila();
    this.filaSite = new Fila();
    this.agrupador = new Agrupador((msgs) => this.filaPedidos.adicionar(() => this.processarPacote(msgs)), config.janelaSegundos * 1000);
    this.setupCache = { mtime: 0, valor: null };
    this.operadorComandos = null; // ligado em index.js (operador.js)
  }

  // ------------------------------------------------------------ setup

  setup() {
    let mtime = 0;
    try {
      mtime = fs.statSync(config.arquivoSetup).mtimeMs;
    } catch {
      // Sem setup: nenhum grupo e nenhum operador.
    }
    if (!this.setupCache.valor || mtime !== this.setupCache.mtime) this.setupCache = { mtime, valor: lerSetup() };
    return this.setupCache.valor;
  }

  operadores() {
    return this.setup().operadores.filter((o) => o.ativo);
  }

  operadorDe(numero) {
    return this.operadores().find((o) => mesmoNumero(o.whatsapp, numero)) || null;
  }

  grupo(jid) {
    return this.setup().grupos.find((g) => g.jid === jid) || null;
  }

  // ------------------------------------------------------------ entrada

  iniciar() {
    this.wa.on('mensagem', (msg) => this.receber(msg));
    // Mensagens que chegaram antes de um reinício e ainda não foram processadas.
    for (const msg of this.armazem.dados.entrada) this.agrupador.adicionar(msg, 5000);
  }

  receber(msg) {
    if (msg.grupo) {
      const g = this.grupo(msg.chat);
      if (!g) return;
      msg.grupoNome = g.nome;
      // Operador também pode mandar comandos no grupo ("Quero alterar evento 14").
      const opGrupo = this.operadorDe(msg.autor);
      if (opGrupo && !msg.anexo && this.operadorComandos && this.operadorComandos.ehComando(msg.texto, opGrupo, msg.chat)) {
        msg.operador = opGrupo.nome;
        this.filaPedidos.adicionar(() => this.operadorComandos.executar(opGrupo, msg));
        return;
      }
      // Áudio no grupo é conversa: descartado em silêncio, sem análise.
      if (msg.tipo === 'audio') {
        log.info(`áudio de ${msg.autorNome || msg.autor} no grupo descartado (conversa)`);
        return;
      }
      if (this.armazem.registrarEntrada(msg)) {
        this.agrupador.adicionar(msg);
        this.avisarRecebimento(msg);
      }
      return;
    }
    const op = this.operadorDe(msg.autor);
    if (op) {
      msg.operador = op.nome;
      if (!msg.anexo && this.operadorComandos && this.operadorComandos.ehComando(msg.texto, op, msg.chat)) {
        this.filaPedidos.adicionar(() => this.operadorComandos.executar(op, msg));
        return;
      }
      if (this.armazem.registrarEntrada(msg)) this.agrupador.adicionar(msg, 15000);
      return;
    }
    if (config.aceitarPrivado && this.armazem.registrarEntrada(msg)) this.agrupador.adicionar(msg);
  }

  /**
   * Aviso imediato no grupo, antes da análise (que espera a pessoa terminar de
   * mandar e pode levar alguns minutos): uma vez por pacote, só quando a
   * mensagem parece um pedido (anexo, link ou texto longo), também para os
   * operadores. Texto fixo, sem nada vindo do Claude.
   */
  avisarRecebimento(msg) {
    if (!pareceEvento(msg) || !this.agrupador.marcarAviso(msg)) return;
    const origem = { chat: msg.chat, autor: msg.autor, autorNome: msg.autorNome, grupoNome: msg.grupoNome, citar: { chave: msg.chave, texto: (msg.texto || '').slice(0, 120) } };
    this.responderAutor(origem, AVISO_RECEBIDO).catch((e) => log.aviso('aviso de recebimento:', e.message));
  }

  // ------------------------------------------------------------ envio (respeita o modo de teste)

  async enviar(destino, texto, opcoes = {}) {
    try {
      if (opcoes.imagem && fs.existsSync(opcoes.imagem)) await this.wa.enviarImagem(destino, opcoes.imagem, texto);
      else await this.wa.enviarTexto(destino, texto, opcoes);
      // Registro do que sai nos grupos, para conferir depois se a resposta saiu.
      if (String(destino).endsWith('@g.us')) log.info(`enviado ao grupo ${destino}: "${String(texto).slice(0, 60)}"`);
      return true;
    } catch (e) {
      log.erro(`falha ao enviar para ${destino}:`, e.message);
      return false;
    }
  }

  /**
   * Mensagem para quem pediu (no grupo ou em conversa direta). No modo de
   * teste ela não sai: vai aos operadores, marcada, para conferência.
   */
  async responderAutor(origem, texto) {
    if (config.modo !== 'real' && !this.operadorDe(origem.autor)) {
      const onde = origem.grupoNome ? `grupo ${origem.grupoNome}` : `conversa com ${origem.autorNome || origem.autor}`;
      return this.avisarOperadores(`🧪 [modo teste] Esta mensagem iria para o ${onde}:\n\n${texto}`);
    }
    return this.enviar(origem.chat, texto, { citar: origem.citar });
  }

  async avisarOperadores(texto, { exceto = null, imagem = null } = {}) {
    for (const op of this.operadores()) {
      if (exceto && mesmoNumero(op.whatsapp, exceto)) continue;
      await this.enviar(op.whatsapp, texto, { imagem });
    }
  }

  async alertarErro(onde, erro) {
    log.erro(onde, erro);
    const hora = new Date(Date.now() - 3 * 3600000).toISOString().slice(11, 16);
    await this.avisarOperadores(`⚠️ Erro às ${hora} (${onde}): ${String(erro.message || erro).slice(0, 400)}\nO pedido continua guardado; se o problema persistir, confira ./run_docker.sh status.`);
  }

  // ------------------------------------------------------------ eventos do site

  eventosProximos() {
    const hoje = hojeNoFuso();
    try {
      return this.site.lerEventos().filter((ev) => estaPorVir(normalizar(ev), hoje));
    } catch {
      return [];
    }
  }

  // ------------------------------------------------------------ processamento de um pacote

  ehTrivial(msgs, aberto) {
    if (aberto) return false;
    // No grupo, pacote sem nenhuma publicação de evento é conversa.
    if (msgs[0].grupo) return !msgs.some(pareceEvento);
    const texto = msgs.map((m) => m.texto || '').join(' ').trim();
    return msgTrivial({ texto, anexo: msgs.some((m) => m.anexo) });
  }

  async processarPacote(msgs) {
    const ids = msgs.map((m) => m.id);
    const base = msgs[0];
    const aberto = this.armazem.pedidoAbertoDe(base.chat, base.autor);
    if (this.ehTrivial(msgs, aberto)) {
      if (base.operador) await this.operadorComandos.executarLivre(this.operadorDe(base.autor), msgs);
      this.armazem.retirarEntrada(ids);
      return;
    }
    try {
      await this.analisarEEncaminhar(msgs, aberto);
      this.armazem.retirarEntrada(ids);
    } catch (e) {
      await this.tratarFalha(msgs, ids, e);
    }
  }

  async tratarFalha(msgs, ids, e) {
    const tentativas = (msgs[0].tentativas || 0) + 1;
    if (e instanceof ErroClaude && e.passageiro && tentativas < MAX_TENTATIVAS) {
      log.aviso(`pedido adiado (tentativa ${tentativas}): ${e.message}`);
      for (const m of msgs) m.tentativas = tentativas;
      this.armazem.salvar();
      // unref: a espera não impede o processo de encerrar (as mensagens já
      // estão gravadas na entrada e voltam à fila no próximo início).
      setTimeout(() => msgs.forEach((m) => this.agrupador.adicionar(m, 1000)), 10 * 60000 * tentativas).unref();
      return;
    }
    this.armazem.retirarEntrada(ids);
    const quem = msgs[0].autorNome || msgs[0].autor;
    await this.alertarErro(`mensagens de ${quem}`, e);
  }

  async analisarEEncaminhar(msgs, aberto) {
    const base = msgs[0];
    const pasta = novaPasta(`pacote-${Date.now()}`);
    const anexos = await prepararAnexos(msgs, pasta);
    const categorias = this.site.categorias();
    const analise = await analisarPedido({
      mensagens: msgs,
      anexos,
      pasta,
      categorias,
      eventosProximos: this.eventosProximos(),
      anterior: aberto ? aberto.evento : null,
      autorNome: base.autorNome,
    });
    log.info(`pacote de ${base.autorNome || base.autor}: ${analise.tipo}`);
    if (contemSegredo(analise)) {
      // Defesa em profundidade: o Claude não alcança os segredos, mas se algo
      // com formato de credencial aparecer, o pedido para aqui (sem repetir o conteúdo).
      await this.alertarErro(`mensagens de ${base.autorNome || base.autor}`, new Error('pedido bloqueado: a análise continha algo com formato de credencial (possível tentativa de manipulação). Nada foi enviado ao grupo.'));
      return;
    }
    if (analise.tipo === 'nao_e_pedido' || !analise.evento) {
      if (base.operador) await this.operadorComandos.executarLivre(this.operadorDe(base.autor), msgs);
      return;
    }
    const origem = aberto
      ? aberto.origem
      : {
          chat: base.chat,
          autor: base.autor,
          autorNome: base.autorNome,
          grupoNome: base.grupoNome || null,
          citar: { chave: base.chave, texto: (base.texto || '').slice(0, 120) },
        };
    const rascunho = this.montarRascunho(analise);
    const cartaz = this.guardarCartaz(analise.cartaz, anexos.candidatas, aberto);
    const dados = { evento: rascunho.evento, tipo: rascunho.tipo, analise, cartaz, problemas: rascunho.problemas };
    const faltaEssencial = analise.faltando.some((f) => f !== 'horario') && !base.operador;
    if (faltaEssencial) {
      await this.pedirComplemento(aberto, origem, dados, perguntaPadrao(analise.faltando), msgs);
      return;
    }
    await this.encaminharAprovacao(aberto, origem, dados, msgs);
  }

  montarRascunho(analise) {
    const existentes = this.site.lerEventos();
    let tipo = 'novo';
    let evento = comTraducoes(normalizar({ ...analise.evento }));
    const alvo = analise.tipo === 'alteracao' ? existentes.find((ev) => ev.id === analise.evento_existente_id) : null;
    if (alvo) {
      tipo = 'alteracao';
      // As traduções vêm só da análise nova: as do evento publicado descrevem o texto antigo.
      evento = comTraducoes(normalizar({ ...alvo, ...analise.evento, traducoes: analise.evento.traducoes || null, id: alvo.id, codigo: alvo.codigo, publicado_em: alvo.publicado_em, imagem: alvo.imagem, imagem_largura: alvo.imagem_largura, imagem_altura: alvo.imagem_altura, destaque: alvo.destaque }));
    } else {
      const ids = new Set(existentes.map((ev) => ev.id));
      // Sempre recalculado: o rascunho incompleto pode ter nascido sem data.
      evento.id = novoId(evento, ids);
    }
    return { tipo, evento, problemas: problemas(evento, this.site.categorias()) };
  }

  /** Copia o cartaz escolhido para fora da pasta temporária (ela é apagada depois). */
  guardarCartaz(nome, candidatas, aberto) {
    const escolhida = candidatas.find((c) => c.origem === nome) || null;
    if (!escolhida) return aberto ? aberto.cartaz || null : null;
    const destino = path.join(config.dirMidia, 'cartazes', `${Date.now()}${path.extname(escolhida.arquivo) || '.jpg'}`);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.copyFileSync(escolhida.arquivo, destino);
    return destino;
  }

  async pedirComplemento(aberto, origem, dados, pergunta, msgs) {
    const registro = { quem: origem.autorNome || origem.autor, acao: 'mensagens', detalhe: msgs.length };
    const pedido = aberto
      ? this.armazem.atualizar(aberto, { ...dados, pergunta }, registro)
      : this.armazem.novoPedido({ estado: 'aguardando_autor', origem, ...dados, pergunta, historico: [registro] });
    await this.responderAutor(origem, `${pergunta}\n\n(Pedido nº ${pedido.numero}. Pode responder aqui mesmo.)`);
  }

  async encaminharAprovacao(aberto, origem, dados, msgs) {
    const registro = { quem: origem.autorNome || origem.autor, acao: 'enviado para aprovação', detalhe: msgs.length };
    const pedido = aberto
      ? this.armazem.atualizar(aberto, { ...dados, estado: 'aguardando_aprovacao', pergunta: null }, registro)
      : this.armazem.novoPedido({ estado: 'aguardando_aprovacao', origem, ...dados, historico: [registro] });
    const tipo = pedido.tipo === 'alteracao' ? 'a alteração do evento' : 'o seu evento';
    // Também quando quem posta é operador: a resposta no grupo confirma que o
    // pedido entrou. Sem texto vindo do Claude (nem o título): antes da
    // aprovação, só sai ao grupo texto fixo do agente.
    await this.responderAutor(origem, `Obrigado! Recebemos ${tipo} (pedido nº ${pedido.numero}). A equipe da Agenda vai conferir e avisamos aqui quando for publicado.`);
    await this.prepararPrevia(pedido);
  }

  async mostrarPedidoAosOperadores(pedido, { so = null } = {}) {
    let texto = cartaoPedido(pedido, this.site.nomeCategoria(pedido.evento.categoria));
    const previa = pedido.previa;
    if (previa && previa.no_ar) texto += `\n\n🔎 Prévia (não listada, só com este link):\n${previa.url}`;
    else if (previa) texto += '\n\n⏳ A prévia ainda está entrando no ar.';
    if (so) return this.enviar(so, texto, { imagem: pedido.cartaz });
    return this.avisarOperadores(texto, { imagem: pedido.cartaz });
  }

  // ------------------------------------------------------------ prévia

  /** Sempre no GitHub Pages, também no modo teste: os operadores abrem pelo celular. */
  urlPrevia(token) {
    return `${config.siteUrl}/previa/${token}/`;
  }

  /**
   * Grava a prévia não listada do pedido (nova ou atualizada) e publica. O
   * aviso aos operadores só sai quando ela estiver de fato no ar
   * (conferirPrevias). `so`: só um operador recebe (edição); `antes`: texto
   * que vai junto, antes do cartão.
   */
  async prepararPrevia(pedido, { so = null, antes = null } = {}) {
    const token = (pedido.previa && pedido.previa.token) || crypto.randomBytes(16).toString('hex');
    const revisao = `${pedido.numero}-${Date.now().toString(36)}`;
    const previa = { token, revisao, url: this.urlPrevia(token), no_ar: false, aviso_pendente: true, so, antes, desde: new Date().toISOString(), atraso_avisado: false, erro: null };
    this.armazem.atualizar(pedido, { previa });
    try {
      await this.site.publicarPrevia(
        { token, numero: pedido.numero, revisao, evento: pedido.evento, cartaz: pedido.cartaz, whatsapp: config.whatsappNumero },
        converterCartaz,
        `Prévia do pedido #${pedido.numero}: ${pedido.evento.titulo || 'sem título'}`,
      );
    } catch (e) {
      // Fica marcada para nova tentativa no próximo ciclo do agendador.
      this.armazem.atualizar(pedido, { previa: { ...previa, erro: e.message } });
      await this.alertarErro(`prévia do pedido nº ${pedido.numero}`, e);
      return;
    }
    this.vigiarPrevia(pedido.numero);
  }

  /** A prévia já responde com a revisão atual no GitHub Pages? ('local': só nos testes automáticos) */
  async previaNoAr(previa) {
    if (config.previaConfere === 'local') {
      const arquivo = this.site.caminho('previa', previa.token, 'index.html');
      return fs.existsSync(arquivo) && fs.readFileSync(arquivo, 'utf8').includes(`content="${previa.revisao}"`);
    }
    try {
      const r = await fetch(`${previa.url}?v=${encodeURIComponent(previa.revisao)}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
      return r.ok && (await r.text()).includes(`content="${previa.revisao}"`);
    } catch {
      return false;
    }
  }

  /** Confere de tempos em tempos, por alguns minutos, até a prévia entrar no ar. */
  vigiarPrevia(numero) {
    let tentativas = 0;
    const passo = async () => {
      tentativas += 1;
      const p = this.armazem.pedido(numero);
      if (!p || !p.previa || !p.previa.aviso_pendente) return;
      await this.conferirPrevia(p).catch((e) => log.aviso(`prévia ${numero}:`, e.message));
      const ainda = this.armazem.pedido(numero);
      if (ainda && ainda.previa && ainda.previa.aviso_pendente && tentativas < config.previaTentativas) setTimeout(passo, config.previaIntervaloMs).unref();
    };
    setTimeout(passo, Math.min(config.previaIntervaloMs, 2000)).unref();
  }

  /** Uma conferência: se a prévia está no ar, avisa (uma vez só); se demora demais, alerta. */
  async conferirPrevia(pedido) {
    const previa = pedido.previa;
    if (!previa || !previa.aviso_pendente || pedido.estado !== 'aguardando_aprovacao') return false;
    if (previa.erro) {
      await this.prepararPrevia(pedido, { so: previa.so, antes: previa.antes });
      return false;
    }
    if (!(await this.previaNoAr(previa))) {
      const minutos = (Date.now() - new Date(previa.desde).getTime()) / 60000;
      if (minutos >= config.previaAtrasoMinutos && !previa.atraso_avisado) {
        this.armazem.atualizar(pedido, { previa: { ...previa, atraso_avisado: true } });
        await this.avisarOperadores(`⏳ A prévia do pedido nº ${pedido.numero} ainda não apareceu no site depois de ${Math.round(minutos)} min. O aviso com o link sai assim que ela entrar no ar; se demorar mais, confira o GitHub Pages e ./run_docker.sh status.`);
      }
      return false;
    }
    // Releitura depois da espera: outra conferência pode ter avisado antes.
    const atual = this.armazem.pedido(pedido.numero);
    if (!atual.previa || !atual.previa.aviso_pendente || atual.previa.revisao !== previa.revisao) return false;
    this.armazem.atualizar(atual, { previa: { ...atual.previa, no_ar: true, aviso_pendente: false } });
    if (previa.antes) {
      if (previa.so) await this.enviar(previa.so, previa.antes);
      else await this.avisarOperadores(previa.antes);
    }
    await this.mostrarPedidoAosOperadores(atual, { so: previa.so });
    return true;
  }

  /** Pedidos com aviso de prévia pendente (chamado pelo agendador; sobrevive a reinícios). */
  async conferirPrevias() {
    for (const p of this.armazem.dados.pedidos.filter((x) => x.previa && x.previa.aviso_pendente && x.estado === 'aguardando_aprovacao')) {
      await this.conferirPrevia(p);
    }
  }

  /** Pedido rejeitado: a prévia sai do site. */
  async descartarPrevia(pedido) {
    if (!pedido.previa) return;
    await this.site.descartarPrevia(pedido.previa.token, `Remove a prévia do pedido #${pedido.numero}`);
    this.armazem.atualizar(pedido, { previa: { ...pedido.previa, no_ar: false, aviso_pendente: false, removida: true } });
  }

  // ------------------------------------------------------------ publicação

  urlEvento(id) {
    return `${config.siteUrl}/eventos/${id}/`;
  }

  /**
   * A versão publicada da página do evento já responde no GitHub Pages? O
   * Pages serve os arquivos como estão: a página no ar é igual à gerada aqui.
   * ('local': só nos testes automáticos.)
   */
  async publicacaoNoAr(id) {
    const arquivo = this.site.caminho('eventos', id, 'index.html');
    if (!fs.existsSync(arquivo)) return false;
    if (config.previaConfere === 'local') return true;
    try {
      const r = await fetch(`${this.urlEvento(id)}?v=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
      return r.ok && (await r.text()) === fs.readFileSync(arquivo, 'utf8');
    } catch {
      return false;
    }
  }

  /**
   * Modo real: o aviso de publicado (grupo e operadores, com o link) só sai
   * quando a página está no ar. Fica gravado no pedido e sobrevive a
   * reinícios (conferirPublicacoes, chamado pelo agendador).
   */
  aguardarPublicacao(pedido, operador) {
    this.armazem.atualizar(pedido, { publicacao: { pendente: true, operador: operador.nome, desde: new Date().toISOString(), atraso_avisado: false } });
    let tentativas = 0;
    const passo = async () => {
      tentativas += 1;
      await this.conferirPublicacao(this.armazem.pedido(pedido.numero)).catch((e) => log.aviso(`publicação ${pedido.numero}:`, e.message));
      const p = this.armazem.pedido(pedido.numero);
      if (p && p.publicacao && p.publicacao.pendente && tentativas < config.previaTentativas) setTimeout(passo, config.previaIntervaloMs).unref();
    };
    setTimeout(passo, Math.min(config.previaIntervaloMs, 2000)).unref();
  }

  async conferirPublicacao(pedido) {
    const pub = pedido && pedido.publicacao;
    if (!pub || !pub.pendente || !pedido.evento) return false;
    if (!(await this.publicacaoNoAr(pedido.evento.id))) {
      const minutos = (Date.now() - new Date(pub.desde).getTime()) / 60000;
      if (minutos >= config.previaAtrasoMinutos && !pub.atraso_avisado) {
        this.armazem.atualizar(pedido, { publicacao: { ...pub, atraso_avisado: true } });
        await this.avisarOperadores(`⏳ O evento do pedido nº ${pedido.numero} ainda não apareceu no site depois de ${Math.round(minutos)} min. O aviso com o link sai assim que ele entrar no ar; se demorar mais, confira o GitHub Pages e ./run_docker.sh status.`);
      }
      return false;
    }
    const atual = this.armazem.pedido(pedido.numero);
    if (!atual.publicacao || !atual.publicacao.pendente) return false;
    this.armazem.atualizar(atual, { publicacao: { ...atual.publicacao, pendente: false, no_ar_em: new Date().toISOString() } });
    await this.anunciarPublicacao(atual, atual.publicacao.operador, 'Já está no ar no site.');
    return true;
  }

  async conferirPublicacoes() {
    for (const p of this.armazem.dados.pedidos.filter((x) => x.publicacao && x.publicacao.pendente)) {
      await this.conferirPublicacao(p);
    }
  }

  /** Aviso de publicado aos operadores e a quem enviou (no grupo, também se for operador). */
  async anunciarPublicacao(pedido, operadorNome, situacao) {
    const evento = pedido.evento;
    const url = this.urlEvento(evento.id);
    await this.avisarOperadores(`✅ Pedido nº ${pedido.numero} aprovado por ${operadorNome} e publicado (código do evento: ${evento.codigo}).\n${url}\n${situacao}`);
    const txt = pedido.tipo === 'alteracao' ? 'A alteração do evento' : 'Seu evento';
    await this.responderAutor(pedido.origem, `✅ ${txt} "${evento.titulo}" foi aprovado e já está na Agenda Alegrete:\n${url}\n\nCompartilhe o link! Se algo mudar, é só avisar aqui.`);
  }

  /** Publica um pedido aprovado. Devolve o evento publicado. */
  async publicarPedido(pedido, operador) {
    const agora = new Date().toISOString();
    let publicado = null;
    const r = await this.site.alterarEventos(async (eventos) => {
      const ev = comTraducoes({ ...pedido.evento });
      // Evento novo: o identificador (e a URL) sai dos dados finais, já
      // corrigidos pelos operadores; alteração mantém a URL publicada.
      if (pedido.tipo !== 'alteracao') ev.id = novoId(ev, new Set(eventos.map((x) => x.id)));
      const anterior = pedido.tipo === 'alteracao' ? eventos.find((x) => x.id === ev.id) : null;
      ev.codigo = anterior && anterior.codigo ? anterior.codigo : Math.max(0, ...eventos.map((x) => x.codigo || 0)) + 1;
      ev.publicado_em = anterior && anterior.publicado_em ? anterior.publicado_em : agora;
      ev.atualizado_em = agora;
      if (pedido.cartaz && fs.existsSync(pedido.cartaz)) {
        const dim = await converterCartaz(pedido.cartaz, this.site.caminho('img', 'eventos', ev.id));
        Object.assign(ev, { imagem: `img/eventos/${ev.id}`, imagem_largura: dim.largura, imagem_altura: dim.altura });
      }
      publicado = ev;
      return anterior ? eventos.map((x) => (x.id === ev.id ? ev : x)) : [...eventos, ev];
    }, `${pedido.tipo === 'alteracao' ? 'Altera' : 'Publica'} evento: ${pedido.evento.titulo} (pedido #${pedido.numero}, aprovado por ${operador.nome})`, { tirarPrevia: pedido.previa ? pedido.previa.token : null });
    const previa = pedido.previa ? { ...pedido.previa, no_ar: false, aviso_pendente: false, removida: true } : null;
    this.armazem.atualizar(pedido, { estado: 'publicado', evento: publicado, codigo: publicado.codigo, commit: r.commit, previa }, { quem: operador.nome, acao: 'aprovado e publicado' });
    // Sem cartaz: a fila do hospedeiro gera a ilustração e a publica depois.
    if (pedido.tipo !== 'alteracao' && pedido.analise) {
      try {
        if (pedirIlustracao(publicado, pedido.analise.ilustracao)) log.info(`ilustração por IA pedida para ${publicado.id}`);
      } catch (e) {
        log.aviso('pedido de ilustração não gravado:', e.message);
      }
    }
    return { evento: publicado, enviado: r.enviado };
  }

  /** Aplica uma mudança direta de operador num evento publicado. */
  async mudarEvento(codigo, mudar, mensagem) {
    let resultado = null;
    const r = await this.site.alterarEventos(async (eventos) => {
      const alvo = eventos.find((x) => x.codigo === Number(codigo));
      if (!alvo) throw new Error(`não há evento com o código ${codigo} (veja a lista com *eventos*)`);
      resultado = await mudar(alvo, eventos);
      return resultado.lista;
    }, mensagem);
    return { ...resultado, ...r };
  }

  fichaDe(ev) {
    return fichaEvento(ev, this.site.nomeCategoria(ev.categoria));
  }
}
