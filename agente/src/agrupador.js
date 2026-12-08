// Junta as mensagens que a mesma pessoa manda em sequência no mesmo chat
// (o texto, depois o cartaz, depois um áudio) num único pacote. O pacote sai
// quando a pessoa fica `janela` segundos sem mandar nada.

export class Agrupador {
  constructor(aoFechar, janelaMs) {
    this.aoFechar = aoFechar;
    this.janelaMs = janelaMs;
    this.pacotes = new Map();
  }

  chave(msg) {
    return `${msg.chat}|${msg.autor}`;
  }

  adicionar(msg, janelaMs = this.janelaMs) {
    const chave = this.chave(msg);
    const atual = this.pacotes.get(chave) || { mensagens: [], temporizador: null };
    clearTimeout(atual.temporizador);
    atual.mensagens.push(msg);
    atual.temporizador = setTimeout(() => this.fechar(chave), janelaMs);
    this.pacotes.set(chave, atual);
  }

  /** Marca o aviso de recebimento do pacote da mensagem; true só na primeira vez. */
  marcarAviso(msg) {
    const atual = this.pacotes.get(this.chave(msg));
    if (!atual || atual.avisado) return false;
    atual.avisado = true;
    return true;
  }

  fechar(chave) {
    const atual = this.pacotes.get(chave);
    if (!atual) return;
    clearTimeout(atual.temporizador);
    this.pacotes.delete(chave);
    this.aoFechar(atual.mensagens);
  }

  /** Fecha tudo o que estiver aberto (usado ao desligar o agente). */
  fecharTodos() {
    for (const chave of [...this.pacotes.keys()]) this.fechar(chave);
  }

  abertos() {
    return this.pacotes.size;
  }
}
