// Linha de comando do setup (config/setup.json), chamada pelo run_docker.sh.
// Valida como a app lê e grava de forma atômica, com o anterior em .bak.
//
//   node src/cli.js mostrar
//   node src/cli.js pessoas
//   node src/cli.js ativar QUEM | inativar QUEM | remover QUEM
//   node src/cli.js operadores          assistente interativo (incluir, inativar)
//   node src/cli.js grupos              assistente: escolher grupos pelo número (app em execução)

import fs from 'node:fs';
import readline from 'node:readline/promises';
import { config, lerSetup, gravarSetup } from './config.js';
import { formatar, digitos } from './numeros.js';
import { perguntar as perguntarClaude } from './claude.js';

function carregar() {
  if (!fs.existsSync(config.arquivoSetup)) return { grupos: [], operadores: [], problemas: [] };
  const s = lerSetup();
  return s;
}

function listaPessoas(s) {
  if (!s.operadores.length) return 'Nenhum operador cadastrado.';
  return s.operadores.map((o, i) => `${String(i + 1).padStart(2)}. ${o.nome} ${formatar(o.whatsapp)} ${o.ativo ? '(ativo)' : '(INATIVO)'}`).join('\n');
}

/** QUEM: número da lista, parte do nome ou telefone. Ambíguo é recusado. */
export function acharPessoa(s, quem) {
  const q = String(quem || '').trim();
  if (/^\d{1,2}$/.test(q)) return s.operadores[Number(q) - 1] || null;
  const tel = digitos(q);
  if (tel.length >= 8) return s.operadores.find((o) => o.whatsapp.endsWith(tel.slice(-8))) || null;
  const achados = s.operadores.filter((o) => o.nome.toLowerCase().includes(q.toLowerCase()));
  if (achados.length > 1) throw new Error(`"${q}" casa com ${achados.length} pessoas; use o número da lista`);
  return achados[0] || null;
}

function gravarValidando(s) {
  const ativos = s.operadores.filter((o) => o.ativo);
  if (!ativos.length) throw new Error('é preciso pelo menos um operador ativo');
  gravarSetup(s);
}

function mudarAtivo(quem, ativo) {
  const s = carregar();
  const p = acharPessoa(s, quem);
  if (!p) throw new Error(`não encontrei "${quem}". Veja a lista com: ./run_docker.sh pessoas`);
  p.ativo = ativo;
  gravarValidando(s);
  console.log(`${p.nome} agora está ${ativo ? 'ativo' : 'inativo'}.`);
}

function remover(quem) {
  const s = carregar();
  const p = acharPessoa(s, quem);
  if (!p) throw new Error(`não encontrei "${quem}"`);
  s.operadores = s.operadores.filter((o) => o !== p);
  gravarValidando(s);
  console.log(`${p.nome} removido.`);
}

async function perguntar(rl, texto, validar) {
  for (;;) {
    const r = (await rl.question(texto)).trim();
    const erro = validar ? validar(r) : null;
    if (!erro) return r;
    console.log(`  ${erro}`);
  }
}

async function assistenteOperadores() {
  const s = carregar();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      console.log(`\nOperadores (aprovam os pedidos e mandam comandos pelo WhatsApp):\n${listaPessoas(s)}`);
      const op = (await rl.question('\n[a] adicionar  [i N] ativar/inativar  [r N] remover  [enter] concluir: ')).trim().toLowerCase();
      if (!op) break;
      if (op === 'a') {
        const nome = await perguntar(rl, 'Nome: ', (r) => (r.length < 2 ? 'Digite o nome.' : null));
        const numero = await perguntar(rl, 'WhatsApp com DDD (ex.: 55 99999-1234): ', (r) => (digitos(r).length < 10 ? 'Número curto demais; inclua o DDD.' : null));
        const d = digitos(numero);
        s.operadores.push({ nome, whatsapp: d.length <= 11 ? `55${d}` : d, ativo: true });
      } else if (/^[ir]\s*\d+$/.test(op)) {
        const p = s.operadores[Number(op.slice(1).trim()) - 1];
        if (!p) console.log('  Número fora da lista.');
        else if (op[0] === 'i') p.ativo = !p.ativo;
        else s.operadores = s.operadores.filter((o) => o !== p);
      } else console.log('  Opção não reconhecida.');
    }
    gravarValidando(s);
    console.log('Operadores gravados.');
  } finally {
    rl.close();
  }
}

/** Lê o número digitado como posição (base 0) numa lista de `total` itens. */
export function escolherNumero(texto, total) {
  const t = String(texto || '').trim();
  if (!/^\d+$/.test(t)) return { erro: 'Digite um único número da lista.' };
  const n = Number(t);
  if (n < 1 || n > total) return { erro: `${n} está fora da lista (1 a ${total}).` };
  return { indice: n - 1 };
}

async function assistenteGrupos() {
  const s = carregar();
  let disponiveis;
  try {
    const r = await fetch(`http://127.0.0.1:${config.porta}/grupos`);
    disponiveis = (await r.json()).grupos;
    if (!disponiveis) throw new Error('WhatsApp não conectado');
  } catch (e) {
    throw new Error(`não consegui listar os grupos (${e.message}). Conecte o WhatsApp antes: ./run_docker.sh whatsapp parear`, { cause: e });
  }
  if (!disponiveis.length) throw new Error('o número do agente não está em nenhum grupo. Adicione-o ao grupo de divulgação e tente de novo.');
  disponiveis.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const ligado = s.grupos[0] && s.grupos[0].jid;
  console.log('\nGrupos do WhatsApp do agente (a Agenda usa um único grupo de publicação):');
  disponiveis.forEach((g, i) => console.log(`${String(i + 1).padStart(3)}. ${g.nome}${g.jid === ligado ? '  (ligado hoje)' : ''}`));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let r;
  try {
    r = await perguntar(rl, '\nNúmero do grupo de publicação ([enter] mantém como está): ', (t) => (t ? escolherNumero(t, disponiveis.length).erro : null));
  } finally {
    rl.close();
  }
  if (!r) {
    console.log('Nada mudou.');
    return;
  }
  const g = disponiveis[escolherNumero(r, disponiveis.length).indice];
  s.grupos = [{ jid: g.jid, nome: g.nome }];
  gravarSetup(s);
  console.log(`Grupo de publicação: ${g.nome}.`);
}

/** Confere a credencial do Claude com uma pergunta mínima (usado pelo token claude). */
async function testarClaude() {
  const pasta = fs.mkdtempSync('/tmp/teste-claude-');
  const { texto } = await perguntarClaude('Responda apenas com a palavra: funcionando', { sistema: 'Responda em uma palavra.', ferramentas: [], cwd: pasta, esforco: 'low', limiteSegundos: 120 });
  if (!/funcionando/i.test(texto)) throw new Error(`resposta inesperada do Claude: ${texto.slice(0, 120)}`);
  console.log(`Claude respondeu (modelo ${config.claudeModelo}).`);
}

function mostrar() {
  const s = carregar();
  console.log(`Grupos ligados: ${s.grupos.length ? s.grupos.map((g) => g.nome).join(', ') : 'nenhum'}`);
  console.log(`Operadores:\n${listaPessoas(s)}`);
  for (const p of s.problemas) console.log(`AVISO: ${p}`);
}

async function principal() {
  const [cmd, ...resto] = process.argv.slice(2);
  const acoes = {
    mostrar,
    pessoas: () => console.log(listaPessoas(carregar())),
    ativar: () => mudarAtivo(resto.join(' '), true),
    inativar: () => mudarAtivo(resto.join(' '), false),
    remover: () => remover(resto.join(' ')),
    operadores: assistenteOperadores,
    grupos: assistenteGrupos,
    'testar-claude': testarClaude,
  };
  if (!acoes[cmd]) {
    console.error('uso: cli.js mostrar|pessoas|ativar QUEM|inativar QUEM|remover QUEM|operadores|grupos|testar-claude');
    process.exit(2);
  }
  try {
    await acoes[cmd]();
  } catch (e) {
    console.error(`erro: ${e.message}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) principal();
