// Comandos dos operadores (conversa direta com o número da Agenda).
// Comandos escritos no formato combinado são executados direto, sem o Claude;
// mensagens livres ("pode publicar o 12") passam pelo Claude, que as traduz
// para um destes comandos.

import fs from 'node:fs';
import { config } from './config.js';
import { log } from './registro.js';
import { estadoWhatsapp } from './whatsapp.js';
import { interpretarOperador, editarEvento, modificarSite, novaPasta } from './interprete.js';
import { AJUDA_OPERADOR, dataCurta, quando } from './textos.js';
import { normalizar, problemas, estaPorVir, comparar } from '../../ferramentas/lib/eventos.mjs';
import { contemSegredo } from './seguranca.js';
import { comTraducoes, invalidarTraducoes } from './traducoes.js';
import { hojeNoFuso } from '../../ferramentas/lib/datas.mjs';

export function simplificar(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[*_~]/g, '')
    .trim();
}

const ESPERA_ALTERACAO_MS = 15 * 60 * 1000;

const PADROES = [
  [/^(?:aprovar|aprova|aprovado|publicar|publica|ok)\s+#?(\d+)\s*$/i, (m) => ({ acao: 'aprovar', numero: +m[1] })],
  [/^(?:rejeitar|rejeita|recusar|recusa)\s+#?(\d+)\s*(.*)$/is, (m) => ({ acao: 'rejeitar', numero: +m[1], motivo: m[2].trim() || null })],
  [/^editar\s+#?(\d+)\s+(.+)$/is, (m) => ({ acao: 'editar', numero: +m[1], instrucao: m[2].trim() })],
  [/^ver\s+#?(\d+)\s*$/i, (m) => ({ acao: 'ver', numero: +m[1] })],
  [/^pendentes?\s*$/i, () => ({ acao: 'pendentes' })],
  [/^(?:eventos|proximos|lista)\s*$/i, () => ({ acao: 'eventos' })],
  [/^(?:alterar|altera|mudar|muda|editar|edita|corrigir|corrige|atualizar|atualiza)\s+(?:(?:os\s+)?dados\s+)?(?:o\s+|do\s+)?evento\s+(?:n[oº°.]*\s*)?#?(\d+)\s*[:,.-]?\s*(.*)$/is, (m) => ({ acao: 'alterar_evento', numero: +m[1], instrucao: m[2].trim() || null })],
  [/^cancelar\s+evento\s+#?(\d+)\s*(.*)$/is, (m) => ({ acao: 'cancelar_evento', numero: +m[1], motivo: m[2].trim() || null })],
  [/^adiar\s+evento\s+#?(\d+)\s*(.*)$/is, (m) => ({ acao: 'adiar_evento', numero: +m[1], motivo: m[2].trim() || null })],
  [/^destacar\s+evento\s+#?(\d+)\s*$/i, (m) => ({ acao: 'destacar_evento', numero: +m[1] })],
  [/^remover\s+evento\s+#?(\d+)\s*$/i, (m) => ({ acao: 'remover_evento', numero: +m[1] })],
  [/^confirmar\s+site\s+#?(\d+)\s*$/i, (m) => ({ acao: 'confirmar_modificacao', numero: +m[1] })],
  [/^descartar\s+site\s+#?(\d+)\s*$/i, (m) => ({ acao: 'descartar_modificacao', numero: +m[1] })],
  [/^site\s*[:,-]?\s+(.{5,})$/is, (m) => ({ acao: 'modificar_site', instrucao: m[1].trim() })],
  [/^status\s*$/i, () => ({ acao: 'status' })],
  [/^(?:ajuda|menu|comandos|help|\?)\s*$/i, () => ({ acao: 'ajuda' })],
];

// Cortesias no começo ("Quero alterar evento 14", "por favor, aprovar 12").
const PREFIXO = /^(?:(?:eu\s+)?(?:quero|queria|gostaria\s+de|preciso|precisamos|vou|vamos|pode|podes|poderia|favor|por\s+favor)[\s,:]+)+/i;

export function analisarComando(texto) {
  const t = simplificar(texto).replace(PREFIXO, '');
  for (const [re, montar] of PADROES) {
    const m = re.exec(t);
    if (m) {
      // Motivos e instruções voltam com os acentos originais.
      const r = montar(m);
      const original = String(texto || '').replace(/[*_~]/g, '').trim();
      for (const campo of ['motivo', 'instrucao']) {
        if (r[campo]) r[campo] = original.slice(original.length - r[campo].length).trim();
      }
      return r;
    }
  }
  return null;
}

export class ComandosOperador {
  constructor(agente) {
    this.agente = agente;
    // "Quero alterar evento 14" sem dizer o quê: a próxima mensagem do mesmo
    // operador, no mesmo chat (conversa direta ou grupo), é a instrução.
    this.aguardando = new Map();
  }

  chaveEspera(op, chat) {
    return `${chat || op.whatsapp}|${op.whatsapp}`;
  }

  esperaDe(op, chat) {
    const chave = this.chaveEspera(op, chat);
    const e = this.aguardando.get(chave);
    if (e && e.ate < Date.now()) this.aguardando.delete(chave);
    return e && e.ate >= Date.now() ? e : null;
  }

  get site() {
    return this.agente.site;
  }

  get armazem() {
    return this.agente.armazem;
  }

  /** Comando no formato combinado, ou resposta a "o que você quer mudar?". */
  ehComando(texto, op = null, chat = null) {
    if (analisarComando(texto)) return true;
    return Boolean(op && String(texto || '').trim() && this.esperaDe(op, chat));
  }

  responder(op, texto) {
    return this.agente.enviar(op.whatsapp, texto);
  }

  async executar(op, msg) {
    const comando = analisarComando(msg.texto);
    const espera = this.esperaDe(op, msg.chat);
    this.aguardando.delete(this.chaveEspera(op, msg.chat));
    if (comando) return this.rodar(op, comando, false, msg);
    if (espera) {
      const instrucao = String(msg.texto || '').replace(/[*_~]/g, '').trim();
      if (/^(?:deixa|deixa pra la|esquece|desisto|nada|cancela|cancelar|nao)\.?$/i.test(simplificar(instrucao))) {
        return this.responder(op, `Tudo bem, o evento ${espera.codigo} ficou como estava.`);
      }
      return this.rodar(op, { acao: 'alterar_evento', numero: espera.codigo, instrucao }, false, msg);
    }
    return this.executarLivre(op, [msg]);
  }

  /** Mensagem livre de operador: o Claude traduz para um comando. */
  async executarLivre(op, msgs) {
    const texto = msgs.map((m) => m.texto).filter(Boolean).join('\n');
    if (!texto) return this.responder(op, 'Não entendi. Mande *ajuda* para ver os comandos.');
    try {
      const comando = await interpretarOperador({
        texto,
        citado: msgs[0].citadoTexto,
        pendentes: this.armazem.pendentes().map((p) => ({ numero: p.numero, resumo: `${p.evento.titulo} (${dataCurta(p.evento.data_inicio)})` })),
        eventos: this.proximos().map((e) => ({ codigo: e.codigo, data_inicio: e.data_inicio, titulo: e.titulo })),
        modificacoes: this.armazem.dados.modificacoes.filter((m) => m.estado === 'pronta'),
        pasta: novaPasta(`operador-${Date.now()}`),
      });
      log.info(`operador ${op.nome}: "${texto.slice(0, 80)}" => ${comando.acao}`);
      return this.rodar(op, comando, true, msgs[0]);
    } catch (e) {
      return this.responder(op, `Não consegui entender agora (${e.message}). Tente um comando direto, por exemplo *aprovar 12*, ou mande *ajuda*.`);
    }
  }

  async rodar(op, c, interpretado = false, msg = null) {
    const acoes = {
      aprovar: () => this.aprovar(op, c.numero),
      rejeitar: () => this.rejeitar(op, c.numero, c.motivo),
      editar: () => this.editar(op, c.numero, c.instrucao),
      ver: () => this.ver(op, c.numero),
      pendentes: () => this.pendentes(op),
      eventos: () => this.eventos(op),
      alterar_evento: () => this.alterarEvento(op, c.numero, c.instrucao, msg),
      cancelar_evento: () => this.situacao(op, c.numero, 'cancelado', c.motivo),
      adiar_evento: () => this.situacao(op, c.numero, 'adiado', c.motivo),
      destacar_evento: () => this.destacar(op, c.numero),
      remover_evento: () => (interpretado ? this.responder(op, `Para remover, confirme mandando exatamente: *remover evento ${c.numero}*`) : this.remover(op, c.numero)),
      modificar_site: () => this.agente.filaSite.adicionar(() => this.modificar(op, c.instrucao)),
      confirmar_modificacao: () => this.agente.filaSite.adicionar(() => this.confirmarModificacao(op, c.numero)),
      descartar_modificacao: () => this.descartarModificacao(op, c.numero),
      status: () => this.status(op),
      ajuda: () => this.responder(op, AJUDA_OPERADOR),
      responder: () => this.responder(op, c.resposta || 'Não entendi. Mande *ajuda* para ver os comandos.'),
      nada: () => (c.resposta ? this.responder(op, c.resposta) : null),
    };
    if (contemSegredo(c)) return this.responder(op, '⚠️ Resposta bloqueada: continha algo com formato de credencial.');
    const executar = acoes[c.acao];
    if (!executar) return this.responder(op, 'Não entendi. Mande *ajuda* para ver os comandos.');
    try {
      return await executar();
    } catch (e) {
      log.erro(`comando ${c.acao} de ${op.nome}`, e);
      return this.responder(op, `⚠️ Não consegui concluir (${c.acao}): ${e.message}`);
    }
  }

  // ------------------------------------------------------------ pedidos

  pedidoOuAviso(op, numero) {
    const p = this.armazem.pedido(numero);
    if (!p) {
      this.responder(op, `Não encontrei o pedido nº ${numero}. Mande *pendentes* para ver a lista.`);
      return null;
    }
    return p;
  }

  async aprovar(op, numero) {
    const p = this.pedidoOuAviso(op, numero);
    if (!p) return null;
    if (p.estado === 'publicado') return this.responder(op, `O pedido nº ${numero} já foi publicado.`);
    if (p.estado === 'rejeitado') return this.responder(op, `O pedido nº ${numero} foi rejeitado antes. Para publicar mesmo assim, peça a quem enviou que mande de novo.`);
    const faltas = problemas(normalizar(p.evento), this.site.categorias());
    if (faltas.length) return this.responder(op, `O pedido nº ${numero} ainda não pode ser publicado: ${faltas.join('; ')}.\nCorrija com *editar ${numero} ...* e aprove de novo.`);
    await this.responder(op, `Publicando o pedido nº ${numero}...`);
    const { enviado } = await this.agente.publicarPedido(p, op);
    const publicado = this.armazem.pedido(numero);
    if (config.modo !== 'real') {
      await this.agente.anunciarPublicacao(publicado, op.nome, 'Modo teste: gravado só na cópia local, sem enviar ao GitHub.');
      return null;
    }
    // Modo real: commit e push feitos; o aviso com o link (grupo e operadores)
    // sai quando a página responder no GitHub Pages.
    const envio = enviado ? 'Enviado ao GitHub.' : 'O envio ao GitHub falhou e será repetido automaticamente.';
    await this.responder(op, `${envio} Aviso no grupo e aqui com o link assim que a página do pedido nº ${numero} estiver no ar.`);
    this.agente.aguardarPublicacao(publicado, op);
    return null;
  }

  async rejeitar(op, numero, motivo) {
    const p = this.pedidoOuAviso(op, numero);
    if (!p) return null;
    if (p.estado === 'publicado') return this.responder(op, `O pedido nº ${numero} já foi publicado. Para tirar do site: *remover evento ${p.codigo}*.`);
    this.armazem.atualizar(p, { estado: 'rejeitado', motivo: motivo || null }, { quem: op.nome, acao: 'rejeitado', detalhe: motivo });
    await this.agente.descartarPrevia(p).catch((e) => this.agente.alertarErro(`remoção da prévia do pedido nº ${numero}`, e));
    await this.agente.avisarOperadores(`❌ Pedido nº ${numero} ("${p.evento.titulo}") rejeitado por ${op.nome}${motivo ? `: ${motivo}` : '.'}`);
    if (!this.agente.operadorDe(p.origem.autor)) {
      await this.agente.responderAutor(p.origem, `Olá! O pedido nº ${numero} ("${p.evento.titulo}") não foi publicado na Agenda${motivo ? `: ${motivo}` : '.'}\nSe quiser, mande as informações de novo com os ajustes.`);
    }
    return null;
  }

  async editar(op, numero, instrucao) {
    const p = this.pedidoOuAviso(op, numero);
    if (!p) return null;
    if (!['aguardando_aprovacao', 'aguardando_autor'].includes(p.estado)) return this.responder(op, `O pedido nº ${numero} não está mais em aberto (${p.estado}).`);
    const r = await editarEvento({ evento: p.evento, instrucao, categorias: this.site.categorias(), pasta: novaPasta(`editar-${numero}`) });
    if (contemSegredo(r)) throw new Error('a edição continha algo com formato de credencial e foi descartada');
    const evento = comTraducoes(normalizar({ ...p.evento, ...r.evento, traducoes: r.evento.traducoes || null, id: p.evento.id }));
    const faltas = problemas(evento, this.site.categorias());
    this.armazem.atualizar(p, { evento, problemas: faltas, estado: 'aguardando_aprovacao' }, { quem: op.nome, acao: 'editado', detalhe: instrucao });
    await this.responder(op, `✏️ ${r.explicacao}\nAtualizando a prévia; mando o link assim que ela estiver no ar.`);
    return this.agente.prepararPrevia(p, { so: op.whatsapp });
  }

  ver(op, numero) {
    const p = this.pedidoOuAviso(op, numero);
    if (!p) return null;
    return this.agente.mostrarPedidoAosOperadores(p, { so: op.whatsapp }).then(() => this.responder(op, `Situação do pedido nº ${numero}: ${p.estado.replace(/_/g, ' ')}.`));
  }

  pendentes(op) {
    const lista = this.armazem.pendentes();
    const esperando = this.armazem.dados.pedidos.filter((p) => p.estado === 'aguardando_autor');
    if (!lista.length && !esperando.length) return this.responder(op, 'Nenhum pedido pendente. 🎉');
    const linhas = lista.map((p) => `• *#${p.numero}* ${p.evento.titulo} (${dataCurta(p.evento.data_inicio)})${p.tipo === 'alteracao' ? ' [alteração]' : ''}`);
    const extra = esperando.map((p) => `• #${p.numero} ${p.evento.titulo || '(sem nome)'}: aguardando resposta de quem enviou`);
    return this.responder(op, [`*Aguardando aprovação (${lista.length})*`, ...linhas, ...(extra.length ? ['', '*Aguardando quem enviou*', ...extra] : []), '', 'Use *ver N* para ver um pedido.'].join('\n'));
  }

  // ------------------------------------------------------------ eventos publicados

  proximos() {
    const hoje = hojeNoFuso();
    return this.site
      .lerEventos()
      .map(normalizar)
      .filter((ev) => estaPorVir(ev, hoje))
      .sort(comparar);
  }

  eventos(op) {
    const lista = this.proximos();
    if (!lista.length) return this.responder(op, 'Nenhum evento agendado no site.');
    const linhas = lista.slice(0, 60).map((ev) => `• *${ev.codigo}* ${dataCurta(ev.data_inicio)} ${ev.titulo}${ev.situacao !== 'confirmado' ? ` [${ev.situacao}]` : ''}${ev.destaque ? ' ⭐' : ''}`);
    return this.responder(op, [`*Próximos eventos (${lista.length})*`, ...linhas, '', 'O número em negrito é o código do evento.'].join('\n'));
  }

  async alterarEvento(op, codigo, instrucao, msg = null) {
    if (!instrucao) return this.perguntarAlteracao(op, codigo, msg);
    const r = await this.agente.mudarEvento(codigo, async (alvo, lista) => {
      const e = await editarEvento({ evento: alvo, instrucao, categorias: this.site.categorias(), pasta: novaPasta(`alterar-${codigo}`) });
      if (contemSegredo(e)) throw new Error('a alteração continha algo com formato de credencial e foi descartada');
      const novo = comTraducoes(normalizar({ ...alvo, ...e.evento, traducoes: e.evento.traducoes || null, id: alvo.id, codigo: alvo.codigo, atualizado_em: new Date().toISOString() }));
      const faltas = problemas(novo, this.site.categorias());
      if (faltas.length) throw new Error(`a alteração deixaria o evento inválido: ${faltas.join('; ')}`);
      return { lista: lista.map((x) => (x.id === alvo.id ? novo : x)), evento: novo, explicacao: e.explicacao };
    }, `Altera evento ${codigo} (pedido de ${op.nome}): ${instrucao.slice(0, 60)}`);
    await this.agente.avisarOperadores(`✏️ Evento ${codigo} alterado por ${op.nome}: ${r.explicacao}\n${this.agente.urlEvento(r.evento.id)}`);
  }

  /** Pergunta o que mudar, no mesmo chat do pedido (conversa direta ou grupo). */
  async perguntarAlteracao(op, codigo, msg) {
    const alvo = this.site.lerEventos().map(normalizar).find((x) => x.codigo === Number(codigo));
    if (!alvo) return this.responder(op, `Não há evento com o código ${codigo}. Veja a lista com *eventos*.`);
    const chat = (msg && msg.chat) || op.whatsapp;
    this.aguardando.set(this.chaveEspera(op, chat), { codigo: alvo.codigo, ate: Date.now() + ESPERA_ALTERACAO_MS });
    const texto = `✏️ O que você quer mudar no evento ${alvo.codigo} ("${alvo.titulo}", ${dataCurta(alvo.data_inicio)})?\nResponda com a mudança, por exemplo: *novo horário 20h* ou *novo local: Praça Nova*. Para desistir, mande *deixa*.`;
    const citar = msg && msg.chave ? { chave: msg.chave, texto: String(msg.texto || '').slice(0, 120) } : undefined;
    return this.agente.enviar(chat, texto, citar ? { citar } : {});
  }

  async situacao(op, codigo, situacao, motivo) {
    const r = await this.agente.mudarEvento(codigo, async (alvo, lista) => {
      // O motivo entra em português: a tradução antiga da observação deixa de valer.
      const novo = invalidarTraducoes(alvo, { ...alvo, situacao, observacao: motivo || alvo.observacao || null, atualizado_em: new Date().toISOString() });
      return { lista: lista.map((x) => (x.id === alvo.id ? novo : x)), evento: novo };
    }, `${situacao === 'cancelado' ? 'Cancela' : 'Adia'} evento ${codigo} (pedido de ${op.nome})`);
    await this.agente.avisarOperadores(`${situacao === 'cancelado' ? '🚫' : '⏳'} Evento ${codigo} ("${r.evento.titulo}") marcado como ${situacao} por ${op.nome}.\n${this.agente.urlEvento(r.evento.id)}`);
  }

  async destacar(op, codigo) {
    const r = await this.agente.mudarEvento(codigo, async (alvo, lista) => {
      const novo = { ...alvo, destaque: !alvo.destaque };
      return { lista: lista.map((x) => (x.id === alvo.id ? novo : x)), evento: novo };
    }, `Destaque do evento ${codigo} (pedido de ${op.nome})`);
    await this.responder(op, r.evento.destaque ? `⭐ Evento ${codigo} em destaque na página inicial.` : `Evento ${codigo} saiu dos destaques.`);
  }

  async remover(op, codigo) {
    const r = await this.agente.mudarEvento(codigo, async (alvo, lista) => {
      if (alvo.imagem) {
        for (const ext of ['.jpg', '.webp', '-640.webp']) fs.rmSync(this.site.caminho(`${alvo.imagem}${ext}`), { force: true });
      }
      return { lista: lista.filter((x) => x.id !== alvo.id), evento: alvo };
    }, `Remove evento ${codigo} (pedido de ${op.nome})`);
    await this.agente.avisarOperadores(`🗑️ Evento ${codigo} ("${r.evento.titulo}", ${quando(r.evento)}) removido do site por ${op.nome}.`);
  }

  // ------------------------------------------------------------ modificações do site

  async modificar(op, instrucao) {
    const m = this.armazem.novaModificacao({ estado: 'preparando', pedido: instrucao, operador: op.nome });
    await this.responder(op, `🛠️ Preparando a modificação nº ${m.numero} do site. Isso pode levar alguns minutos.`);
    try {
      const dir = await this.site.novaCopia(m.numero);
      const explicacao = await modificarSite({ instrucao, pasta: dir });
      const { fontes, tudo, patch } = await this.site.conferirCopia(dir);
      if (contemSegredo(patch) || contemSegredo(explicacao)) throw new Error('a mudança continha algo com formato de credencial e foi descartada');
      if (!tudo) {
        this.armazem.atualizar(m, { estado: 'descartada' });
        await this.site.descartarCopia(dir);
        return this.responder(op, `Nenhuma mudança foi feita na modificação nº ${m.numero}: ${explicacao}`);
      }
      Object.assign(m, { estado: 'pronta', dir, explicacao, resumo: fontes });
      this.armazem.salvar();
      const previa = `Prévia (nesta máquina): http://127.0.0.1:${process.env.ALEGRETE_PORTA_HOST || 8098}/previa/mod/${m.numero}/`;
      return this.responder(op, `🛠️ *Modificação nº ${m.numero} pronta*\n${explicacao}\n\nArquivos: ${fontes || tudo}\n${previa}\n\nPara publicar: *confirmar site ${m.numero}*. Para desistir: *descartar site ${m.numero}*.`);
    } catch (e) {
      this.armazem.atualizar(m, { estado: 'erro', erro: e.message });
      if (m.dir) await this.site.descartarCopia(m.dir);
      return this.responder(op, `⚠️ A modificação nº ${m.numero} não deu certo: ${e.message.slice(0, 500)}`);
    }
  }

  async confirmarModificacao(op, numero) {
    const m = this.armazem.modificacao(numero);
    if (!m || m.estado !== 'pronta') return this.responder(op, `Não há modificação nº ${numero} pronta para publicar.`);
    const r = await this.site.aplicarCopia(m.dir, `Modifica o site: ${m.pedido.slice(0, 70)} (por ${op.nome})`);
    this.armazem.atualizar(m, { estado: 'publicada', commit: r.commit });
    return this.agente.avisarOperadores(`🛠️ Modificação nº ${numero} do site publicada por ${op.nome}: ${m.explicacao}${config.modo === 'real' ? '' : '\n(Modo teste: só na cópia local.)'}`);
  }

  async descartarModificacao(op, numero) {
    const m = this.armazem.modificacao(numero);
    if (!m || m.estado !== 'pronta') return this.responder(op, `Não há modificação nº ${numero} pronta.`);
    await this.site.descartarCopia(m.dir);
    this.armazem.atualizar(m, { estado: 'descartada' });
    return this.responder(op, `Modificação nº ${numero} descartada.`);
  }

  // ------------------------------------------------------------ status

  status(op) {
    const d = this.armazem.dados;
    const linhas = [
      '*Situação da Agenda*',
      `Modo: ${config.modo === 'real' ? 'real (publica no GitHub)' : 'teste (eventos só na cópia local; prévias no GitHub Pages)'}`,
      `WhatsApp: ${estadoWhatsapp.situacao}`,
      `Pedidos aguardando aprovação: ${this.armazem.pendentes().length}`,
      `Eventos por vir no site: ${this.proximos().length}`,
      `Último envio ao GitHub: ${d.ultimoPush ? new Date(d.ultimoPush).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'nenhum'}`,
      d.pendentesPush ? '⚠️ Há mudanças esperando envio ao GitHub (nova tentativa automática).' : 'Envios ao GitHub em dia.',
      `Mensagens em processamento: ${this.agente.filaPedidos.tamanho + this.agente.agrupador.abertos()}`,
    ];
    return this.responder(op, linhas.join('\n'));
  }
}
