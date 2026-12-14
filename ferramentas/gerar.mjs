#!/usr/bin/env node
// Gera o site estático da agenda a partir de dados/eventos.json.
//
// Uso:
//   node ferramentas/gerar.mjs                 gera na raiz do repositório
//   node ferramentas/gerar.mjs --verificar     só valida os dados (sai com 1 se houver erro)
//   node ferramentas/gerar.mjs --exemplos --saida /tmp/previa
//                                              prévia com eventos fictícios (nunca na raiz)
//   --hoje AAAA-MM-DD                          fixa a data de referência (testes)
//
// Sem dependências externas: roda com o Node 20 ou mais novo.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { hojeNoFuso, somarDias, diferencaDias, dataValida } from './lib/datas.mjs';
import { validarLista, estaPorVir, comparar, ultimoDia, localizar, normalizar } from './lib/eventos.mjs';
import { paginaInicio, paginaEvento, paginaAnteriores, paginaDivulgue, pagina404, urlPagina } from './lib/paginas.mjs';
import { IDIOMAS, PREFIXO, CODIGO } from './lib/i18n.mjs';
import { periodoPorExtenso } from './lib/datas.mjs';
import { calendario } from './lib/ics.mjs';
import { esc } from './lib/html.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MESES_ANTERIORES = 18;

function argumentos(argv) {
  const opcoes = { verificar: false, exemplos: false, saida: RAIZ, hoje: null, silencioso: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--verificar') opcoes.verificar = true;
    else if (a === '--exemplos') opcoes.exemplos = true;
    else if (a === '--silencioso') opcoes.silencioso = true;
    else if (a === '--saida') opcoes.saida = path.resolve(argv[(i += 1)]);
    else if (a === '--hoje') opcoes.hoje = argv[(i += 1)];
    else throw new Error(`opção desconhecida: ${a}`);
  }
  if (opcoes.hoje && !dataValida(opcoes.hoje)) throw new Error('--hoje deve ser AAAA-MM-DD');
  if (opcoes.exemplos && opcoes.saida === RAIZ) throw new Error('--exemplos exige --saida fora do repositório');
  return opcoes;
}

function lerJson(arquivo) {
  return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
}

/** Grava só se mudou, de forma atômica (.part e rename): uma queda nunca deixa página pela metade. */
function gravar(destino, conteudo, contagem) {
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const novo = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo, 'utf8');
  if (fs.existsSync(destino) && fs.readFileSync(destino).equals(novo)) return;
  const parcial = `${destino}.part`;
  fs.writeFileSync(parcial, novo);
  fs.renameSync(parcial, destino);
  contagem.gravados += 1;
}

function hash(arquivo) {
  return crypto.createHash('sha256').update(fs.readFileSync(arquivo)).digest('hex').slice(0, 10);
}

/** Eventos fictícios da prévia: datas relativas a hoje, para a prévia nunca ficar vazia. */
function eventosDeExemplo(hoje) {
  const brutos = lerJson(path.join(RAIZ, 'dados', 'exemplos.json')).eventos;
  return brutos.map((ev) => {
    const copia = { ...ev };
    copia.data_inicio = somarDias(hoje, ev.desloc_inicio);
    copia.data_fim = ev.desloc_fim === undefined ? null : somarDias(hoje, ev.desloc_fim);
    delete copia.desloc_inicio;
    delete copia.desloc_fim;
    return copia;
  });
}

function relacionadosDe(ev, futuros) {
  const outros = futuros.filter((o) => o.id !== ev.id && o.situacao !== 'cancelado');
  const mesmos = outros.filter((o) => o.categoria === ev.categoria);
  const resto = outros.filter((o) => o.categoria !== ev.categoria);
  return [...mesmos, ...resto].slice(0, 3);
}

function rss(ctx, eventos) {
  const { site, idioma } = ctx;
  const tr = (site.traducoes && site.traducoes[idioma]) || {};
  const ano = Number(ctx.hoje.slice(0, 4));
  const itens = eventos
    .slice()
    .sort((a, b) => String(b.publicado_em || '').localeCompare(String(a.publicado_em || '')))
    .slice(0, 40)
    .map((ev) => {
      const quando = new Date(ev.publicado_em || `${ev.data_inicio}T12:00:00${site.fuso}`);
      const url = urlPagina(site, idioma, `eventos/${ev.id}/`);
      return `  <item>
    <title>${esc(ev.titulo)}</title>
    <link>${url}</link>
    <guid isPermaLink="true">${url}</guid>
    <pubDate>${quando.toUTCString()}</pubDate>
    <description>${esc(`${periodoPorExtenso(ev, ano, idioma)}, ${ev.local.nome}. ${ev.resumo || ''}`)}</description>
  </item>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
<channel>
  <title>${esc(site.nome)}</title>
  <link>${urlPagina(site, idioma, '')}</link>
  <description>${esc(tr.descricao || site.descricao)}</description>
  <language>${CODIGO[idioma].toLowerCase()}</language>
${itens}
</channel>
</rss>
`;
}

/** Sitemap com as três versões de cada página ligadas por hreflang. */
function sitemap(ctx, eventos) {
  const caminhos = ['', 'anteriores/', 'divulgue/', ...eventos.map((ev) => `eventos/${ev.id}/`)];
  const urls = caminhos.flatMap((c) => {
    const alternativas = IDIOMAS.map((i) => `    <xhtml:link rel="alternate" hreflang="${CODIGO[i]}" href="${urlPagina(ctx.site, i, c)}"/>`).join('\n');
    return IDIOMAS.map((i) => `  <url>\n    <loc>${urlPagina(ctx.site, i, c)}</loc>\n${alternativas}\n  </url>`);
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`;
}

function manifesto(site) {
  return `${JSON.stringify(
    {
      name: `${site.nome}: eventos em ${site.cidade}`,
      short_name: site.nome,
      description: site.descricao,
      lang: 'pt-BR',
      start_url: './',
      scope: './',
      display: 'standalone',
      background_color: '#fbf8f1',
      theme_color: '#0b2d4f',
      icons: [
        { src: 'assets/img/icone-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'assets/img/icone-512.png', sizes: '512x512', type: 'image/png' },
        { src: 'assets/img/icone.svg', sizes: 'any', type: 'image/svg+xml' },
      ],
    },
    null,
    2,
  )}\n`;
}

function apiPublica(ctx, eventos) {
  const limite = somarDias(ctx.hoje, -90);
  const lista = eventos
    .filter((ev) => diferencaDias(limite, ultimoDia(ev)) >= 0)
    .map((ev) => ({
      id: ev.id,
      titulo: ev.titulo,
      categoria: ev.categoria,
      situacao: ev.situacao,
      data_inicio: ev.data_inicio,
      hora_inicio: ev.hora_inicio,
      data_fim: ev.data_fim,
      hora_fim: ev.hora_fim,
      local: ev.local,
      resumo: ev.resumo,
      gratuito: ev.gratuito,
      preco: ev.preco,
      organizador: ev.organizador,
      link: ev.link,
      traducoes: ev.traducoes || null,
      url: `${ctx.site.url}/eventos/${ev.id}/`,
      imagem: ev.imagem ? `${ctx.site.url}/${ev.imagem}.jpg` : null,
    }));
  return `${JSON.stringify({ gerado_em: new Date().toISOString(), fonte: ctx.site.url, eventos: lista }, null, 2)}\n`;
}

/** Remove páginas de eventos que saíram da lista (só pastas que o gerador criou). */
function limparOrfaos(saida, ids, contagem) {
  const pasta = path.join(saida, 'eventos');
  if (!fs.existsSync(pasta)) return;
  for (const nome of fs.readdirSync(pasta)) {
    const dir = path.join(pasta, nome);
    if (ids.has(nome) || !fs.statSync(dir).isDirectory()) continue;
    const indice = path.join(dir, 'index.html');
    if (fs.existsSync(indice) && fs.readFileSync(indice, 'utf8').includes('class="pagina-evento"')) {
      fs.rmSync(dir, { recursive: true, force: true });
      contagem.removidos += 1;
    }
  }
}

// Prévias não listadas dos pedidos: dados/previas.json, uma página em
// previa/<token>/ para cada uma. Ficam fora de listas, sitemap, feed, .ics e
// API; o token longo e aleatório é a única forma de chegar a elas.
const RE_TOKEN = /^[a-f0-9]{32}$/;
const MARCA_PREVIA = 'class="aviso aviso--previa"';

function lerPrevias(opcoes) {
  if (opcoes.previas) return opcoes.previas;
  if (opcoes.exemplos || opcoes.brutos) return [];
  const arquivo = path.join(RAIZ, 'dados', 'previas.json');
  return fs.existsSync(arquivo) ? lerJson(arquivo).previas || [] : [];
}

function gerarPrevias(base, previas, saida, contagem) {
  const tokens = new Set();
  const falhas = [];
  for (const p of previas) {
    if (!p || !RE_TOKEN.test(String(p.token)) || !p.evento) {
      falhas.push({ token: p && p.token, erro: 'prévia sem token válido ou sem evento' });
      continue;
    }
    tokens.add(p.token);
    try {
      // Rascunho pode estar incompleto: a página sai mesmo assim, para a equipe decidir.
      const ev = localizar(normalizar({ ...p.evento, id: p.evento.id || `previa-${p.token}` }), 'pt');
      const ctx = { ...base, idioma: 'pt', ...caminhos('pt', 2) };
      const html = paginaEvento(ctx, ev, [], { token: p.token, numero: p.numero, revisao: p.revisao || '', whatsapp: p.whatsapp || null });
      gravar(path.join(saida, 'previa', p.token, 'index.html'), html, contagem);
    } catch (erro) {
      falhas.push({ token: p.token, erro: erro.message });
    }
  }
  const pasta = path.join(saida, 'previa');
  if (fs.existsSync(pasta)) {
    for (const nome of fs.readdirSync(pasta)) {
      const indice = path.join(pasta, nome, 'index.html');
      if (tokens.has(nome) || !fs.existsSync(indice) || !fs.readFileSync(indice, 'utf8').includes(MARCA_PREVIA)) continue;
      fs.rmSync(path.join(pasta, nome), { recursive: true, force: true });
      contagem.removidos += 1;
    }
  }
  return falhas;
}

function copiarRecursos(saida) {
  for (const pasta of ['assets', 'img']) {
    const origem = path.join(RAIZ, pasta);
    if (fs.existsSync(origem)) fs.cpSync(origem, path.join(saida, pasta), { recursive: true });
  }
}

/**
 * Caminhos relativos de uma página que está `nivel` pastas abaixo da página
 * inicial do idioma: `raiz` leva aos recursos (assets, imagens) e `inicio`,
 * à página inicial do mesmo idioma.
 */
function caminhos(idioma, nivel) {
  return { raiz: '../'.repeat(nivel + (idioma === 'pt' ? 0 : 1)), inicio: '../'.repeat(nivel) };
}

/** Todas as páginas, calendários e feed de um idioma, na pasta dele (raiz, es/ ou en/). */
function gerarIdioma(base, dados, contagem) {
  const { site, hoje, idioma } = base;
  const pasta = path.join(dados.saida, PREFIXO[idioma]);
  const traduzir = (ev) => ({ ...localizar(ev, idioma), url_pagina: urlPagina(site, idioma, `eventos/${ev.id}/`) });
  const eventos = dados.eventos.map(traduzir);
  const futuros = dados.futuros.map(traduzir);
  const passados = dados.passados.map(traduzir);
  const agora = new Date(`${hoje}T00:00:00Z`);

  gravar(path.join(pasta, 'index.html'), paginaInicio({ ...base, ...caminhos(idioma, 0), categoriasUsadas: dados.categoriasUsadas }, futuros), contagem);
  gravar(path.join(pasta, 'anteriores', 'index.html'), paginaAnteriores({ ...base, ...caminhos(idioma, 1) }, passados), contagem);
  gravar(path.join(pasta, 'divulgue', 'index.html'), paginaDivulgue({ ...base, ...caminhos(idioma, 1) }), contagem);
  for (const ev of eventos) {
    const dir = path.join(pasta, 'eventos', ev.id);
    gravar(path.join(dir, 'index.html'), paginaEvento({ ...base, ...caminhos(idioma, 2) }, ev, relacionadosDe(ev, futuros)), contagem);
    gravar(path.join(dir, 'evento.ics'), calendario([ev], site, ev.titulo, agora), contagem);
  }
  limparOrfaos(pasta, new Set(eventos.map((ev) => ev.id)), contagem);
  // O carimbo DTSTAMP usa o dia de referência, não a hora atual, para o
  // arquivo só mudar quando os eventos mudam (commits limpos, sem ruído diário).
  gravar(path.join(pasta, 'agenda.ics'), calendario(futuros, site, site.nome, agora), contagem);
  gravar(path.join(pasta, 'feed.xml'), rss({ site, hoje, idioma }, futuros), contagem);
}

// Arquivos que as páginas pedem para cada cartaz (picture com webp e jpg).
const VARIANTES_CARTAZ = ['.jpg', '.webp', '-640.webp'];

/**
 * Eventos cujo cartaz não está no disco. Sem esta conferência, um evento
 * com `imagem` apontando para arquivo inexistente ia ao ar com a imagem
 * quebrada (o texto alternativo no lugar do cartaz).
 */
export function cartazesFaltando(eventos, raiz = RAIZ) {
  const erros = [];
  for (const ev of eventos) {
    if (!ev.imagem) continue;
    const faltam = VARIANTES_CARTAZ.filter((v) => !fs.existsSync(path.join(raiz, `${ev.imagem}${v}`)));
    if (faltam.length) erros.push({ id: ev.id, problemas: [`cartaz não encontrado: ${faltam.map((v) => `${ev.imagem}${v}`).join(', ')}`] });
  }
  return erros;
}

export function gerar(opcoes) {
  const site = lerJson(path.join(RAIZ, 'dados', 'site.json'));
  const hoje = opcoes.hoje || hojeNoFuso(site.fuso);
  if (opcoes.brutos && opcoes.saida === RAIZ) throw new Error('eventos injetados (testes) exigem --saida fora do repositório');
  const brutos = opcoes.brutos || (opcoes.exemplos ? eventosDeExemplo(hoje) : lerJson(path.join(RAIZ, 'dados', 'eventos.json')).eventos);
  const categorias = new Map(site.categorias.map((c) => [c.id, c]));
  const { eventos, erros } = validarLista(brutos, [...categorias.keys()]);
  if (erros.length) return { erros };
  if (!opcoes.brutos && !opcoes.exemplos) {
    const semCartaz = cartazesFaltando(eventos);
    if (semCartaz.length) return { erros: semCartaz };
  }
  if (opcoes.verificar) return { erros: [], total: eventos.length };

  const saida = opcoes.saida;
  if (saida !== RAIZ) copiarRecursos(saida);
  const contagem = { gravados: 0, removidos: 0 };
  const versao = {
    css: hash(path.join(RAIZ, 'assets', 'css', 'site.css')),
    js: hash(path.join(RAIZ, 'assets', 'js', 'agenda.js')),
  };
  const futuros = eventos.filter((ev) => estaPorVir(ev, hoje)).sort(comparar);
  const limiteAnteriores = somarDias(hoje, -31 * MESES_ANTERIORES);
  const passados = eventos.filter((ev) => !estaPorVir(ev, hoje) && diferencaDias(limiteAnteriores, ultimoDia(ev)) >= 0);
  const base = { site, hoje, categorias, versao };
  const categoriasUsadas = new Set(futuros.map((ev) => ev.categoria));

  for (const idioma of IDIOMAS) {
    gerarIdioma({ ...base, idioma }, { saida, eventos, futuros, passados, categoriasUsadas }, contagem);
  }
  const falhasPrevias = gerarPrevias(base, lerPrevias(opcoes), saida, contagem);
  gravar(path.join(saida, '404.html'), pagina404({ ...base, idioma: 'pt', raiz: '/', inicio: '/' }), contagem);
  gravar(path.join(saida, 'sitemap.xml'), sitemap({ site }, eventos), contagem);
  gravar(path.join(saida, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${site.url}/sitemap.xml\n`, contagem);
  gravar(path.join(saida, 'manifest.webmanifest'), manifesto(site), contagem);
  gravar(path.join(saida, '.nojekyll'), '', contagem);
  const api = apiPublica({ site, hoje }, eventos);
  const apiArquivo = path.join(saida, 'api', 'eventos.json');
  // Só regrava a API quando a lista muda (o campo gerado_em mudaria a cada execução).
  const anterior = fs.existsSync(apiArquivo) ? JSON.parse(fs.readFileSync(apiArquivo, 'utf8')) : null;
  if (!anterior || JSON.stringify(anterior.eventos) !== JSON.stringify(JSON.parse(api).eventos)) gravar(apiArquivo, api, contagem);
  return { erros: [], total: eventos.length, futuros: futuros.length, passados: passados.length, falhasPrevias, ...contagem, saida };
}

function principal() {
  let opcoes;
  try {
    opcoes = argumentos(process.argv.slice(2));
  } catch (erro) {
    console.error(`erro: ${erro.message}`);
    process.exit(2);
  }
  const r = gerar(opcoes);
  if (r.erros.length) {
    console.error('Eventos com problema (o site não foi gerado):');
    for (const e of r.erros) console.error(`- ${e.id}: ${e.problemas.join('; ')}`);
    process.exit(1);
  }
  if (!opcoes.silencioso) {
    if (opcoes.verificar) console.log(`OK: ${r.total} eventos válidos.`);
    else console.log(`OK: ${r.total} eventos (${r.futuros} por vir, ${r.passados} anteriores); ${r.gravados} arquivos gravados, ${r.removidos} páginas removidas em ${r.saida}.`);
  }
  for (const f of r.falhasPrevias || []) console.error(`prévia ${f.token}: ${f.erro}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();
