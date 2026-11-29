// Fluxo dos pedidos de divulgação:
//   mensagens do grupo -> pacote -> Claude monta o rascunho ->
//   (falta algo? pergunta a quem enviou) -> cartão para os operadores ->
//   aprovação -> publicação no site -> aviso a quem enviou e aos operadores.
// Nada é publicado sem a aprovação de um operador.

import fs from 'node:fs';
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
import { hojeNoFuso } from '../../ferramentas/lib/datas.mjs';

const MAX_TENTATIVAS = 6;
const RE_LINK = /https?:\/\/\S+/i;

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
      if (this.armazem.registrarEntrada(msg)) this.agrupador.adicionar(msg);
      return;
    }
    const op = this.operadorDe(msg.autor);
    if (op) {
      msg.operador = op.nome;
      if (!msg.anexo && this.operadorComandos && this.operadorComandos.ehComando(msg.texto)) {
        this.filaPedidos.adicionar(() => this.operadorComandos.executar(op, msg));
        return;
      }
      if (this.armazem.registrarEntrada(msg)) this.agrupador.adicionar(msg, 15000);
      return;
    }
    if (config.aceitarPrivado && this.armazem.registrarEntrada(msg)) this.agrupador.adicionar(msg);
  }

  // ------------------------------------------------------------ envio (respeita o modo de teste)

  async enviar(destino, texto, opcoes = {}) {
    try {
      if (opcoes.imagem && fs.existsSync(opcoes.imagem)) await this.wa.enviarImagem(destino, opcoes.imagem, texto);
      else await this.wa.enviarTexto(destino, texto, opcoes);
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
    const texto = msgs.map((m) => m.texto || '').join(' ').trim();
    return !msgs.some((m) => m.anexo) && !RE_LINK.test(texto) && texto.length < 25;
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
    if (!this.operadorDe(origem.autor)) {
      // Sem texto vindo do Claude (nem o título): antes da aprovação, só sai
      // ao grupo texto fixo do agente.
      await this.responderAutor(origem, `Obrigado! Recebemos ${tipo} (pedido nº ${pedido.numero}). A equipe da Agenda vai conferir e avisamos aqui quando for publicado.`);
    }
    await this.mostrarPedidoAosOperadores(pedido);
  }

  async mostrarPedidoAosOperadores(pedido, { so = null } = {}) {
    const texto = cartaoPedido(pedido, this.site.nomeCategoria(pedido.evento.categoria));
    if (so) return this.enviar(so, texto, { imagem: pedido.cartaz });
    return this.avisarOperadores(texto, { imagem: pedido.cartaz });
  }

  // ------------------------------------------------------------ publicação

  urlEvento(id) {
    return `${config.siteUrl}/eventos/${id}/`;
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
    }, `${pedido.tipo === 'alteracao' ? 'Altera' : 'Publica'} evento: ${pedido.evento.titulo} (pedido #${pedido.numero}, aprovado por ${operador.nome})`);
    this.armazem.atualizar(pedido, { estado: 'publicado', evento: publicado, codigo: publicado.codigo, commit: r.commit }, { quem: operador.nome, acao: 'aprovado e publicado' });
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
