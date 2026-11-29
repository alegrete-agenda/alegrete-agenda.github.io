// Defesas contra injeção de instruções (prompt injection). Qualquer membro do
// grupo escreve o que quiser, e o texto chega ao Claude. Por isso:
//   1. o Claude só lê a pasta de trabalho do pedido (regras de negação em
//      claude.js) e não tem rede (os links são baixados aqui, só de
//      endereços públicos);
//   2. nada que o Claude escreve sai para o grupo sem passar por modelo fixo
//      ou pela aprovação de um operador;
//   3. toda saída do Claude passa por contemSegredo antes de ir a alguém.

import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { config } from './config.js';

// ------------------------------------------------------------------ vazamento

const PADROES_SEGREDO = [
  /sk-ant-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

/** Verdadeiro se o valor (texto ou objeto) contém um token conhecido ou algo com formato de credencial. */
export function contemSegredo(valor, conhecidos = [config.claudeToken, config.githubToken]) {
  const texto = typeof valor === 'string' ? valor : JSON.stringify(valor === undefined ? '' : valor);
  if (conhecidos.some((s) => s && s.length >= 12 && texto.includes(s))) return true;
  return PADROES_SEGREDO.some((re) => re.test(texto));
}

// ------------------------------------------------------------------ busca de links

const BLOQUEIO = new net.BlockList();
for (const [ip, prefixo] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) BLOQUEIO.addSubnet(ip, prefixo, 'ipv4');
// Sem ::ffff:0:0/96 aqui: o BlockList casaria todo IPv4 com ela. O endereço
// IPv4 mapeado em IPv6 é convertido e conferido pelas regras de IPv4.
for (const [ip, prefixo] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]]) {
  BLOQUEIO.addSubnet(ip, prefixo, 'ipv6');
}

/** Endereço privado, local, de metadados de nuvem ou reservado (não pode ser buscado). */
export function enderecoProibido(endereco) {
  const mapeado = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(endereco);
  if (mapeado) return BLOQUEIO.check(mapeado[1], 'ipv4');
  return BLOQUEIO.check(endereco, net.isIPv6(endereco) ? 'ipv6' : 'ipv4');
}

/**
 * lookup do http/https que recusa endereços não públicos. A conferência é
 * feita no momento da conexão (não antes), o que fecha a porta para a troca
 * de DNS entre a checagem e o acesso.
 */
function buscaSegura(host, opcoes, callback) {
  dns.lookup(host, { all: true }, (erro, lista) => {
    if (erro) return callback(erro);
    if (!lista.length || lista.some((e) => enderecoProibido(e.address))) {
      return callback(new Error(`endereço não público recusado: ${host}`));
    }
    if (opcoes && opcoes.all) return callback(null, lista);
    return callback(null, lista[0].address, lista[0].family);
  });
}

const LIMITE_BYTES = 4 * 1024 * 1024;
const REDIRECIONAMENTOS = [301, 302, 303, 307, 308];

/** Baixa um link público (http/https, portas 80/443, até 3 redirecionamentos e 4 MB). */
export function baixarPublico(endereco, restantes = 3) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(endereco);
    } catch {
      reject(new Error('link inválido'));
      return;
    }
    if (!['http:', 'https:'].includes(u.protocol) || !['', '80', '443'].includes(u.port) || u.username || u.password) {
      reject(new Error('só links http(s) públicos, sem porta nem usuário'));
      return;
    }
    // Com IP literal na URL o Node conecta sem chamar o lookup: confere aqui.
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && enderecoProibido(host)) {
      reject(new Error(`endereço não público recusado: ${host}`));
      return;
    }
    const modulo = u.protocol === 'https:' ? https : http;
    const req = modulo.get(u, {
      lookup: buscaSegura,
      timeout: 15000,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; AgendaAlegrete/1.0)', accept: 'text/html,application/pdf,image/*;q=0.9,*/*;q=0.5' },
    }, (res) => {
      if (REDIRECIONAMENTOS.includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (restantes <= 0) return reject(new Error('redirecionamentos demais'));
        return resolve(baixarPublico(new URL(res.headers.location, u).toString(), restantes - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`a página respondeu HTTP ${res.statusCode}`));
      }
      const partes = [];
      let total = 0;
      res.on('data', (pedaco) => {
        total += pedaco.length;
        if (total > LIMITE_BYTES) req.destroy(new Error('conteúdo grande demais'));
        else partes.push(pedaco);
      });
      res.on('end', () => resolve({ url: u.toString(), tipo: String(res.headers['content-type'] || '').split(';')[0].trim(), corpo: Buffer.concat(partes) }));
      res.on('error', reject);
      return undefined;
    });
    req.on('timeout', () => req.destroy(new Error('tempo esgotado')));
    req.on('error', reject);
  });
}
