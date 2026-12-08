// No modo teste, a prévia vai ao GitHub (aqui, um repositório bare local) e
// os commits locais do teste (eventos aprovados) ficam fora dele. Precisa de
// git (roda dentro da imagem).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-previa-teste-'));
const ORIGEM = path.join(TMP, 'origem.git');

function sh(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
}

function arquivosNaOrigem() {
  return sh('git', ['ls-tree', '-r', '--name-only', 'main'], ORIGEM).split('\n');
}

const EVENTO = {
  titulo: 'Sarau de Teste',
  categoria: 'cultura',
  data_inicio: '2099-07-10',
  hora_inicio: '19:00',
  data_fim: null,
  hora_fim: null,
  local: { nome: 'Centro Cultural', endereco: 'Rua dos Andradas, 100', bairro: 'Centro' },
  resumo: 'Música e poesia.',
  descricao: 'Programação com artistas locais.',
  gratuito: true,
  preco: null,
  organizador: 'Secretaria de Cultura',
  contato: { whatsapp: null, telefone: null, email: null, instagram: null, site: null },
  link: null,
  link_rotulo: null,
  imagem_alt: null,
  situacao: 'confirmado',
  observacao: null,
};

let site;
let config;

before(async () => {
  const semente = path.join(TMP, 'semente');
  fs.mkdirSync(semente);
  for (const item of ['dados', 'ferramentas', 'assets']) fs.cpSync(path.join(RAIZ_REPO, item), path.join(semente, item), { recursive: true });
  fs.writeFileSync(path.join(semente, 'dados', 'eventos.json'), `${JSON.stringify({ versao: 1, eventos: [] }, null, 2)}\n`);
  fs.rmSync(path.join(semente, 'dados', 'previas.json'), { force: true });
  // .gitignore antigo do repositório, que ignorava previa/ e deixava a página
  // da prévia fora do commit (link 404 no GitHub Pages).
  fs.writeFileSync(path.join(semente, '.gitignore'), '# Prévias locais\n/previa/\n');
  sh('git', ['init', '-q', '-b', 'main'], semente);
  sh('git', ['add', '-A'], semente);
  sh('git', ['commit', '-qm', 'inicial'], semente);
  sh('git', ['clone', '-q', '--bare', semente, ORIGEM], TMP);
  Object.assign(process.env, {
    ALEGRETE_DADOS: path.join(TMP, 'dados'),
    ALEGRETE_TRABALHO: path.join(TMP, 'trabalho'),
    ALEGRETE_REPO_URL: ORIGEM,
    ALEGRETE_MODO: 'teste',
    ALEGRETE_GITHUB_TOKEN_ARQUIVO: path.join(TMP, 'sem-token'),
  });
  ({ config } = await import('../src/config.js'));
  const { Armazem } = await import('../src/armazem.js');
  const { Site } = await import('../src/site.js');
  site = new Site(new Armazem(config.arquivoEstado));
  await site.preparar();
});

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('só arquivos de prévia entram no commit enviado ao GitHub', async () => {
  const { ehArquivoDePrevia } = await import('../src/site.js');
  assert.ok(ehArquivoDePrevia('dados/previas.json'));
  assert.ok(ehArquivoDePrevia('previa/abc/index.html'));
  assert.ok(ehArquivoDePrevia('img/eventos/previa-abc.webp'));
  assert.ok(!ehArquivoDePrevia('dados/eventos.json'));
  assert.ok(!ehArquivoDePrevia('index.html'));
  assert.ok(!ehArquivoDePrevia('img/eventos/sarau.webp'));
  assert.ok(!ehArquivoDePrevia('es/previa/abc/index.html'));
});

test('modo teste: a prévia vai ao GitHub, o evento aprovado em teste não', async () => {
  assert.equal(config.modo, 'teste');
  assert.equal(config.previaConfere, 'url', 'a prévia é conferida no GitHub Pages também no modo teste');

  // Evento aprovado em teste: commit só local.
  await site.alterarEventos((lista) => [...lista, { ...EVENTO, id: 'evento-local-2099-07-10' }], 'Evento só local');
  assert.ok(!arquivosNaOrigem().includes('eventos/evento-local-2099-07-10/index.html'), 'evento de teste não sai da máquina');

  const token = 'a'.repeat(32);
  const r = await site.publicarPrevia({ token, numero: 7, revisao: '7-x', evento: EVENTO, cartaz: null, whatsapp: null }, null, 'Prévia do pedido #7');
  assert.equal(r.enviado, true);
  const naOrigem = arquivosNaOrigem();
  assert.ok(naOrigem.includes(`previa/${token}/index.html`), 'a prévia está no GitHub');
  assert.ok(naOrigem.includes('dados/previas.json'));
  assert.ok(!naOrigem.includes('eventos/evento-local-2099-07-10/index.html'), 'o commit local do teste continua fora do GitHub');
  const ultimo = sh('git', ['show', '--name-only', '--format=', 'main'], ORIGEM).trim().split('\n');
  assert.ok(ultimo.every((c) => c === 'dados/previas.json' || c.startsWith('previa/')), `commit da prévia leva só a prévia: ${ultimo.join(', ')}`);

  // A cópia local recebe a prévia e mantém o evento local por cima.
  assert.ok(fs.existsSync(site.caminho('previa', token, 'index.html')));
  assert.ok(fs.existsSync(site.caminho('eventos', 'evento-local-2099-07-10', 'index.html')));

  // Aprovado em teste: o evento fica local e a prévia sai do GitHub.
  await site.alterarEventos((lista) => [...lista, { ...EVENTO, id: 'sarau-de-teste-2099-07-10' }], 'Publica o sarau (teste)', { tirarPrevia: token });
  const depois = arquivosNaOrigem();
  assert.ok(!depois.includes(`previa/${token}/index.html`), 'aprovado, a prévia sai do GitHub');
  assert.ok(!depois.includes('eventos/sarau-de-teste-2099-07-10/index.html'), 'o evento aprovado em teste não vai ao GitHub');
  assert.ok(fs.existsSync(site.caminho('eventos', 'sarau-de-teste-2099-07-10', 'index.html')));
  assert.ok(!fs.existsSync(site.caminho('previa', token)));
});
