// Tarefas periódicas, todas idempotentes (rodar duas vezes não estraga nada):
//   - a cada 5 min: reenvio ao GitHub do que ficou pendente; prévias que
//     entraram no ar (aviso aos operadores) ou falharam (nova tentativa); lembretes de
//     pedidos parados; pedidos incompletos sem resposta vão aos operadores;
//   - uma vez por dia (depois da meia-noite de Brasília): regera o site, para
//     "Hoje" mudar e os eventos que passaram irem para Anteriores;
//   - limpeza de mídias e pastas de trabalho com mais de 30 dias.

import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { log } from './registro.js';
import { hojeNoFuso } from '../../ferramentas/lib/datas.mjs';

const CICLO_MS = 5 * 60000;
const HORA_MS = 3600000;

function idadeHoras(iso) {
  return (Date.now() - new Date(iso).getTime()) / HORA_MS;
}

function limparAntigos(pasta, dias) {
  if (!fs.existsSync(pasta)) return;
  const limite = Date.now() - dias * 24 * HORA_MS;
  for (const nome of fs.readdirSync(pasta)) {
    const alvo = path.join(pasta, nome);
    try {
      if (fs.statSync(alvo).mtimeMs < limite) fs.rmSync(alvo, { recursive: true, force: true });
    } catch {
      // Arquivo sumiu no meio: nada a fazer.
    }
  }
}

export class Agendador {
  constructor(agente) {
    this.agente = agente;
    this.temporizador = null;
    this.rodando = false;
    this.ultimoDia = null;
  }

  iniciar() {
    this.temporizador = setInterval(() => this.ciclo(), CICLO_MS);
    setTimeout(() => this.ciclo(), 30000);
  }

  parar() {
    clearInterval(this.temporizador);
  }

  async ciclo() {
    if (this.rodando) return;
    this.rodando = true;
    try {
      await this.regenerarSeVirouODia();
      await this.reenviarPendente();
      await this.lembrar();
      await this.encaminharIncompletos();
      await this.agente.conferirPrevias();
      await this.agente.conferirPublicacoes();
      limparAntigos(config.dirTrabalho, 2);
      // Pastas diárias de mídia (o pacote já foi processado há muito) e
      // cartazes de pedidos que ninguém aprovou.
      limparAntigos(config.dirMidia, 30);
      limparAntigos(path.join(config.dirMidia, 'cartazes'), 60);
    } catch (e) {
      await this.agente.alertarErro('tarefa periódica', e);
    } finally {
      this.rodando = false;
    }
  }

  async regenerarSeVirouODia() {
    const hoje = hojeNoFuso();
    const ultima = this.agente.armazem.dados.ultimaGeracao;
    const diaUltima = ultima ? hojeNoFuso('-03:00', new Date(ultima)) : null;
    if (diaUltima === hoje || this.ultimoDia === hoje) return;
    this.ultimoDia = hoje;
    const r = await this.agente.site.regenerar(`Atualização diária da agenda (${hoje})`);
    log.info(`regeneração diária: ${r.commit ? `commit ${r.commit}` : 'sem mudanças'}`);
  }

  async reenviarPendente() {
    if (!this.agente.armazem.dados.pendentesPush) return;
    const ok = await this.agente.site.enviar();
    if (ok) log.info('envio pendente ao GitHub concluído');
  }

  async lembrar() {
    for (const p of this.agente.armazem.pendentes()) {
      // Sem prévia no ar, ninguém foi avisado ainda: lembrar não faz sentido.
      if (p.previa && p.previa.aviso_pendente) continue;
      const desde = p.lembrado_em || p.atualizado_em;
      if (idadeHoras(desde) < config.lembreteHoras) continue;
      this.agente.armazem.atualizar(p, { lembrado_em: new Date().toISOString() });
      await this.agente.avisarOperadores(`⏰ O pedido nº ${p.numero} ("${p.evento.titulo}") aguarda aprovação há ${Math.round(idadeHoras(p.criado_em))} h. Mande *ver ${p.numero}*, *aprovar ${p.numero}* ou *rejeitar ${p.numero} motivo*.`);
    }
  }

  /** Quem enviou não completou a tempo: a equipe decide com o que há. */
  async encaminharIncompletos() {
    for (const p of this.agente.armazem.dados.pedidos.filter((x) => x.estado === 'aguardando_autor')) {
      if (idadeHoras(p.atualizado_em) < config.prazoAutorHoras) continue;
      this.agente.armazem.atualizar(p, { estado: 'aguardando_aprovacao' }, { quem: 'sistema', acao: 'encaminhado incompleto' });
      await this.agente.prepararPrevia(p, { antes: `ℹ️ Quem enviou o pedido nº ${p.numero} não completou as informações em ${config.prazoAutorHoras} h. Ele segue incompleto para a decisão da equipe:` });
    }
  }
}
