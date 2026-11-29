// Diagnóstico sem efeitos colaterais, rodado com `docker exec` pelo
// run_docker.sh (autoteste e testar-tudo). Cada linha: OK, FALHA ou PULO e o texto.

import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { config, lerSetup } from './config.js';

const linhas = [];
// Formato do placar do run_docker.sh: estado com 5 colunas, espaço, texto.
const marcar = (estado, texto) => linhas.push(`${estado.padEnd(5)} ${texto}`);

/** Primeira linha da versão; null só se o programa não existir (pdftoppm -v sai com 99). */
function versao(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20000 });
  if (r.error) return null;
  return `${r.stdout || ''}${r.stderr || ''}`.split('\n')[0].trim() || cmd;
}

async function principal() {
  const setup = lerSetup();
  if (setup.problemas.length) marcar('FALHA', `setup: ${setup.problemas.join('; ')}`);
  else marcar('OK', `setup: ${setup.grupos.length} grupo(s), ${setup.operadores.filter((o) => o.ativo).length} operador(es) ativo(s)`);
  if (!setup.grupos.length) marcar('PULO', 'nenhum grupo de WhatsApp ligado (./run_docker.sh configurar grupos)');

  for (const [nome, cmd, args] of [['ffmpeg', 'ffmpeg', ['-version']], ['git', 'git', ['--version']], ['pdftoppm', 'pdftoppm', ['-v']], ['claude', 'claude', ['--version']]]) {
    const v = versao(cmd, args);
    marcar(v ? 'OK' : 'FALHA', `${nome}: ${v || 'não encontrado'}`);
  }
  const whisper = fs.existsSync(config.whisperBinario) && fs.existsSync(config.whisperModelo);
  marcar(whisper ? 'OK' : 'FALHA', `transcrição (whisper.cpp): ${whisper ? 'pronta' : 'binário ou modelo ausente'}`);

  marcar(config.claudeToken ? 'OK' : 'FALHA', `credencial do Claude: ${config.claudeToken ? 'presente' : 'ausente (./run_docker.sh token claude)'}`);
  marcar(config.githubToken ? 'OK' : (config.modo === 'real' ? 'FALHA' : 'PULO'), `token do GitHub: ${config.githubToken ? 'presente' : 'ausente (./run_docker.sh token github)'}`);

  try {
    const r = await fetch(`http://127.0.0.1:${config.porta}/status`);
    const s = await r.json();
    marcar(s.whatsapp.situacao === 'conectado' ? 'OK' : 'FALHA', `WhatsApp: ${s.whatsapp.situacao}${s.whatsapp.codigo_pareamento ? ` (código ${s.whatsapp.codigo_pareamento})` : ''}`);
    marcar(s.github.envio_pendente ? 'FALHA' : 'OK', `envios ao GitHub: ${s.github.envio_pendente ? 'há envio pendente' : 'em dia'}`);
  } catch (e) {
    marcar('FALHA', `app não respondeu em /status: ${e.message}`);
  }
  const site = fs.existsSync(`${config.dirSite}/.git`);
  marcar(site ? 'OK' : 'FALHA', `cópia do site: ${site ? config.dirSite : 'ausente'}`);
  if (site) {
    try {
      execFileSync('node', ['ferramentas/gerar.mjs', '--verificar', '--silencioso'], { cwd: config.dirSite, timeout: 60000 });
      marcar('OK', 'dados do site: eventos válidos');
    } catch (e) {
      marcar('FALHA', `dados do site: ${String(e.stderr || e.message).trim().slice(0, 200)}`);
    }
  }
  console.log(linhas.join('\n'));
  process.exit(linhas.some((l) => l.startsWith('FALHA')) ? 1 : 0);
}

principal();
