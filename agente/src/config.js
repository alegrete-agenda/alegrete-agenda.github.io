// Configuração lida do ambiente (.env passado pelo run_docker.sh) e do
// setup (config/setup.json: grupos e operadores). Segredos vêm de arquivos
// montados em /run/secrets, nunca do .env.

import fs from 'node:fs';
import path from 'node:path';

function lerSegredo(arquivo) {
  if (!arquivo) return '';
  try {
    return fs.readFileSync(arquivo, 'utf8').trim();
  } catch {
    return '';
  }
}

function inteiro(valor, padrao) {
  const n = Number.parseInt(valor, 10);
  return Number.isFinite(n) && n > 0 ? n : padrao;
}

function sim(valor) {
  return /^(1|sim|s|true|yes)$/i.test(String(valor || '').trim());
}

/**
 * Número do agente no formato que o WhatsApp exige para o código de
 * pareamento: país + DDD + número, só algarismos. Com 10 ou 11 algarismos
 * (DDD + número, sem o 55), o celular recusa o código ("Couldn't link
 * device"); como o agente é brasileiro, acrescenta o 55.
 */
export function numeroAgente(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
}

const env = process.env;
const DADOS = env.ALEGRETE_DADOS || '/data';

export const config = {
  modo: env.ALEGRETE_MODO === 'real' ? 'real' : 'teste',
  porta: inteiro(env.ALEGRETE_PORTA_INTERNA, 8080),
  dados: DADOS,
  dirWhatsapp: path.join(DADOS, 'whatsapp-sessao'),
  dirMidia: path.join(DADOS, 'midia'),
  // Pedidos de ilustração por IA, lidos pela fila agenda-imagens do hospedeiro.
  dirImagensIa: path.join(DADOS, 'imagens-ia'),
  // Pastas que o Claude enxerga: fora de /data, /run, /app e /tmp, que ficam
  // proibidas para ele (claude.js). Só o pedido em análise fica aqui.
  dirTrabalho: env.ALEGRETE_TRABALHO || '/trabalho',
  dirSite: path.join(DADOS, 'site'),
  dirModificacoes: path.join(env.ALEGRETE_TRABALHO || '/trabalho', 'modificacoes'),
  arquivoEstado: path.join(DADOS, 'estado.json'),
  arquivoSetup: env.ALEGRETE_SETUP || '/app/config/setup.json',

  whatsappNumero: numeroAgente(env.ALEGRETE_WHATSAPP_NUMERO),
  aceitarPrivado: sim(env.ALEGRETE_ACEITAR_PRIVADO),
  janelaSegundos: inteiro(env.ALEGRETE_JANELA_SEGUNDOS, 90),
  limitePorMinuto: inteiro(env.ALEGRETE_LIMITE_POR_MINUTO, 19),
  lembreteHoras: inteiro(env.ALEGRETE_LEMBRETE_HORAS, 12),
  prazoAutorHoras: inteiro(env.ALEGRETE_PRAZO_AUTOR_HORAS, 24),

  repoUrl: env.ALEGRETE_REPO_URL || 'https://github.com/alegrete-agenda/alegrete-agenda.github.io.git',
  repoRamo: env.ALEGRETE_REPO_RAMO || 'main',
  gitNome: env.ALEGRETE_GIT_NOME || 'Agenda Alegrete',
  gitEmail: env.ALEGRETE_GIT_EMAIL || 'agenda-alegrete@users.noreply.github.com',
  githubToken: lerSegredo(env.ALEGRETE_GITHUB_TOKEN_ARQUIVO || '/run/secrets/github_token'),
  siteUrl: env.ALEGRETE_SITE_URL || 'https://alegrete-agenda.github.io',
  portaHost: inteiro(env.ALEGRETE_PORTA_HOST, 8098),
  // Prévia dos pedidos: vai sempre ao GitHub Pages, nos dois modos. Como
  // conferir que entrou no ar ('url'; 'local' só nos testes automáticos) e de
  // quanto em quanto tempo.
  previaConfere: env.ALEGRETE_PREVIA_CONFERE || 'url',
  previaIntervaloMs: inteiro(env.ALEGRETE_PREVIA_INTERVALO_MS, 15000),
  previaTentativas: inteiro(env.ALEGRETE_PREVIA_TENTATIVAS, 40),
  previaAtrasoMinutos: inteiro(env.ALEGRETE_PREVIA_ATRASO_MINUTOS, 30),

  claudeModelo: env.ALEGRETE_CLAUDE_MODELO || 'claude-opus-5-5',
  claudeEsforco: env.ALEGRETE_CLAUDE_ESFORCO || 'medium',
  // Lido a cada uso, não só na partida: com a credencial do Claude Code do
  // hospedeiro ("./run_docker.sh claude-local"), o token de acesso é
  // renovado lá fora de poucas em poucas horas e regravado neste arquivo.
  get claudeToken() {
    return lerSegredo(env.ALEGRETE_CLAUDE_TOKEN_ARQUIVO || '/run/secrets/claude_token');
  },
  claudeLimiteSegundos: inteiro(env.ALEGRETE_CLAUDE_LIMITE_SEGUNDOS, 300),
  claudeEsperaMs: inteiro(env.ALEGRETE_CLAUDE_ESPERA_MS, 5000),

  whisperModelo: env.ALEGRETE_WHISPER_MODELO_ARQUIVO || '/opt/whisper/modelo.bin',
  whisperBinario: env.ALEGRETE_WHISPER_BINARIO || '/opt/whisper/whisper-cli',
  maxMidiaMb: inteiro(env.ALEGRETE_MAX_MIDIA_MB, 64),
};

/** Variáveis de ambiente do CLI do Claude: token de assinatura ou chave da API. */
export function ambienteClaude() {
  const base = {
    PATH: process.env.PATH,
    HOME: process.env.HOME || '/tmp',
    LANG: 'C.UTF-8',
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
  const token = config.claudeToken;
  if (token.startsWith('sk-ant-api')) base.ANTHROPIC_API_KEY = token;
  else if (token) base.CLAUDE_CODE_OAUTH_TOKEN = token;
  return base;
}

// ---------------------------------------------------------------- setup

function digitos(v) {
  return String(v || '').replace(/\D/g, '');
}

/** Lê e valida o setup. Devolve { grupos, operadores, problemas }. */
export function lerSetup(arquivo = config.arquivoSetup) {
  let bruto;
  try {
    bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch (erro) {
    return { grupos: [], operadores: [], problemas: [`não consegui ler ${arquivo}: ${erro.message}`] };
  }
  const problemas = [];
  const grupos = (bruto.grupos || []).map((g) => ({ jid: String(g.jid || ''), nome: String(g.nome || g.jid || '') }));
  for (const g of grupos) if (!g.jid.endsWith('@g.us')) problemas.push(`grupo sem identificador válido: ${g.nome}`);
  const operadores = (bruto.operadores || []).map((o) => ({
    nome: String(o.nome || '').trim(),
    whatsapp: digitos(o.whatsapp),
    ativo: o.ativo !== false,
  }));
  for (const o of operadores) {
    if (!o.nome) problemas.push('operador sem nome');
    if (o.whatsapp.length < 10) problemas.push(`operador ${o.nome || '?'} sem número de WhatsApp válido`);
  }
  if (!operadores.some((o) => o.ativo)) problemas.push('nenhum operador ativo');
  return { grupos, operadores, problemas };
}

/** Grava o setup de forma atômica, guardando o anterior em .bak. */
export function gravarSetup(setup, arquivo = config.arquivoSetup) {
  const dados = {
    grupos: setup.grupos.map((g) => ({ jid: g.jid, nome: g.nome })),
    operadores: setup.operadores.map((o) => ({ nome: o.nome, whatsapp: o.whatsapp, ...(o.ativo ? {} : { ativo: false }) })),
  };
  if (fs.existsSync(arquivo)) fs.copyFileSync(arquivo, `${arquivo}.bak`);
  const parcial = `${arquivo}.part`;
  fs.writeFileSync(parcial, `${JSON.stringify(dados, null, 2)}\n`);
  fs.renameSync(parcial, arquivo);
}
