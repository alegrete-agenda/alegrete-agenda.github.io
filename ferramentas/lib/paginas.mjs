// Modelos das páginas. Tudo é HTML completo, gerado no servidor: a agenda
// funciona sem JavaScript (navegadores antigos, conexões ruins, leitores de
// tela). O agenda.js só acrescenta filtros, busca e a visão de calendário.
//
// O site tem três idiomas (português na raiz, /es/ e /en/). Cada página
// recebe no contexto:
//   idioma  'pt', 'es' ou 'en';
//   raiz    caminho relativo até a raiz do site (assets, imagens);
//   inicio  caminho relativo até a página inicial do idioma (links internos).
// Os eventos já chegam traduzidos (localizar(), em eventos.mjs); os que não
// têm tradução vêm com `traduzido: false` e o texto original marcado em
// lang="pt-BR", com um aviso na página do evento.

import { esc, urlSegura, paragrafos, jsonEmScript } from './html.mjs';
import {
  paraDia, rotuloDia, rotuloRelativo, dataPorExtenso, dataCurta, faixaHorario,
  periodoPorExtenso, isoLocal, diferencaDias,
} from './datas.mjs';
import { diaNaLista, ultimoDia, lugarCompleto, municipioDoEvento } from './eventos.mjs';
import { icone } from './icones.mjs';
import { linkGoogle } from './ics.mjs';
import { IDIOMAS, PREFIXO, CODIGO, LOCALE_OG, t, calendarioDe, textosCliente } from './i18n.mjs';

const COR_TEMA = '#0b2d4f';

function semAcento(texto) {
  return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Texto da interface no idioma da página, com cidade e estado já preenchidos. */
function tx(ctx, chave, valores = {}) {
  return t(ctx.idioma, chave, { cidade: ctx.site.cidade, estado: ctx.site.estado, site: ctx.site.nome, ...valores });
}

/** Campo do site.json no idioma da página (slogan, descrição). */
function textoSite(ctx, campo) {
  const tr = ctx.site.traducoes && ctx.site.traducoes[ctx.idioma];
  return (tr && tr[campo]) || ctx.site[campo];
}

function categoriaDe(ctx, id) {
  return ctx.categorias.get(id) || ctx.categorias.get('outros');
}

function nomeCategoria(ctx, cat) {
  return (ctx.idioma !== 'pt' && cat[ctx.idioma]) || cat.nome;
}

/** Atributo lang para um campo do evento que ficou no original (sem tradução). */
function langCampo(ctx, ev, campo) {
  return ctx.idioma !== 'pt' && (ev.originais || []).includes(campo) ? ' lang="pt-BR"' : '';
}

function anoDe(ctx) {
  return paraDia(ctx.hoje).getUTCFullYear();
}

/** Endereço absoluto de uma página neutra ("eventos/x/") num idioma. */
export function urlPagina(site, idioma, caminho) {
  return `${site.url}/${PREFIXO[idioma]}${caminho}`;
}

// ------------------------------------------------------------------ layout

/**
 * Primeira visita na versão em português: quem já escolheu outro idioma
 * (ou chegou com ?lang=es, como nos links do alegrete.org) ou usa o
 * navegador em espanhol ou inglês vai para a mesma página no seu idioma.
 * Robôs de busca ficam no português, que é a versão principal.
 */
function scriptIdioma(ctx, caminho) {
  return `<script>
(function () {
  try {
    const pedido = /[?&]lang=(pt|es|en)\\b/.exec(window.location.search);
    let idioma = pedido ? pedido[1] : window.localStorage.getItem('alegrete-lang');
    if (pedido) window.localStorage.setItem('alegrete-lang', idioma);
    if (!idioma && !/bot|crawl|spider|slurp|lighthouse|headless/i.test(navigator.userAgent)) {
      const nav = String(navigator.language || '').slice(0, 2).toLowerCase();
      if (nav === 'es' || nav === 'en') idioma = nav;
    }
    if (idioma === 'es' || idioma === 'en') window.location.replace('${ctx.raiz}' + idioma + '/${caminho}' + window.location.search + window.location.hash);
    // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
  } catch (e) {
    // Sem localStorage (navegação privada antiga): fica no português.
  }
})();
</script>
`;
}

function alternativas(ctx, pagina) {
  if (pagina.semAlternativas) return '';
  const links = IDIOMAS.map((i) => `<link rel="alternate" hreflang="${CODIGO[i]}" href="${esc(urlPagina(ctx.site, i, pagina.caminho))}">`);
  links.push(`<link rel="alternate" hreflang="x-default" href="${esc(urlPagina(ctx.site, 'pt', pagina.caminho))}">`);
  return `${links.join('\n')}\n`;
}

function seletorIdioma(ctx, pagina) {
  const caminho = pagina.semAlternativas ? '' : pagina.caminho;
  const itens = IDIOMAS.map((i) => {
    const atual = i === ctx.idioma ? ' aria-current="true"' : '';
    const href = `${ctx.raiz}${PREFIXO[i]}${caminho}` || './';
    return `<a class="idiomas__item" href="${esc(href)}" hreflang="${CODIGO[i]}" lang="${CODIGO[i]}" title="${esc(t(i, 'nome_idioma'))}" data-idioma="${i}"${atual}>${i.toUpperCase()}</a>`;
  });
  return `<nav class="idiomas" aria-label="${esc(tx(ctx, 'menu_idioma'))}">${itens.join('')}</nav>`;
}

export function layout(ctx, pagina) {
  const { site, raiz, inicio, versao, idioma } = ctx;
  const titulo = pagina.titulo ? `${pagina.titulo} | ${site.nome}` : tx(ctx, 'titulo_padrao');
  const descricao = pagina.descricao || textoSite(ctx, 'descricao');
  const canonica = pagina.semAlternativas ? `${site.url}/${pagina.caminho}` : urlPagina(site, idioma, pagina.caminho);
  const imagemOg = pagina.imagem ? `${site.url}/${pagina.imagem}` : `${site.url}/assets/img/compartilhar.png`;
  const atual = (nome) => (pagina.menu === nome ? ' aria-current="page"' : '');
  const outrosLocales = IDIOMAS.filter((i) => i !== idioma).map((i) => `<meta property="og:locale:alternate" content="${LOCALE_OG[i]}">`).join('\n');
  const home = inicio || './';
  return `<!DOCTYPE html>
<html lang="${CODIGO[idioma]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
${idioma === 'pt' && !pagina.semAlternativas ? scriptIdioma(ctx, pagina.caminho) : ''}<meta name="description" content="${esc(descricao)}">
<link rel="canonical" href="${esc(canonica)}">
${alternativas(ctx, pagina)}<meta name="theme-color" content="${COR_TEMA}">
<meta name="color-scheme" content="light dark">
<meta property="og:type" content="${pagina.ogTipo || 'website'}">
<meta property="og:site_name" content="${esc(site.nome)}">
<meta property="og:locale" content="${LOCALE_OG[idioma]}">
${outrosLocales}
<meta property="og:title" content="${esc(pagina.titulo || site.nome)}">
<meta property="og:description" content="${esc(descricao)}">
<meta property="og:url" content="${esc(canonica)}">
<meta property="og:image" content="${esc(imagemOg)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${raiz}assets/img/icone.svg" type="image/svg+xml">
<link rel="icon" href="${raiz}assets/img/icone-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${raiz}assets/img/icone-180.png">
<link rel="manifest" href="${raiz}manifest.webmanifest">
<link rel="alternate" type="application/rss+xml" title="${esc(site.nome)}" href="${inicio}feed.xml">
<link rel="alternate" type="text/calendar" title="${esc(site.nome)}" href="${inicio}agenda.ics">
<link rel="preload" href="${raiz}assets/fonts/archivo-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${raiz}assets/fonts/fraunces-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${raiz}assets/css/site.css?v=${versao.css}">
<script defer src="${raiz}assets/js/agenda.js?v=${versao.js}"></script>
<script type="application/json" id="textos-agenda">${jsonEmScript(textosCliente(idioma))}</script>
${pagina.cabecaExtra || ''}</head>
<body class="pagina-${pagina.tipo}">
<a class="pular" href="#conteudo">${esc(tx(ctx, 'pular'))}</a>
<header class="topo">
  <div class="faixa topo__barra">
    <a class="marca" href="${home}">${logoVisit(raiz)}<span class="marca__nome">Agenda</span></a>
    <nav class="menu" aria-label="${esc(tx(ctx, 'menu_principal'))}">
      <ul>
        <li><a href="${home}"${atual('inicio')}>${esc(tx(ctx, 'menu_proximos'))}</a></li>
        <li><a href="${inicio}anteriores/"${atual('anteriores')}>${esc(tx(ctx, 'menu_anteriores'))}</a></li>
        <li data-menu-minha hidden><a href="${home}?visao=minha#t-agenda">${icone('estrela')} ${esc(tx(ctx, 'menu_minha'))} <span class="contador" data-contador hidden></span></a></li>
        ${linkExplore(ctx)}
        <li><a class="menu__destaque" href="${inicio}divulgue/"${atual('divulgue')}>${esc(tx(ctx, 'menu_divulgue'))}</a></li>
      </ul>
    </nav>
    ${seletorIdioma(ctx, pagina)}
  </div>
</header>
<main id="conteudo">
${pagina.corpo}
</main>
${rodape(ctx)}
</body>
</html>
`;
}

// Atalho para o alegrete.org no menu: quem chega só pela agenda já vê o guia
// de turismo da cidade. Abre em nova aba (o título avisa) e leva o idioma.
function linkExplore(ctx) {
  const { site, idioma } = ctx;
  if (!site.portal_turismo) return '';
  const url = `${esc(urlSegura(site.portal_turismo))}${idioma === 'pt' ? '' : `?lang=${idioma}`}`;
  return `<li><a class="menu__externo" href="${url}" rel="noopener" target="_blank" title="${esc(tx(ctx, 'menu_explore_titulo'))}">${esc(tx(ctx, 'menu_explore'))} ${icone('externo')}</a></li>`;
}

// Logos oficiais do turismo de Alegrete, as mesmas do alegrete.org: Visit
// Alegrete no cabeçalho (versão clara no tema escuro) e Alegrete Baita Chão
// no rodapé. Largura e altura no tamanho exibido, para o logo não estourar se
// o CSS atrasar.
function logoVisit(raiz) {
  const pasta = `${raiz}assets/img/marca/`;
  return `<picture><source srcset="${pasta}visit-alegrete-clara.png" media="(prefers-color-scheme: dark)"><img class="marca__logo" src="${pasta}visit-alegrete.png" alt="Visit Alegrete" width="113" height="42"></picture>`;
}

function rodape(ctx) {
  const { site, inicio, hoje, idioma } = ctx;
  const turismo = site.portal_turismo
    ? `<li><a href="${esc(urlSegura(site.portal_turismo))}${idioma === 'pt' ? '' : `?lang=${idioma}`}" rel="noopener" target="_blank">${esc(tx(ctx, 'rodape_turismo'))}</a></li>`
    : '';
  return `<footer class="rodape">
  <div class="faixa rodape__grade">
    <div class="rodape__marca">
      <img class="rodape__logo" src="${ctx.raiz}assets/img/marca/alegrete-baita-chao-branca.png" alt="Alegrete Baita Chão: Um Baita Destino" width="200" height="82" loading="lazy">
      <p class="rodape__nome">Agenda <strong>${esc(site.cidade)}</strong></p>
      <p>${esc(tx(ctx, 'rodape_texto'))}</p>
    </div>
    <nav aria-label="${esc(tx(ctx, 'rodape_navegue'))}">
      <h2 class="rodape__titulo">${esc(tx(ctx, 'rodape_navegue'))}</h2>
      <ul>
        <li><a href="${inicio || './'}">${esc(tx(ctx, 'rodape_proximos'))}</a></li>
        <li><a href="${inicio}anteriores/">${esc(tx(ctx, 'rodape_anteriores'))}</a></li>
        <li><a href="${inicio}divulgue/">${esc(tx(ctx, 'menu_divulgue'))}</a></li>
        ${turismo}
        <li><a href="${esc(site.portal_municipio)}" rel="noopener" target="_blank">${esc(tx(ctx, 'rodape_portal'))}</a></li>
      </ul>
    </nav>
    <div>
      <h2 class="rodape__titulo">${esc(tx(ctx, 'rodape_leve'))}</h2>
      <ul>
        <li><a href="${inicio}divulgue/#assinar">${icone('calendario')} ${esc(tx(ctx, 'rodape_assinar'))}</a></li>
        <li><a href="${inicio}feed.xml">${icone('rss')} ${esc(tx(ctx, 'rodape_rss'))}</a></li>
        <li><a href="${ctx.raiz}api/eventos.json">${icone('dados')} ${esc(tx(ctx, 'rodape_dados'))}</a></li>
      </ul>
    </div>
  </div>
  <div class="faixa rodape__base">
    <p>${esc(tx(ctx, 'rodape_atualizado', { data: dataPorExtenso(hoje, { semana: false, idioma }) }))}</p>
  </div>
</footer>`;
}

// ------------------------------------------------------------------ peças

function imagemEvento(ctx, ev, { classe, carregar = 'lazy', tamanhos = '(min-width: 48em) 22rem, 6rem' }) {
  const cat = categoriaDe(ctx, ev.categoria);
  if (!ev.imagem) {
    return `<div class="${classe} ${classe}--vazia" aria-hidden="true"><span>${esc(nomeCategoria(ctx, cat))}</span></div>`;
  }
  const largura = ev.imagem_largura || 1200;
  const altura = ev.imagem_altura || 1200;
  return `<picture class="${classe}">
  <source type="image/webp" srcset="${ctx.raiz}${esc(ev.imagem)}-640.webp 640w, ${ctx.raiz}${esc(ev.imagem)}.webp 1200w" sizes="${tamanhos}">
  <img src="${ctx.raiz}${esc(ev.imagem)}.jpg" alt="${esc(ev.imagem_alt || '')}" width="${largura}" height="${altura}" loading="${carregar}" decoding="async">
</picture>`;
}

function selos(ctx, ev) {
  const s = [];
  if (ev.situacao === 'cancelado') s.push(`<span class="selo selo--cancelado">${esc(tx(ctx, 'cancelado'))}</span>`);
  if (ev.situacao === 'adiado') s.push(`<span class="selo selo--adiado">${esc(tx(ctx, 'adiado'))}</span>`);
  if (ev.gratuito === true) s.push(`<span class="selo selo--gratis">${esc(tx(ctx, 'gratuito'))}</span>`);
  if (ev.data_fim && diferencaDias(ctx.hoje, ev.data_inicio) < 0) s.push(`<span class="selo selo--andamento">${esc(tx(ctx, 'andamento'))}</span>`);
  return s.length ? `<p class="cartao__selos">${s.join(' ')}</p>` : '';
}

function textoBusca(ctx, ev) {
  const cat = categoriaDe(ctx, ev.categoria);
  const partes = [ev.titulo, ev.titulo_pt, ev.resumo, ev.local.nome, ev.local.bairro, ev.local.endereco, ev.organizador, nomeCategoria(ctx, cat), cat.nome];
  return semAcento([...new Set(partes.filter(Boolean))].join(' '));
}

function linkEvento(ctx, ev) {
  return `${ctx.inicio}eventos/${esc(ev.id)}/`;
}

/** Cartão de evento da lista. `nivel` é o nível de título dentro da seção. */
export function cartao(ctx, ev, { nivel = 4, compacto = false, salvar = true } = {}) {
  const cat = categoriaDe(ctx, ev.categoria);
  const d = paraDia(ev.data_inicio);
  const cal = calendarioDe(ctx.idioma);
  const fim = ev.data_fim ? ` <span class="cartao__ate">${esc(tx(ctx, 'ate', { data: dataCurta(ev.data_fim, ctx.idioma) }))}</span>` : '';
  const quando = compacto ? `${dataPorExtenso(ev.data_inicio, { semana: false, anoReferencia: anoDe(ctx), idioma: ctx.idioma })}, ` : '';
  const atributos = [
    'data-evento',
    `data-id="${esc(ev.id)}"`,
    `data-inicio="${ev.data_inicio}"`,
    `data-fim="${ultimoDia(ev)}"`,
    `data-categoria="${esc(ev.categoria)}"`,
    `data-gratuito="${ev.gratuito === true ? '1' : '0'}"`,
    `data-busca="${esc(textoBusca(ctx, ev))}"`,
    `data-titulo="${esc(ev.titulo)}"`,
  ].join(' ');
  // Estrela de "minha agenda": fora do link (botão dentro de <a> é inválido) e
  // escondida até o agenda.js confirmar que o navegador guarda a seleção.
  const botaoSalvar = salvar
    ? `\n  <button type="button" class="salvar" data-salvar="${esc(ev.id)}" aria-pressed="false" aria-label="${esc(tx(ctx, 'salvar_rotulo', { titulo: ev.titulo }))}" hidden>${icone('estrela')}</button>`
    : '';
  const classes = ['cartao', compacto ? 'cartao--compacto' : '', ev.situacao === 'cancelado' ? 'cartao--cancelado' : '', salvar ? 'cartao--salvavel' : ''].filter(Boolean).join(' ');
  return `<li class="${classes}" ${atributos} style="--cor-cat:${esc(cat.cor)}">
  <a class="cartao__link" href="${linkEvento(ctx, ev)}">
    ${imagemEvento(ctx, ev, { classe: 'cartao__img' })}
    <span class="cartao__data" aria-hidden="true"><span class="cartao__dia">${d.getUTCDate()}</span><span class="cartao__mes">${esc(cal.mesesCurtos[d.getUTCMonth()])}</span></span>
    <div class="cartao__corpo">
      <span class="cartao__cat">${esc(nomeCategoria(ctx, cat))}</span>
      <h${nivel} class="cartao__titulo"${langCampo(ctx, ev, 'titulo')}>${esc(ev.titulo)}</h${nivel}>
      <span class="cartao__info">${icone('relogio')}<span>${esc(quando)}${esc(faixaHorario(ev, ctx.idioma))}${fim}</span></span>
      <span class="cartao__info">${icone('pino')}<span>${esc(ev.local.nome)}${ev.local.bairro ? `, ${esc(ev.local.bairro)}` : ''}</span></span>
      ${selos(ctx, ev)}
    </div>
  </a>${botaoSalvar}
</li>`;
}

function horizonte() {
  return `<svg class="capa__horizonte" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M0 70c120-30 260-46 420-30s300 40 470 24 330-62 550-38v114H0z" class="capa__coxilha1"/><path d="M0 92c180-24 340-26 520-8s340 26 520 6 260-24 400-10v40H0z" class="capa__coxilha2"/></svg>`;
}

// ------------------------------------------------------------------ início

function blocoFiltros(ctx) {
  const opcoes = [...ctx.categorias.values()]
    .filter((c) => ctx.categoriasUsadas.has(c.id))
    .map((c) => `<option value="${esc(c.id)}">${esc(nomeCategoria(ctx, c))}</option>`)
    .join('');
  const chip = (periodo, chave, ligado = false) => `<button type="button" class="chip" data-periodo="${periodo}" aria-pressed="${ligado}">${esc(tx(ctx, chave))}</button>`;
  return `<div class="filtros" data-filtros hidden>
    <div class="filtros__periodos" role="group" aria-label="${esc(tx(ctx, 'periodo'))}">
      ${chip('todos', 'todos', true)}
      ${chip('hoje', 'hoje')}
      ${chip('fds', 'fds')}
      ${chip('7', 'sete_dias')}
      ${chip('mes', 'este_mes')}
    </div>
    <div class="filtros__linha">
      <label class="campo">
        <span class="campo__rotulo">${esc(tx(ctx, 'categoria'))}</span>
        <select data-filtro-categoria><option value="">${esc(tx(ctx, 'todas_categorias'))}</option>${opcoes}</select>
      </label>
      <label class="alternar"><input type="checkbox" data-filtro-gratuito> <span>${esc(tx(ctx, 'so_gratuitos'))}</span></label>
      <button type="button" class="botao-texto" data-limpar hidden>${esc(tx(ctx, 'limpar'))}</button>
    </div>
  </div>`;
}

function listaPorDia(ctx, futuros) {
  const { hoje, idioma } = ctx;
  const porDia = new Map();
  for (const ev of futuros) {
    const dia = diaNaLista(ev, hoje);
    if (!porDia.has(dia)) porDia.set(dia, []);
    porDia.get(dia).push(ev);
  }
  return [...porDia.keys()]
    .sort()
    .map((dia) => {
      const extenso = dataPorExtenso(dia, { anoReferencia: anoDe(ctx), idioma });
      const rotulo = rotuloDia(dia, hoje, idioma);
      const sub = rotuloRelativo(rotulo) ? `<span class="dia__sub">${esc(extenso)}</span>` : '';
      return `<section class="dia" data-dia="${dia}" aria-labelledby="dia-${dia}">
  <h3 class="dia__titulo" id="dia-${dia}"><time datetime="${dia}">${esc(rotulo)}</time>${sub}</h3>
  <ul class="cartoes">
${porDia.get(dia).map((ev) => cartao(ctx, ev)).join('\n')}
  </ul>
</section>`;
    })
    .join('\n');
}

function blocoDestaques(ctx, futuros) {
  const destaques = futuros.filter((ev) => ev.destaque && ev.situacao !== 'cancelado').slice(0, 8);
  if (!destaques.length) return '';
  return `<section class="destaques" aria-labelledby="t-destaques">
  <div class="faixa">
    <h2 id="t-destaques" class="secao__titulo">${esc(tx(ctx, 'destaques'))}</h2>
    <ul class="destaques__trilho">
${destaques.map((ev) => cartao(ctx, ev, { nivel: 3, compacto: true })).join('\n')}
    </ul>
  </div>
</section>`;
}

function blocoVazio(ctx, total) {
  return `<div class="vazio" data-vazio${total ? ' hidden' : ''}>
    <p class="vazio__titulo">${esc(tx(ctx, total ? 'vazio_filtro' : 'vazio'))}</p>
    <p>${esc(tx(ctx, total ? 'vazio_filtro_dica' : 'vazio_dica'))}</p>
    <p><a class="botao" href="${ctx.inicio}divulgue/">${esc(tx(ctx, 'menu_divulgue'))}</a></p>
  </div>`;
}

export function paginaInicio(ctx, futuros) {
  const { site } = ctx;
  const total = futuros.length;
  const resumo = total === 0 ? tx(ctx, 'resumo_zero') : total === 1 ? tx(ctx, 'resumo_um') : tx(ctx, 'resumo_n', { n: total });
  const corpo = `<section class="capa" aria-labelledby="titulo-capa">
  <div class="faixa capa__interno">
    <p class="capa__sobretitulo">${esc(tx(ctx, 'sobretitulo'))}</p>
    <h1 id="titulo-capa" class="capa__titulo">${esc(tx(ctx, 'capa_titulo', { cidade: '\u0000' })).replace('\u0000', `<span>${esc(site.cidade)}</span>`)}</h1>
    <p class="capa__texto">${esc(tx(ctx, 'capa_texto', { slogan: textoSite(ctx, 'slogan') }))}</p>
    <form class="busca" role="search" action="./" method="get" data-busca-form>
      <label class="sr" for="q">${esc(tx(ctx, 'buscar_rotulo'))}</label>
      <span class="busca__campo">${icone('busca')}<input id="q" name="q" type="search" placeholder="${esc(tx(ctx, 'buscar_dica'))}" autocomplete="off" data-filtro-busca></span>
      <button type="submit" class="botao botao--sol">${esc(tx(ctx, 'buscar'))}</button>
    </form>
  </div>
  ${horizonte()}
</section>
${blocoDestaques(ctx, futuros)}
<section class="agenda" aria-labelledby="t-agenda">
  <div class="faixa">
    <div class="agenda__cabeca">
      <h2 id="t-agenda" class="secao__titulo">${esc(tx(ctx, 'proximos'))}</h2>
      <div class="visoes" role="group" aria-label="${esc(tx(ctx, 'visoes'))}" data-visoes hidden>
        <button type="button" class="visoes__botao" data-visao="lista" aria-pressed="true">${icone('lista')}<span>${esc(tx(ctx, 'lista'))}</span></button>
        <button type="button" class="visoes__botao" data-visao="calendario" aria-pressed="false">${icone('calendario')}<span>${esc(tx(ctx, 'calendario'))}</span></button>
        <button type="button" class="visoes__botao" data-visao="minha" aria-pressed="false">${icone('estrela')}<span>${esc(tx(ctx, 'menu_minha'))}</span> <span class="contador" data-contador hidden></span></button>
      </div>
    </div>
    ${blocoFiltros(ctx)}
    ${blocoMinha(ctx)}
    <p class="agenda__resumo" data-resumo aria-live="polite">${esc(resumo)}</p>
    <div class="calendario" data-calendario hidden></div>
    <div class="lista lista--dias" data-lista>
${listaPorDia(ctx, futuros)}
    </div>
    ${blocoVazio(ctx, total)}
  </div>
</section>
${blocoConheca(ctx)}
${chamada(ctx)}`;

  const listaLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: futuros.slice(0, 30).map((ev, i) => ({ '@type': 'ListItem', position: i + 1, url: urlPagina(site, ctx.idioma, `eventos/${ev.id}/`) })),
  };
  return layout(ctx, {
    tipo: 'inicio',
    menu: 'inicio',
    caminho: '',
    corpo,
    cabecaExtra: `<script type="application/ld+json">${jsonEmScript(listaLd)}</script>\n${scriptDados(ctx, futuros)}`,
  });
}

/** Deslocamento do fuso em minutos ("-03:00" vira -180), para o .ics montado no navegador. */
function minutosDoFuso(fuso) {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(fuso || '');
  if (!m) return -180;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/**
 * Dados dos eventos para o navegador: a "minha agenda" monta com eles o
 * arquivo .ics, o texto do e-mail e do WhatsApp e a imagem do Instagram.
 * Datas e horários já vêm escritos no idioma da página.
 */
export function dadosCliente(ctx, eventos) {
  const { site, idioma } = ctx;
  return {
    cidade: site.cidade,
    estado: site.estado,
    inicio: urlPagina(site, idioma, ''),
    fusoMin: minutosDoFuso(site.fuso),
    eventos: eventos.map((ev) => {
      const cat = categoriaDe(ctx, ev.categoria);
      const dado = {
        id: ev.id,
        t: ev.titulo,
        q: periodoPorExtenso(ev, anoDe(ctx), idioma),
        h: faixaHorario(ev, idioma),
        l: [ev.local.nome, ev.local.bairro].filter(Boolean).join(', '),
        e: lugarCompleto(ev, site, [ev.local.nome, ev.local.endereco, ev.local.bairro]),
        u: urlPagina(site, idioma, `eventos/${ev.id}/`),
        r: ev.resumo || '',
        c: cat.cor,
        k: nomeCategoria(ctx, cat),
        di: ev.data_inicio,
        df: ev.data_fim || '',
        hi: ev.hora_inicio || '',
        hf: ev.hora_fim || '',
      };
      if (ev.imagem) dado.img = `${ctx.raiz}${ev.imagem}.jpg`;
      if (ev.situacao === 'cancelado') dado.x = 1;
      return dado;
    }),
  };
}

function scriptDados(ctx, eventos) {
  return `<script type="application/json" id="dados-eventos">${jsonEmScript(dadosCliente(ctx, eventos))}</script>\n`;
}

/** Painel "Minha agenda": aparece na visão de mesmo nome, montado pelo agenda.js. */
function blocoMinha(ctx) {
  return `<div class="minha" data-minha hidden>
      <p class="minha__texto">${esc(tx(ctx, 'minha_texto'))}</p>
      <div class="aviso minha__recebida" data-minha-recebida hidden>
        <p>${esc(tx(ctx, 'minha_recebida'))}</p>
        <button type="button" class="botao botao--sol" data-acao="importar">${icone('estrela')} ${esc(tx(ctx, 'minha_importar'))}</button>
      </div>
      <p class="minha__vazia" data-minha-vazia hidden>${esc(tx(ctx, 'minha_vazia'))}</p>
      <div class="minha__acoes" data-minha-acoes hidden>
        <section class="minha__bloco" aria-labelledby="t-minha-levar">
          <h3 id="t-minha-levar" class="acoes__titulo">${esc(tx(ctx, 'minha_levar'))}</h3>
          <p class="acoes__grupo"><button type="button" class="botao botao--sol" data-acao="ics">${icone('baixar')} ${esc(tx(ctx, 'minha_baixar'))}</button></p>
          <p class="minha__dica">${esc(tx(ctx, 'minha_baixar_dica'))}</p>
        </section>
        <section class="minha__bloco" aria-labelledby="t-minha-enviar">
          <h3 id="t-minha-enviar" class="acoes__titulo">${esc(tx(ctx, 'minha_enviar'))}</h3>
          <form class="minha__envio" data-envio="email">
            <label class="campo"><span class="campo__rotulo">${esc(tx(ctx, 'email_rotulo'))}</span><input type="email" name="email" autocomplete="email" data-campo-email></label>
            <button type="submit" class="botao botao--contorno">${icone('email')} ${esc(tx(ctx, 'enviar_email'))}</button>
          </form>
          <form class="minha__envio" data-envio="whatsapp">
            <label class="campo"><span class="campo__rotulo">${esc(tx(ctx, 'whatsapp_rotulo'))}</span><input type="tel" name="whatsapp" autocomplete="tel" inputmode="tel" data-campo-whatsapp></label>
            <button type="submit" class="botao botao--whatsapp">${icone('mensagem')} ${esc(tx(ctx, 'enviar_whatsapp'))}</button>
          </form>
        </section>
        <section class="minha__bloco" aria-labelledby="t-minha-espalhe">
          <h3 id="t-minha-espalhe" class="acoes__titulo">${esc(tx(ctx, 'minha_espalhe'))}</h3>
          <p class="acoes__grupo">
            <button type="button" class="botao botao--instagram" data-acao="story">${icone('instagram')} ${esc(tx(ctx, 'story_instagram'))}</button>
            <button type="button" class="botao botao--contorno" data-acao="compartilhar" hidden>${icone('compartilhar')} ${esc(tx(ctx, 'compartilhar'))}</button>
            <button type="button" class="botao botao--contorno" data-acao="link">${icone('link')} ${esc(tx(ctx, 'copiar_selecao'))}</button>
          </p>
        </section>
        <p><button type="button" class="botao-texto" data-acao="limpar">${esc(tx(ctx, 'minha_limpar'))}</button></p>
      </div>
    </div>`;
}

/** Link do portal de turismo da cidade (alegrete.org), no idioma da página. */
function urlTurismo(ctx, caminho = '') {
  const base = urlSegura(ctx.site.portal_turismo).replace(/\/+$/, '');
  return `${base}/${caminho}${ctx.idioma === 'pt' ? '' : `?lang=${ctx.idioma}`}`;
}

/** Faixa de divulgação do alegrete.org: mais informações sobre a cidade. */
function blocoConheca(ctx) {
  if (!ctx.site.portal_turismo) return '';
  const { cidade } = ctx.site;
  return `<section class="conheca" aria-labelledby="t-conheca">
  <div class="faixa conheca__grade">
    <div>
      <p class="conheca__sobretitulo">${esc(tx(ctx, 'conheca_sobretitulo'))}</p>
      <h2 id="t-conheca" class="conheca__titulo">${esc(tx(ctx, 'conheca_titulo', { cidade }))}</h2>
      <p>${esc(tx(ctx, 'conheca_texto', { cidade }))}</p>
    </div>
    <p class="conheca__acoes">
      <a class="botao botao--sol" href="${esc(urlTurismo(ctx))}" rel="noopener" target="_blank">${esc(tx(ctx, 'conheca_botao'))} ${icone('seta')}</a>
      <a class="conheca__link" href="${esc(urlTurismo(ctx, 'eventos.html'))}" rel="noopener" target="_blank">${esc(tx(ctx, 'conheca_eventos'))}</a>
    </p>
  </div>
</section>`;
}

function chamada(ctx) {
  return `<section class="chamada" aria-labelledby="t-chamada">
  <div class="faixa chamada__grade">
    <div>
      <h2 id="t-chamada" class="chamada__titulo">${esc(tx(ctx, 'chamada_titulo'))}</h2>
      <p>${esc(tx(ctx, 'chamada_texto'))}</p>
    </div>
    <p class="chamada__acoes"><a class="botao botao--sol" href="${ctx.inicio}divulgue/">${esc(tx(ctx, 'como_divulgar'))} ${icone('seta')}</a></p>
  </div>
</section>`;
}

// ------------------------------------------------------------------ evento

function linhaFicha(rotulo, ico, conteudo) {
  return `<div class="ficha__item"><dt>${icone(ico)}<span>${esc(rotulo)}</span></dt><dd>${conteudo}</dd></div>`;
}

function contatos(ev) {
  const c = ev.contato || {};
  const itens = [];
  if (c.whatsapp) {
    const numero = c.whatsapp.replace(/\D/g, '');
    const completo = numero.length <= 11 ? `55${numero}` : numero;
    itens.push(`<a href="https://wa.me/${completo}" rel="noopener" target="_blank">WhatsApp ${esc(c.whatsapp)}</a>`);
  }
  if (c.telefone) itens.push(`<a href="tel:+55${esc(c.telefone.replace(/\D/g, '').replace(/^55/, ''))}">${esc(c.telefone)}</a>`);
  if (c.email) itens.push(`<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`);
  if (c.instagram) {
    const perfil = c.instagram.replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/.*$/, '');
    itens.push(`<a href="https://instagram.com/${esc(perfil)}" rel="noopener" target="_blank">@${esc(perfil)}</a>`);
  }
  if (c.site && urlSegura(c.site)) itens.push(`<a href="${esc(urlSegura(c.site))}" rel="noopener" target="_blank">${esc(c.site.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>`);
  return itens.join('<br>');
}

function eventoLd(ctx, ev) {
  const { site } = ctx;
  const situacao = { confirmado: 'EventScheduled', adiado: 'EventPostponed', cancelado: 'EventCancelled' }[ev.situacao];
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: ev.titulo,
    inLanguage: ev.traduzido === false ? CODIGO.pt : CODIGO[ctx.idioma],
    startDate: isoLocal(ev.data_inicio, ev.hora_inicio, site.fuso),
    eventStatus: `https://schema.org/${situacao}`,
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: ev.local.nome,
      address: {
        '@type': 'PostalAddress',
        streetAddress: ev.local.endereco || undefined,
        addressLocality: municipioDoEvento(ev, site).cidade,
        addressRegion: municipioDoEvento(ev, site).estado,
        addressCountry: 'BR',
      },
    },
    url: urlPagina(site, ctx.idioma, `eventos/${ev.id}/`),
  };
  if (ev.data_fim || ev.hora_fim) ld.endDate = isoLocal(ev.data_fim || ev.data_inicio, ev.hora_fim, site.fuso);
  if (ev.resumo || ev.descricao) ld.description = ev.resumo || ev.descricao.slice(0, 300);
  if (ev.imagem) ld.image = [`${site.url}/${ev.imagem}.jpg`];
  if (ev.organizador) ld.organizer = { '@type': 'Organization', name: ev.organizador };
  if (ev.gratuito === true) ld.isAccessibleForFree = true;
  return ld;
}

function avisosEvento(ctx, ev, passado) {
  const avisos = [];
  const lang = langCampo(ctx, ev, 'observacao');
  const obs = ev.observacao ? ` <span${lang}>${esc(ev.observacao)}</span>` : '';
  if (ctx.idioma !== 'pt' && ev.traduzido === false) avisos.push(`<p class="aviso aviso--idioma" role="note">${esc(tx(ctx, 'so_portugues'))}</p>`);
  if (ev.situacao === 'cancelado') avisos.push(`<p class="aviso aviso--cancelado" role="note"><strong>${esc(tx(ctx, 'ev_cancelado'))}</strong>${obs}</p>`);
  else if (ev.situacao === 'adiado') avisos.push(`<p class="aviso aviso--adiado" role="note"><strong>${esc(tx(ctx, 'ev_adiado'))}</strong>${obs || ` ${esc(tx(ctx, 'aguarde_data'))}`}</p>`);
  else if (ev.observacao) avisos.push(`<p class="aviso" role="note"${lang}>${esc(ev.observacao)}</p>`);
  if (passado) avisos.push(`<p class="aviso aviso--passado" role="note">${esc(tx(ctx, 'ja_aconteceu'))}</p>`);
  return avisos;
}

/** Faixa da prévia: avisa que não está publicada e, com o número da Agenda, traz os botões de decisão. */
function avisoPrevia(ctx, previa) {
  const numero = String(previa.whatsapp || (ctx.site.divulgacao && ctx.site.divulgacao.whatsapp) || '').replace(/\D/g, '');
  const acao = (rotulo, texto, classe) => `<a class="botao ${classe}" href="https://wa.me/${numero}?text=${encodeURIComponent(texto)}" rel="noopener">${esc(rotulo)}</a>`;
  const botoes = numero
    ? `<p class="previa__acoes">${acao(tx(ctx, 'previa_aprovar'), `aprovar ${previa.numero}`, 'botao--sol')} ${acao(tx(ctx, 'previa_ajustar'), `editar ${previa.numero} `, 'botao--contorno')} ${acao(tx(ctx, 'previa_rejeitar'), `rejeitar ${previa.numero} `, 'botao--contorno')}</p>`
    : '';
  return `<div class="aviso aviso--previa" role="note"><p><strong>${esc(tx(ctx, 'previa_aviso', { numero: previa.numero }))}</strong></p><p>${esc(tx(ctx, 'previa_instrucao', { numero: previa.numero }))}</p>${botoes}</div>
      `;
}

function linkMapa(site, ev, lugar) {
  const busca = encodeURIComponent(lugarCompleto(ev, site, lugar));
  return urlSegura(ev.local.mapa) || `https://www.google.com/maps/search/?api=1&query=${busca}`;
}

function fichaDoEvento(ctx, ev) {
  const { site, idioma } = ctx;
  // Sem repetir: "Centro" no endereço e no bairro aparece uma vez só.
  const lugar = [...new Set([ev.local.nome, ev.local.endereco, ev.local.bairro].filter(Boolean))];
  const ficha = [
    linhaFicha(tx(ctx, 'quando'), 'calendario', `<time datetime="${isoLocal(ev.data_inicio, ev.hora_inicio, site.fuso)}">${esc(periodoPorExtenso(ev, anoDe(ctx), idioma))}</time><br>${esc(faixaHorario(ev, idioma))}`),
    linhaFicha(tx(ctx, 'onde'), 'pino', `${lugar.map(esc).join('<br>')}<br><a href="${esc(linkMapa(site, ev, lugar))}" rel="noopener" target="_blank">${esc(tx(ctx, 'como_chegar'))}</a>`),
  ];
  if (ev.preco || ev.gratuito !== null) {
    const valor = ev.preco ? `<span${langCampo(ctx, ev, 'preco')}>${esc(ev.preco)}</span>` : esc(tx(ctx, ev.gratuito ? 'gratuito' : 'pago'));
    ficha.push(linhaFicha(tx(ctx, 'valor'), 'moeda', valor));
  }
  if (ev.organizador) ficha.push(linhaFicha(tx(ctx, 'organizacao'), 'pessoas', esc(ev.organizador)));
  const ctt = contatos(ev);
  if (ctt) ficha.push(linhaFicha(tx(ctx, 'contato'), 'telefone', ctt));
  return ficha;
}

function acoesEvento(ctx, ev) {
  const { site, idioma } = ctx;
  const url = urlPagina(site, idioma, `eventos/${ev.id}/`);
  const textoCompartilhar = tx(ctx, 'compartilhar_texto', { titulo: ev.titulo, quando: periodoPorExtenso(ev, anoDe(ctx), idioma), url });
  const rotuloLink = ev.link_rotulo || tx(ctx, 'link_padrao');
  const textoCurto = tx(ctx, 'compartilhar_texto', { titulo: ev.titulo, quando: periodoPorExtenso(ev, anoDe(ctx), idioma), url: '' }).replace(/:\s*$/, '');
  const assunto = tx(ctx, 'email_assunto', { titulo: ev.titulo });
  const u = encodeURIComponent(url);
  const redes = [
    `<a class="botao botao--rede" href="https://www.facebook.com/sharer/sharer.php?u=${u}" rel="noopener" target="_blank">${icone('facebook')} Facebook</a>`,
    `<a class="botao botao--rede" href="https://t.me/share/url?url=${u}&amp;text=${encodeURIComponent(textoCurto)}" rel="noopener" target="_blank">${icone('telegram')} Telegram</a>`,
    `<a class="botao botao--rede" href="https://twitter.com/intent/tweet?text=${encodeURIComponent(textoCurto)}&amp;url=${u}" rel="noopener" target="_blank">${icone('xis')} X</a>`,
    `<a class="botao botao--rede" href="mailto:?subject=${encodeURIComponent(assunto)}&amp;body=${encodeURIComponent(textoCompartilhar)}">${icone('email')} ${esc(tx(ctx, 'rede_email'))}</a>`,
  ];
  const acaoPrincipal = ev.link && urlSegura(ev.link)
    ? `<a class="botao botao--sol botao--largo" href="${esc(urlSegura(ev.link))}" rel="noopener" target="_blank">${icone('ingresso')} ${esc(rotuloLink)}</a>`
    : '';
  return `<div class="acoes">
      ${acaoPrincipal}
      <div class="acoes__minha" data-salvar-bloco hidden>
        <button type="button" class="botao botao--contorno botao--largo botao--salvar" data-salvar="${esc(ev.id)}" aria-pressed="false">${icone('estrela')} ${esc(tx(ctx, 'salvar_evento'))}</button>
        <a class="acoes__ver-minha" href="${ctx.inicio || './'}?visao=minha#t-agenda">${esc(tx(ctx, 'ver_minha'))} <span class="contador" data-contador hidden></span></a>
      </div>
      <p class="acoes__titulo">${esc(tx(ctx, 'adicionar'))}</p>
      <div class="acoes__grupo">
        <a class="botao botao--contorno" href="${esc(linkGoogle(ev, site))}" rel="noopener" target="_blank">${icone('calendario')} ${esc(tx(ctx, 'google_agenda'))}</a>
        <a class="botao botao--contorno" href="evento.ics" download="${esc(ev.id)}.ics">${icone('baixar')} ${esc(tx(ctx, 'iphone'))}</a>
      </div>
      <p class="acoes__titulo">${esc(tx(ctx, 'compartilhar'))}</p>
      <div class="acoes__grupo">
        <a class="botao botao--whatsapp" href="https://wa.me/?text=${encodeURIComponent(textoCompartilhar)}" rel="noopener" target="_blank" data-compartilhar data-titulo="${esc(ev.titulo)}" data-texto="${esc(textoCompartilhar)}" data-url="${esc(url)}">${icone('compartilhar')} ${esc(tx(ctx, 'enviar_whatsapp'))}</a>
        <button type="button" class="botao botao--instagram" data-story="${esc(ev.id)}" hidden>${icone('instagram')} ${esc(tx(ctx, 'story_instagram'))}</button>
        <button type="button" class="botao botao--contorno" data-copiar="${esc(url)}" hidden>${icone('link')} ${esc(tx(ctx, 'copiar_link'))}</button>
      </div>
      <p class="acoes__titulo">${esc(tx(ctx, 'divulgar_titulo'))}</p>
      <div class="acoes__grupo acoes__grupo--redes">
        ${redes.join('\n        ')}
      </div>
    </div>`;
}

function blocoRelacionados(ctx, relacionados) {
  if (!relacionados.length) return '';
  return `<section class="relacionados" aria-labelledby="t-relacionados">
  <div class="faixa">
    <h2 id="t-relacionados" class="secao__titulo">${esc(tx(ctx, 'veja_tambem'))}</h2>
    <ul class="cartoes">
${relacionados.map((r) => cartao(ctx, r, { nivel: 3, compacto: true })).join('\n')}
    </ul>
  </div>
</section>`;
}

export function paginaEvento(ctx, ev, relacionados, previa = null) {
  const { inicio, idioma } = ctx;
  const cat = categoriaDe(ctx, ev.categoria);
  const passado = diferencaDias(ctx.hoje, ultimoDia(ev)) < 0;
  const lang = (campo) => langCampo(ctx, ev, campo);
  const periodo = periodoPorExtenso(ev, anoDe(ctx), idioma);
  const horario = faixaHorario(ev, idioma);

  const corpo = `<article class="evento" style="--cor-cat:${esc(cat.cor)}">
  <div class="evento__topo">
    <div class="faixa">
      <nav class="migalhas" aria-label="${esc(tx(ctx, 'voce_esta'))}">
        <ol><li><a href="${inicio || './'}">${icone('voltar')} ${esc(tx(ctx, 'agenda'))}</a></li><li><span>${esc(nomeCategoria(ctx, cat))}</span></li></ol>
      </nav>
      <p class="evento__cat">${esc(nomeCategoria(ctx, cat))}</p>
      <h1 class="evento__titulo"${lang('titulo')}>${esc(ev.titulo)}</h1>
      ${ev.resumo ? `<p class="evento__resumo"${lang('resumo')}>${esc(ev.resumo)}</p>` : ''}
      <p class="evento__quando">${icone('calendario')}<span>${esc(periodo)} · ${esc(horario)}</span></p>
    </div>
  </div>
  <div class="faixa evento__grade">
    <div class="evento__principal">
      ${previa ? avisoPrevia(ctx, previa) : ''}${avisosEvento(ctx, ev, passado).join('\n      ')}
      <figure class="evento__figura${ev.imagem ? '' : ' evento__figura--vazia'}">${imagemEvento(ctx, ev, { classe: 'evento__img', carregar: 'eager', tamanhos: '(min-width: 64em) 40rem, 100vw' })}</figure>
    </div>
    <aside class="evento__lado" aria-label="${esc(tx(ctx, 'info_evento'))}">
      <dl class="ficha">
        ${fichaDoEvento(ctx, ev).join('\n        ')}
      </dl>
      ${passado || previa ? '' : acoesEvento(ctx, ev)}
    </aside>
    ${ev.descricao ? `<div class="evento__texto"${lang('descricao')}>${paragrafos(ev.descricao)}</div>` : ''}
  </div>
</article>
${previa ? '' : blocoRelacionados(ctx, relacionados)}`;

  if (previa) {
    // Prévia não listada: só abre com o link, fica fora de buscadores e não
    // leva dados estruturados nem a lista de salvar (o evento ainda não existe).
    return layout(ctx, {
      tipo: 'evento',
      menu: null,
      caminho: `previa/${previa.token}/`,
      semAlternativas: true,
      titulo: ev.titulo,
      descricao: tx(ctx, 'previa_aviso', { numero: previa.numero }),
      corpo,
      cabecaExtra: `<meta name="robots" content="noindex, nofollow, noarchive">\n<meta name="agenda-previa" content="${esc(previa.revisao)}">\n`,
    });
  }

  return layout(ctx, {
    tipo: 'evento',
    menu: passado ? 'anteriores' : 'inicio',
    caminho: `eventos/${ev.id}/`,
    titulo: ev.titulo,
    descricao: `${periodo}, ${horario}, ${ev.local.nome}. ${ev.resumo || ''}`.trim().slice(0, 300),
    imagem: ev.imagem ? `${ev.imagem}.jpg` : null,
    ogTipo: 'article',
    corpo,
    cabecaExtra: `<script type="application/ld+json">${jsonEmScript(eventoLd(ctx, ev))}</script>\n${passado ? '' : scriptDados(ctx, [ev])}`,
  });
}

// ------------------------------------------------------------------ anteriores

export function paginaAnteriores(ctx, passados) {
  const cal = calendarioDe(ctx.idioma);
  const porMes = new Map();
  for (const ev of passados) {
    const chave = ultimoDia(ev).slice(0, 7);
    if (!porMes.has(chave)) porMes.set(chave, []);
    porMes.get(chave).push(ev);
  }
  const blocos = [...porMes.keys()]
    .sort()
    .reverse()
    .map((m) => {
      const [a, mm] = m.split('-').map(Number);
      const mes = cal.meses[mm - 1];
      const capital = `${mes.charAt(0).toUpperCase()}${mes.slice(1)}`;
      const nome = ctx.idioma === 'en' ? `${capital} ${a}` : `${capital} de ${a}`;
      const evs = porMes.get(m).slice().reverse();
      return `<section class="dia" aria-labelledby="mes-${m}">
  <h2 class="dia__titulo" id="mes-${m}">${esc(nome)}</h2>
  <ul class="cartoes">
${evs.map((ev) => cartao(ctx, ev, { nivel: 3, compacto: true, salvar: false })).join('\n')}
  </ul>
</section>`;
    })
    .join('\n');
  const corpo = `<div class="cabeca-pagina">
  <div class="faixa">
    <h1 class="cabeca-pagina__titulo">${esc(tx(ctx, 'anteriores_titulo'))}</h1>
    <p>${esc(tx(ctx, 'anteriores_texto'))}</p>
  </div>
</div>
<div class="faixa lista lista--anteriores">
${blocos || `<p class="vazio__titulo">${esc(tx(ctx, 'anteriores_vazio'))}</p>`}
</div>
${blocoConheca(ctx)}`;
  return layout(ctx, { tipo: 'anteriores', menu: 'anteriores', caminho: 'anteriores/', titulo: tx(ctx, 'anteriores_titulo'), corpo });
}

// ------------------------------------------------------------------ divulgue

function canaisDivulgacao(ctx) {
  const d = ctx.site.divulgacao || {};
  const canais = [];
  if (d.grupo_convite) canais.push(`<a class="botao botao--whatsapp" href="${esc(urlSegura(d.grupo_convite))}" rel="noopener" target="_blank">${icone('mensagem')} ${esc(tx(ctx, 'entrar_grupo'))}</a>`);
  if (d.whatsapp) {
    const n = d.whatsapp.replace(/\D/g, '');
    canais.push(`<a class="botao botao--contorno" href="https://wa.me/${n.length <= 11 ? `55${n}` : n}" rel="noopener" target="_blank">${icone('telefone')} ${esc(tx(ctx, 'falar_equipe'))}</a>`);
  }
  if (d.email) canais.push(`<a class="botao botao--contorno" href="mailto:${esc(d.email)}">${icone('mensagem')} ${esc(d.email)}</a>`);
  return canais.length
    ? `<p class="acoes__grupo">${canais.join('\n')}</p>`
    : `<p class="aviso" role="note">${esc(tx(ctx, 'grupo_em_breve'))}</p>`;
}

export function paginaDivulgue(ctx) {
  const { site, raiz, inicio } = ctx;
  // Assinatura do calendário no idioma da página (os títulos vêm traduzidos).
  const assinatura = `${urlPagina(site, ctx.idioma, '').replace(/^https?:/, 'webcal:')}agenda.ics`;
  const dados = tx(ctx, 'dados_texto', { json: '\u0001', ics: '\u0002', rss: '\u0003' });
  const dadosHtml = esc(dados)
    .replace('\u0001', `<a href="${raiz}api/eventos.json">${esc(tx(ctx, 'dados_json'))}</a>`)
    .replace('\u0002', `<a href="${inicio}agenda.ics">${esc(tx(ctx, 'dados_ics'))}</a>`)
    .replace('\u0003', `<a href="${inicio}feed.xml">${esc(tx(ctx, 'dados_rss'))}</a>`);
  // passo1 a passo3 são textos fixos do i18n.mjs com <strong> (nunca dado de terceiros).
  const corpo = `<div class="cabeca-pagina">
  <div class="faixa">
    <h1 class="cabeca-pagina__titulo">${esc(tx(ctx, 'divulgue_titulo'))}</h1>
    <p>${esc(tx(ctx, 'divulgue_texto'))}</p>
  </div>
</div>
<div class="faixa conteudo">
  <section aria-labelledby="t-como">
    <h2 id="t-como">${esc(tx(ctx, 'como_funciona'))}</h2>
    <ol class="passos">
      <li>${tx(ctx, 'passo1')}</li>
      <li>${tx(ctx, 'passo2')}</li>
      <li>${tx(ctx, 'passo3')}</li>
    </ol>
    ${canaisDivulgacao(ctx)}
  </section>
  <section aria-labelledby="t-enviar">
    <h2 id="t-enviar">${esc(tx(ctx, 'o_que_enviar'))}</h2>
    <ul class="checklist">
      ${tx(ctx, 'enviar_itens').map((item) => `<li>${esc(item)}</li>`).join('\n      ')}
    </ul>
    <p>${esc(tx(ctx, 'alteracoes'))}</p>
  </section>
  <section aria-labelledby="t-assinar" id="assinar">
    <h2 id="t-assinar">${esc(tx(ctx, 'assine_titulo'))}</h2>
    <p>${esc(tx(ctx, 'assine_texto'))}</p>
    <p class="acoes__grupo">
      <a class="botao botao--contorno" href="${esc(assinatura)}">${icone('calendario')} ${esc(tx(ctx, 'assinar_iphone'))}</a>
      <a class="botao botao--contorno" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(assinatura)}" rel="noopener" target="_blank">${icone('calendario')} ${esc(tx(ctx, 'assinar_google'))}</a>
    </p>
  </section>
  <section aria-labelledby="t-dados">
    <h2 id="t-dados">${esc(tx(ctx, 'dados_titulo'))}</h2>
    <p>${dadosHtml}</p>
  </section>
</div>`;
  return layout(ctx, {
    tipo: 'divulgue',
    menu: 'divulgue',
    caminho: 'divulgue/',
    titulo: tx(ctx, 'divulgue_titulo'),
    descricao: tx(ctx, 'divulgue_descricao'),
    corpo,
  });
}

/** Página de erro única (o GitHub Pages serve /404.html para qualquer idioma). */
export function pagina404(ctx) {
  const corpo = `<div class="cabeca-pagina">
  <div class="faixa">
    <h1 class="cabeca-pagina__titulo">${esc(tx(ctx, 'nao_encontrada'))}</h1>
    <p>${esc(tx(ctx, 'nao_encontrada_texto'))}</p>
    <p><a class="botao botao--sol" href="/">${esc(tx(ctx, 'ver_proximos'))}</a></p>
    <p lang="es">${esc(t('es', 'nao_encontrada'))}: <a href="/es/">${esc(t('es', 'ver_proximos'))}</a></p>
    <p lang="en">${esc(t('en', 'nao_encontrada'))}: <a href="/en/">${esc(t('en', 'ver_proximos'))}</a></p>
  </div>
</div>`;
  return layout({ ...ctx, raiz: '/', inicio: '/' }, { tipo: 'erro', caminho: '404.html', semAlternativas: true, titulo: tx(ctx, 'nao_encontrada'), corpo });
}
