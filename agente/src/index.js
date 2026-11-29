// Agente da Agenda Alegrete: WhatsApp + Claude + publicação no GitHub Pages,
// tudo num contêiner só, sem depender de outro serviço desta máquina.

import { config, lerSetup } from './config.js';
import { log } from './registro.js';
import { Armazem } from './armazem.js';
import { WhatsApp } from './whatsapp.js';
import { Site } from './site.js';
import { Agente } from './fluxo.js';
import { ComandosOperador } from './operador.js';
import { Agendador } from './agendador.js';
import { iniciarServidor } from './servidor.js';

async function principal() {
  log.info(`Agenda Alegrete iniciando (modo ${config.modo}, modelo ${config.claudeModelo})`);
  const setup = lerSetup();
  for (const p of setup.problemas) log.aviso(`setup: ${p} (corrija com ./run_docker.sh configurar)`);

  const armazem = new Armazem(config.arquivoEstado);
  const site = new Site(armazem);
  const whatsapp = new WhatsApp(armazem);
  const agente = new Agente({ armazem, whatsapp, site });
  agente.operadorComandos = new ComandosOperador(agente);

  const servidor = iniciarServidor(agente);
  try {
    await site.preparar();
  } catch (e) {
    log.erro('não consegui preparar a cópia do site; nova tentativa no próximo ciclo:', e.message);
  }
  agente.iniciar();
  await whatsapp.iniciar();
  const agendador = new Agendador(agente);
  agendador.iniciar();

  const desligar = (sinal) => {
    log.info(`recebi ${sinal}; encerrando`);
    agendador.parar();
    servidor.close();
    // As mensagens ainda não processadas continuam gravadas em estado.json e
    // voltam à fila no próximo início.
    setTimeout(() => process.exit(0), 500);
  };
  process.on('SIGTERM', () => desligar('SIGTERM'));
  process.on('SIGINT', () => desligar('SIGINT'));
  process.on('unhandledRejection', (e) => log.erro('promessa rejeitada sem tratamento', e));
}

principal().catch((e) => {
  log.erro('falha fatal ao iniciar', e);
  process.exit(1);
});
