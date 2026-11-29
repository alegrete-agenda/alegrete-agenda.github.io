// Estado do agente num único JSON (pedidos, mensagens ainda não agrupadas,
// mapa de identificadores do WhatsApp). Cada gravação é atômica (.part e
// rename) e guarda a cópia anterior: queda de energia nunca corrompe o estado.

import fs from 'node:fs';
import path from 'node:path';

const VAZIO = {
  versao: 1,
  proximoPedido: 1,
  proximaModificacao: 1,
  pedidos: [],
  modificacoes: [],
  entrada: [],
  lids: {},
  ultimaGeracao: null,
  ultimoPush: null,
  pendentesPush: false,
};

export class Armazem {
  constructor(arquivo) {
    this.arquivo = arquivo;
    this.dados = this.#ler();
  }

  #ler() {
    for (const candidato of [this.arquivo, `${this.arquivo}.bak`]) {
      try {
        const dados = JSON.parse(fs.readFileSync(candidato, 'utf8'));
        return { ...structuredClone(VAZIO), ...dados };
      } catch {
        // Tenta a cópia anterior; se nenhuma servir, começa vazio.
      }
    }
    return structuredClone(VAZIO);
  }

  salvar() {
    fs.mkdirSync(path.dirname(this.arquivo), { recursive: true });
    const parcial = `${this.arquivo}.part`;
    fs.writeFileSync(parcial, JSON.stringify(this.dados, null, 1));
    if (fs.existsSync(this.arquivo)) fs.copyFileSync(this.arquivo, `${this.arquivo}.bak`);
    fs.renameSync(parcial, this.arquivo);
  }

  // ------------------------------------------------------------ pedidos

  novoPedido(campos) {
    const agora = new Date().toISOString();
    const pedido = {
      numero: this.dados.proximoPedido,
      criado_em: agora,
      atualizado_em: agora,
      historico: [],
      ...campos,
    };
    this.dados.proximoPedido += 1;
    this.dados.pedidos.push(pedido);
    this.salvar();
    return pedido;
  }

  pedido(numero) {
    return this.dados.pedidos.find((p) => p.numero === Number(numero)) || null;
  }

  atualizar(pedido, mudancas, registro = null) {
    Object.assign(pedido, mudancas, { atualizado_em: new Date().toISOString() });
    if (registro) pedido.historico.push({ quando: pedido.atualizado_em, ...registro });
    this.salvar();
    return pedido;
  }

  pendentes() {
    return this.dados.pedidos.filter((p) => p.estado === 'aguardando_aprovacao');
  }

  /** Pedido em aberto (aguardando o autor completar) de uma pessoa num chat. */
  pedidoAbertoDe(chat, autor) {
    return (
      this.dados.pedidos
        .filter((p) => p.estado === 'aguardando_autor' && p.origem.chat === chat && p.origem.autor === autor)
        .pop() || null
    );
  }

  // ------------------------------------------------------------ modificações do site

  novaModificacao(campos) {
    const m = { numero: this.dados.proximaModificacao, criado_em: new Date().toISOString(), ...campos };
    this.dados.proximaModificacao += 1;
    this.dados.modificacoes.push(m);
    this.salvar();
    return m;
  }

  modificacao(numero) {
    return this.dados.modificacoes.find((m) => m.numero === Number(numero)) || null;
  }

  // ------------------------------------------------------------ entrada (mensagens ainda não agrupadas)

  registrarEntrada(msg) {
    if (this.dados.entrada.some((m) => m.id === msg.id && m.chat === msg.chat)) return false;
    this.dados.entrada.push(msg);
    this.salvar();
    return true;
  }

  retirarEntrada(ids) {
    const conjunto = new Set(ids);
    this.dados.entrada = this.dados.entrada.filter((m) => !conjunto.has(m.id));
    this.salvar();
  }

  // ------------------------------------------------------------ identificadores

  aprenderLid(lid, numero) {
    if (!lid || !numero || this.dados.lids[lid] === numero) return;
    this.dados.lids[lid] = numero;
    this.salvar();
  }

  numeroDoLid(lid) {
    return this.dados.lids[lid] || null;
  }
}
