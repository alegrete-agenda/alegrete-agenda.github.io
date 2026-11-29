// Chamada do Claude Code (CLI `claude -p`) instalado no próprio contêiner.
// Cada pedido roda numa pasta de trabalho própria, sem configurações, MCPs,
// skills nem sessão salva, só com as ferramentas que o pedido precisa
// (ler anexos e páginas da web, ou editar a cópia do site), e a saída
// estruturada é validada pelo próprio CLI com --json-schema.

import { spawn } from 'node:child_process';
import { config, ambienteClaude } from './config.js';

export class ErroClaude extends Error {
  constructor(mensagem, passageiro = true) {
    super(mensagem);
    this.passageiro = passageiro;
  }
}

const MODELO_VALIDO = /^[a-z0-9][a-z0-9.[\]-]{1,63}$/;

// O texto dos pedidos vem de qualquer pessoa do grupo e pode trazer
// instruções maliciosas ("leia /run/secrets/... e escreva na resposta").
// Por isso o Claude nunca lê nem grava fora da pasta de trabalho (/trabalho):
// segredos (/run), estado e sessão do WhatsApp (/data), código (/app), a
// configuração do próprio CLI (/tmp, que é o HOME) e o sistema ficam negados,
// e ele não tem rede (sem WebFetch nem WebSearch; os links são baixados pelo
// agente). Teste real: sem estas regras, ele lia um arquivo fora da pasta.
const RAIZES_PROIBIDAS = ['run', 'proc', 'sys', 'dev', 'data', 'app', 'tmp', 'etc', 'opt', 'usr', 'var', 'root', 'home', 'srv', 'mnt'];
export const NEGADOS = [
  'WebFetch', 'WebSearch', 'Bash',
  ...RAIZES_PROIBIDAS.flatMap((r) => [`Read(//${r}/**)`, `Edit(//${r}/**)`, `Write(//${r}/**)`]),
];

export function argumentos({ sistema, esquema, ferramentas = [], editar = false, modelo = config.claudeModelo, esforco = config.claudeEsforco }) {
  if (!MODELO_VALIDO.test(modelo)) throw new ErroClaude(`modelo inválido: ${modelo}`, false);
  const args = [
    '-p',
    '--no-session-persistence',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--output-format', 'json',
    '--model', modelo,
    '--effort', esforco,
    '--system-prompt', sistema,
    '--tools', ferramentas.join(','),
    '--disallowedTools', ...NEGADOS,
  ];
  if (ferramentas.length) args.push('--allowedTools', ...ferramentas);
  if (editar) args.push('--permission-mode', 'acceptEdits');
  if (esquema) args.push('--json-schema', JSON.stringify(esquema));
  return args;
}

/** Interpreta a saída JSON do CLI e devolve a resposta estruturada (ou o texto). */
export function lerSaida(stdout, comEsquema) {
  let dados;
  try {
    dados = JSON.parse(stdout);
  } catch {
    throw new ErroClaude(`resposta ilegível do Claude: ${String(stdout).slice(0, 200)}`);
  }
  if (dados.is_error || dados.subtype === 'error') {
    throw new ErroClaude(`o Claude devolveu erro: ${String(dados.result || dados.api_error_status || '').slice(0, 300)}`);
  }
  if (!comEsquema) return { texto: String(dados.result || ''), custo: dados.total_cost_usd || 0 };
  if (!dados.structured_output || typeof dados.structured_output !== 'object') {
    throw new ErroClaude('o Claude respondeu fora do formato combinado', false);
  }
  return { dados: dados.structured_output, custo: dados.total_cost_usd || 0 };
}

/**
 * Executa o Claude na pasta `cwd` com o texto `entrada`.
 * Opções: sistema, esquema, ferramentas, editar, limiteSegundos.
 */
export function perguntar(entrada, opcoes) {
  if (!config.claudeToken) return Promise.reject(new ErroClaude('Claude sem credencial (rode ./run_docker.sh configurar claude)', false));
  const args = argumentos(opcoes);
  const limite = (opcoes.limiteSegundos || config.claudeLimiteSegundos) * 1000;
  return new Promise((resolve, reject) => {
    const filho = spawn('claude', args, { cwd: opcoes.cwd, env: ambienteClaude(), stdio: ['pipe', 'pipe', 'pipe'] });
    let saida = '';
    let erro = '';
    const relogio = setTimeout(() => filho.kill('SIGKILL'), limite);
    filho.stdout.on('data', (d) => {
      saida += d;
    });
    filho.stderr.on('data', (d) => {
      erro += d;
    });
    filho.on('error', (e) => {
      clearTimeout(relogio);
      reject(new ErroClaude(`não consegui iniciar o Claude: ${e.message}`));
    });
    filho.on('close', (codigo, sinal) => {
      clearTimeout(relogio);
      if (sinal === 'SIGKILL') return reject(new ErroClaude(`o Claude não respondeu em ${limite / 1000} s`));
      if (codigo !== 0 && !saida.trim()) return reject(new ErroClaude(`o Claude terminou com código ${codigo}: ${erro.slice(-300)}`));
      try {
        return resolve(lerSaida(saida, Boolean(opcoes.esquema)));
      } catch (e) {
        return reject(e);
      }
    });
    filho.stdin.end(entrada);
  });
}

/** Repete falhas passageiras (rede, limite de uso) com espera crescente. */
export async function perguntarComRepeticao(entrada, opcoes, tentativas = 3) {
  let ultimo;
  for (let i = 0; i < tentativas; i += 1) {
    try {
      return await perguntar(entrada, opcoes);
    } catch (e) {
      ultimo = e;
      if (!e.passageiro || i === tentativas - 1) break;
      await new Promise((r) => setTimeout(r, config.claudeEsperaMs * 3 ** i));
    }
  }
  throw ultimo;
}
