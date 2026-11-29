// Modelos das páginas. Tudo é HTML completo, gerado no servidor: a agenda
// funciona sem JavaScript (navegadores antigos, conexões ruins, leitores de
// tela). O agenda.js só acrescenta filtros, busca e a visão de calendário.

import { esc, urlSegura, paragrafos, jsonEmScript } from './html.mjs';
import {
  MESES, MESES_CURTOS, paraDia, rotuloDia, dataPorExtenso, faixaHorario,
  periodoPorExtenso, isoLocal, diferencaDias,
} from './datas.mjs';
import { diaNaLista, ultimoDia } from './eventos.mjs';
import { icone, marca } from './icones.mjs';
import { linkGoogle } from './ics.mjs';

function semAcento(texto) {
  return String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function categoriaDe(ctx, id) {
  return ctx.categorias.get(id) || ctx.categorias.get('outros');
}

// ------------------------------------------------------------------ layout

export function layout(ctx, pagina) {
  const { site, raiz, versao } = ctx;
  const titulo = pagina.titulo ? `${pagina.titulo} | ${site.nome}` : `${site.nome}: eventos em ${site.cidade} (${site.estado})`;
  const canonica = `${site.url}/${pagina.caminho || ''}`;
  const imagemOg = pagina.imagem ? `${site.url}/${pagina.imagem}` : `${site.url}/assets/img/compartilhar.png`;
  const atual = (nome) => (pagina.menu === nome ? ' aria-current="page"' : '');
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(pagina.descricao || site.descricao)}">
<link rel="canonical" href="${esc(canonica)}">
<meta name="theme-color" content="#0f3d2e">
<meta name="color-scheme" content="light dark">
<meta property="og:type" content="${pagina.ogTipo || 'website'}">
<meta property="og:site_name" content="${esc(site.nome)}">
<meta property="og:locale" content="pt_BR">
<meta property="og:title" content="${esc(pagina.titulo || site.nome)}">
<meta property="og:description" content="${esc(pagina.descricao || site.descricao)}">
<meta property="og:url" content="${esc(canonica)}">
<meta property="og:image" content="${esc(imagemOg)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${raiz}assets/img/icone.svg" type="image/svg+xml">
<link rel="icon" href="${raiz}assets/img/icone-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${raiz}assets/img/icone-180.png">
<link rel="manifest" href="${raiz}manifest.webmanifest">
<link rel="alternate" type="application/rss+xml" title="${esc(site.nome)}" href="${raiz}feed.xml">
<link rel="alternate" type="text/calendar" title="${esc(site.nome)}" href="${raiz}agenda.ics">
<link rel="preload" href="${raiz}assets/fonts/bricolage-grotesque-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${raiz}assets/css/site.css?v=${versao.css}">
<script defer src="${raiz}assets/js/agenda.js?v=${versao.js}"></script>
${pagina.cabecaExtra || ''}</head>
<body class="pagina-${pagina.tipo}">
<a class="pular" href="#conteudo">Ir para o conteúdo</a>
<header class="topo">
  <div class="faixa topo__barra">
    <a class="marca" href="${raiz || './'}">${marca()}<span class="marca__nome">Agenda <strong>${esc(site.cidade)}</strong></span></a>
    <nav class="menu" aria-label="Principal">
      <ul>
        <li><a href="${raiz || './'}"${atual('inicio')}>Próximos</a></li>
        <li><a href="${raiz}anteriores/"${atual('anteriores')}>Anteriores</a></li>
        <li><a class="menu__destaque" href="${raiz}divulgue/"${atual('divulgue')}>Divulgue seu evento</a></li>
      </ul>
    </nav>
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

function rodape(ctx) {
  const { site, raiz, hoje } = ctx;
  return `<footer class="rodape">
  <div class="faixa rodape__grade">
    <div class="rodape__marca">
      <p class="rodape__nome">${marca('rodape__simbolo')}<span>Agenda <strong>${esc(site.cidade)}</strong></span></p>
      <p>Calendário de eventos de ${esc(site.cidade)} (${esc(site.estado)}): cultura, tradição, esporte, educação e tudo o que movimenta a cidade.</p>
    </div>
    <nav aria-label="Rodapé">
      <h2 class="rodape__titulo">Navegue</h2>
      <ul>
        <li><a href="${raiz || './'}">Próximos eventos</a></li>
        <li><a href="${raiz}anteriores/">Eventos anteriores</a></li>
        <li><a href="${raiz}divulgue/">Divulgue seu evento</a></li>
        <li><a href="${esc(site.portal_municipio)}" rel="noopener" target="_blank">Portal do município</a></li>
      </ul>
    </nav>
    <div>
      <h2 class="rodape__titulo">Leve a agenda com você</h2>
      <ul>
        <li><a href="${raiz}divulgue/#assinar">${icone('calendario')} Assinar no celular</a></li>
        <li><a href="${raiz}feed.xml">${icone('rss')} Novidades (RSS)</a></li>
        <li><a href="${raiz}api/eventos.json">${icone('dados')} Dados abertos (JSON)</a></li>
      </ul>
    </div>
  </div>
  <div class="faixa rodape__base">
    <p>Atualizado em ${esc(dataPorExtenso(hoje, { semana: false }))}. As informações de cada evento são de responsabilidade de quem o organiza.</p>
  </div>
</footer>`;
}

// ------------------------------------------------------------------ peças

function imagemEvento(ctx, ev, { classe, carregar = 'lazy', tamanhos = '(min-width: 48em) 22rem, 6rem' }) {
  const cat = categoriaDe(ctx, ev.categoria);
  if (!ev.imagem) {
    return `<div class="${classe} ${classe}--vazia" aria-hidden="true"><span>${esc(cat.nome)}</span></div>`;
  }
  const largura = ev.imagem_largura || 1200;
  const altura = ev.imagem_altura || 1200;
  return `<picture class="${classe}">
  <source type="image/webp" srcset="${ctx.raiz}${esc(ev.imagem)}-640.webp 640w, ${ctx.raiz}${esc(ev.imagem)}.webp 1200w" sizes="${tamanhos}">
  <img src="${ctx.raiz}${esc(ev.imagem)}.jpg" alt="${esc(ev.imagem_alt || '')}" width="${largura}" height="${altura}" loading="${carregar}" decoding="async">
</picture>`;
}

function selos(ev, hoje) {
  const s = [];
  if (ev.situacao === 'cancelado') s.push('<span class="selo selo--cancelado">Cancelado</span>');
  if (ev.situacao === 'adiado') s.push('<span class="selo selo--adiado">Adiado</span>');
  if (ev.gratuito === true) s.push('<span class="selo selo--gratis">Gratuito</span>');
  if (ev.data_fim && diferencaDias(hoje, ev.data_inicio) < 0) s.push('<span class="selo selo--andamento">Em andamento</span>');
  return s.length ? `<p class="cartao__selos">${s.join(' ')}</p>` : '';
}

function textoBusca(ctx, ev) {
  const cat = categoriaDe(ctx, ev.categoria);
  return semAcento([ev.titulo, ev.resumo, ev.local.nome, ev.local.bairro, ev.local.endereco, ev.organizador, cat.nome].filter(Boolean).join(' '));
}

/** Cartão de evento da lista. `nivel` é o nível de título dentro da seção. */
export function cartao(ctx, ev, { nivel = 4, compacto = false } = {}) {
  const cat = categoriaDe(ctx, ev.categoria);
  const d = paraDia(ev.data_inicio);
  const fim = ev.data_fim ? ` <span class="cartao__ate">até ${paraDia(ev.data_fim).getUTCDate()} de ${MESES_CURTOS[paraDia(ev.data_fim).getUTCMonth()]}</span>` : '';
  const atributos = [
    'data-evento',
    `data-inicio="${ev.data_inicio}"`,
    `data-fim="${ultimoDia(ev)}"`,
    `data-categoria="${esc(ev.categoria)}"`,
    `data-gratuito="${ev.gratuito === true ? '1' : '0'}"`,
    `data-busca="${esc(textoBusca(ctx, ev))}"`,
    `data-titulo="${esc(ev.titulo)}"`,
  ].join(' ');
  return `<li class="cartao${compacto ? ' cartao--compacto' : ''}${ev.situacao === 'cancelado' ? ' cartao--cancelado' : ''}" ${atributos} style="--cor-cat:${esc(cat.cor)}">
  <a class="cartao__link" href="${ctx.raiz}eventos/${esc(ev.id)}/">
    ${imagemEvento(ctx, ev, { classe: 'cartao__img' })}
    <span class="cartao__data" aria-hidden="true"><span class="cartao__dia">${d.getUTCDate()}</span><span class="cartao__mes">${MESES_CURTOS[d.getUTCMonth()]}</span></span>
    <div class="cartao__corpo">
      <span class="cartao__cat">${esc(cat.nome)}</span>
      <h${nivel} class="cartao__titulo">${esc(ev.titulo)}</h${nivel}>
      <span class="cartao__info">${icone('relogio')}<span>${compacto ? esc(dataPorExtenso(ev.data_inicio, { semana: false, anoReferencia: paraDia(ctx.hoje).getUTCFullYear() })) + ', ' : ''}${esc(faixaHorario(ev))}${fim}</span></span>
      <span class="cartao__info">${icone('pino')}<span>${esc(ev.local.nome)}${ev.local.bairro ? `, ${esc(ev.local.bairro)}` : ''}</span></span>
      ${selos(ev, ctx.hoje)}
    </div>
  </a>
</li>`;
}

function horizonte() {
  return `<svg class="capa__horizonte" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M0 70c120-30 260-46 420-30s300 40 470 24 330-62 550-38v114H0z" class="capa__coxilha1"/><path d="M0 92c180-24 340-26 520-8s340 26 520 6 260-24 400-10v40H0z" class="capa__coxilha2"/></svg>`;
}

// ------------------------------------------------------------------ início

function blocoFiltros(ctx) {
  const opcoes = [...ctx.categorias.values()]
    .filter((c) => ctx.categoriasUsadas.has(c.id))
    .map((c) => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`)
    .join('');
  return `<div class="filtros" data-filtros hidden>
    <div class="filtros__periodos" role="group" aria-label="Período">
      <button type="button" class="chip" data-periodo="todos" aria-pressed="true">Todos</button>
      <button type="button" class="chip" data-periodo="hoje" aria-pressed="false">Hoje</button>
      <button type="button" class="chip" data-periodo="fds" aria-pressed="false">Fim de semana</button>
      <button type="button" class="chip" data-periodo="7" aria-pressed="false">Próximos 7 dias</button>
      <button type="button" class="chip" data-periodo="mes" aria-pressed="false">Este mês</button>
    </div>
    <div class="filtros__linha">
      <label class="campo">
        <span class="campo__rotulo">Categoria</span>
        <select data-filtro-categoria><option value="">Todas as categorias</option>${opcoes}</select>
      </label>
      <label class="alternar"><input type="checkbox" data-filtro-gratuito> <span>Só gratuitos</span></label>
      <button type="button" class="botao-texto" data-limpar hidden>Limpar filtros</button>
    </div>
  </div>`;
}

export function paginaInicio(ctx, futuros) {
  const { site, hoje } = ctx;
  const porDia = new Map();
  for (const ev of futuros) {
    const dia = diaNaLista(ev, hoje);
    if (!porDia.has(dia)) porDia.set(dia, []);
    porDia.get(dia).push(ev);
  }
  const dias = [...porDia.keys()].sort();
  const lista = dias
    .map((dia) => {
      const extenso = dataPorExtenso(dia, { anoReferencia: paraDia(hoje).getUTCFullYear() });
      const rotulo = rotuloDia(dia, hoje);
      const sub = rotulo === 'Hoje' || rotulo === 'Amanhã' ? `<span class="dia__sub">${esc(extenso)}</span>` : '';
      return `<section class="dia" data-dia="${dia}" aria-labelledby="dia-${dia}">
  <h3 class="dia__titulo" id="dia-${dia}"><time datetime="${dia}">${esc(rotulo)}</time>${sub}</h3>
  <ul class="cartoes">
${porDia.get(dia).map((ev) => cartao(ctx, ev)).join('\n')}
  </ul>
</section>`;
    })
    .join('\n');

  const destaques = futuros.filter((ev) => ev.destaque && ev.situacao !== 'cancelado').slice(0, 8);
  const blocoDestaques = destaques.length
    ? `<section class="destaques" aria-labelledby="t-destaques">
  <div class="faixa">
    <h2 id="t-destaques" class="secao__titulo">Em destaque</h2>
    <ul class="destaques__trilho">
${destaques.map((ev) => cartao(ctx, ev, { nivel: 3, compacto: true })).join('\n')}
    </ul>
  </div>
</section>`
    : '';

  const total = futuros.length;
  const resumo = total === 0 ? 'Nenhum evento agendado no momento.' : total === 1 ? '1 evento agendado.' : `${total} eventos agendados.`;
  const vazio = `<div class="vazio" data-vazio${total ? ' hidden' : ''}>
    <p class="vazio__titulo">${total ? 'Nenhum evento encontrado com esses filtros.' : 'Ainda não há eventos agendados.'}</p>
    <p>${total ? 'Tente outro período ou outra categoria.' : 'Vai realizar um evento em Alegrete? Divulgue aqui, é gratuito.'}</p>
    <p><a class="botao" href="${ctx.raiz}divulgue/">Divulgue seu evento</a></p>
  </div>`;

  const corpo = `<section class="capa" aria-labelledby="titulo-capa">
  <div class="faixa capa__interno">
    <p class="capa__sobretitulo">${esc(site.cidade)} · Rio Grande do Sul</p>
    <h1 id="titulo-capa" class="capa__titulo">O que fazer em <span>${esc(site.cidade)}</span></h1>
    <p class="capa__texto">${esc(site.slogan)}. Shows, feiras, rodeios, cultura, esporte e educação, com data, horário e local.</p>
    <form class="busca" role="search" action="./" method="get" data-busca-form>
      <label class="sr" for="q">Buscar evento</label>
      <span class="busca__campo">${icone('busca')}<input id="q" name="q" type="search" placeholder="Evento, local ou atração" autocomplete="off" data-filtro-busca></span>
      <button type="submit" class="botao botao--sol">Buscar</button>
    </form>
  </div>
  ${horizonte()}
</section>
${blocoDestaques}
<section class="agenda" aria-labelledby="t-agenda">
  <div class="faixa">
    <div class="agenda__cabeca">
      <h2 id="t-agenda" class="secao__titulo">Próximos eventos</h2>
      <div class="visoes" role="group" aria-label="Forma de exibir" data-visoes hidden>
        <button type="button" class="visoes__botao" data-visao="lista" aria-pressed="true">${icone('lista')}<span>Lista</span></button>
        <button type="button" class="visoes__botao" data-visao="calendario" aria-pressed="false">${icone('calendario')}<span>Calendário</span></button>
      </div>
    </div>
    ${blocoFiltros(ctx)}
    <p class="agenda__resumo" data-resumo aria-live="polite">${esc(resumo)}</p>
    <div class="calendario" data-calendario hidden></div>
    <div class="lista lista--dias" data-lista>
${lista}
    </div>
    ${vazio}
  </div>
</section>
${chamada(ctx)}`;

  const listaLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: futuros.slice(0, 30).map((ev, i) => ({ '@type': 'ListItem', position: i + 1, url: `${site.url}/eventos/${ev.id}/` })),
  };
  return layout(ctx, {
    tipo: 'inicio',
    menu: 'inicio',
    caminho: '',
    corpo,
    cabecaExtra: `<script type="application/ld+json">${jsonEmScript(listaLd)}</script>\n`,
  });
}

function chamada(ctx) {
  return `<section class="chamada" aria-labelledby="t-chamada">
  <div class="faixa chamada__grade">
    <div>
      <h2 id="t-chamada" class="chamada__titulo">Vai realizar um evento em ${esc(ctx.site.cidade)}?</h2>
      <p>Mande as informações pelo WhatsApp do jeito que for mais fácil: texto, áudio, vídeo, cartaz, PDF ou link. A equipe confere e publica, sem custo.</p>
    </div>
    <p class="chamada__acoes"><a class="botao botao--sol" href="${ctx.raiz}divulgue/">Como divulgar ${icone('seta')}</a></p>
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
    startDate: isoLocal(ev.data_inicio, ev.hora_inicio, site.fuso),
    eventStatus: `https://schema.org/${situacao}`,
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: ev.local.nome,
      address: {
        '@type': 'PostalAddress',
        streetAddress: ev.local.endereco || undefined,
        addressLocality: site.cidade,
        addressRegion: site.estado,
        addressCountry: 'BR',
      },
    },
    url: `${site.url}/eventos/${ev.id}/`,
  };
  if (ev.data_fim || ev.hora_fim) ld.endDate = isoLocal(ev.data_fim || ev.data_inicio, ev.hora_fim, site.fuso);
  if (ev.resumo || ev.descricao) ld.description = ev.resumo || ev.descricao.slice(0, 300);
  if (ev.imagem) ld.image = [`${site.url}/${ev.imagem}.jpg`];
  if (ev.organizador) ld.organizer = { '@type': 'Organization', name: ev.organizador };
  if (ev.gratuito === true) ld.isAccessibleForFree = true;
  return ld;
}

function avisosEvento(ev, passado) {
  const avisos = [];
  const obs = ev.observacao ? ` ${esc(ev.observacao)}` : '';
  if (ev.situacao === 'cancelado') avisos.push(`<p class="aviso aviso--cancelado" role="note"><strong>Evento cancelado.</strong>${obs}</p>`);
  else if (ev.situacao === 'adiado') avisos.push(`<p class="aviso aviso--adiado" role="note"><strong>Evento adiado.</strong>${obs || ' Aguarde a nova data.'}</p>`);
  else if (ev.observacao) avisos.push(`<p class="aviso" role="note">${esc(ev.observacao)}</p>`);
  if (passado) avisos.push('<p class="aviso aviso--passado" role="note">Este evento já aconteceu.</p>');
  return avisos;
}

function linkMapa(site, ev, lugar) {
  const busca = encodeURIComponent([...lugar, `${site.cidade} - ${site.estado}`].join(', '));
  return urlSegura(ev.local.mapa) || `https://www.google.com/maps/search/?api=1&query=${busca}`;
}

function fichaDoEvento(ctx, ev, anoHoje) {
  const { site } = ctx;
  const lugar = [ev.local.nome, ev.local.endereco, ev.local.bairro].filter(Boolean);
  const ficha = [
    linhaFicha('Quando', 'calendario', `<time datetime="${isoLocal(ev.data_inicio, ev.hora_inicio, site.fuso)}">${esc(periodoPorExtenso(ev, anoHoje))}</time><br>${esc(faixaHorario(ev))}`),
    linhaFicha('Onde', 'pino', `${lugar.map(esc).join('<br>')}<br><a href="${esc(linkMapa(site, ev, lugar))}" rel="noopener" target="_blank">Como chegar</a>`),
  ];
  if (ev.preco || ev.gratuito !== null) {
    ficha.push(linhaFicha('Valor', 'moeda', esc(ev.preco || (ev.gratuito ? 'Gratuito' : 'Pago (consulte a organização)'))));
  }
  if (ev.organizador) ficha.push(linhaFicha('Organização', 'pessoas', esc(ev.organizador)));
  const ctt = contatos(ev);
  if (ctt) ficha.push(linhaFicha('Contato', 'telefone', ctt));
  return ficha;
}

function acoesEvento(ctx, ev, anoHoje) {
  const { site } = ctx;
  const url = `${site.url}/eventos/${ev.id}/`;
  const textoCompartilhar = `${ev.titulo}, ${periodoPorExtenso(ev, anoHoje)} em ${site.cidade}: ${url}`;
  const acaoPrincipal = ev.link && urlSegura(ev.link)
    ? `<a class="botao botao--sol botao--largo" href="${esc(urlSegura(ev.link))}" rel="noopener" target="_blank">${icone('ingresso')} ${esc(ev.link_rotulo || 'Inscrições e mais informações')}</a>`
    : '';
  return `<div class="acoes">
      ${acaoPrincipal}
      <p class="acoes__titulo">Adicionar à agenda</p>
      <div class="acoes__grupo">
        <a class="botao botao--contorno" href="${esc(linkGoogle(ev, site))}" rel="noopener" target="_blank">${icone('calendario')} Google Agenda</a>
        <a class="botao botao--contorno" href="evento.ics" download="${esc(ev.id)}.ics">${icone('baixar')} iPhone e outros</a>
      </div>
      <p class="acoes__titulo">Compartilhar</p>
      <div class="acoes__grupo">
        <a class="botao botao--whatsapp" href="https://wa.me/?text=${encodeURIComponent(textoCompartilhar)}" rel="noopener" target="_blank" data-compartilhar data-titulo="${esc(ev.titulo)}" data-texto="${esc(textoCompartilhar)}" data-url="${esc(url)}">${icone('compartilhar')} Enviar pelo WhatsApp</a>
        <button type="button" class="botao botao--contorno" data-copiar="${esc(url)}" hidden>${icone('link')} Copiar link</button>
      </div>
    </div>`;
}

function blocoRelacionados(ctx, relacionados) {
  if (!relacionados.length) return '';
  return `<section class="relacionados" aria-labelledby="t-relacionados">
  <div class="faixa">
    <h2 id="t-relacionados" class="secao__titulo">Veja também</h2>
    <ul class="cartoes">
${relacionados.map((r) => cartao(ctx, r, { nivel: 3, compacto: true })).join('\n')}
    </ul>
  </div>
</section>`;
}

export function paginaEvento(ctx, ev, relacionados) {
  const { raiz, hoje } = ctx;
  const cat = categoriaDe(ctx, ev.categoria);
  const anoHoje = paraDia(hoje).getUTCFullYear();
  const passado = diferencaDias(hoje, ultimoDia(ev)) < 0;
  const avisos = avisosEvento(ev, passado);
  const ficha = fichaDoEvento(ctx, ev, anoHoje);
  const acoes = passado ? '' : acoesEvento(ctx, ev, anoHoje);
  const outros = blocoRelacionados(ctx, relacionados);

  const corpo = `<article class="evento" style="--cor-cat:${esc(cat.cor)}">
  <div class="evento__topo">
    <div class="faixa">
      <nav class="migalhas" aria-label="Você está em">
        <ol><li><a href="${raiz}">${icone('voltar')} Agenda</a></li><li><span>${esc(cat.nome)}</span></li></ol>
      </nav>
      <p class="evento__cat">${esc(cat.nome)}</p>
      <h1 class="evento__titulo">${esc(ev.titulo)}</h1>
      ${ev.resumo ? `<p class="evento__resumo">${esc(ev.resumo)}</p>` : ''}
      <p class="evento__quando">${icone('calendario')}<span>${esc(periodoPorExtenso(ev, anoHoje))} · ${esc(faixaHorario(ev))}</span></p>
    </div>
  </div>
  <div class="faixa evento__grade">
    <div class="evento__principal">
      ${avisos.join('\n      ')}
      <figure class="evento__figura${ev.imagem ? '' : ' evento__figura--vazia'}">${imagemEvento(ctx, ev, { classe: 'evento__img', carregar: 'eager', tamanhos: '(min-width: 64em) 40rem, 100vw' })}</figure>
    </div>
    <aside class="evento__lado" aria-label="Informações do evento">
      <dl class="ficha">
        ${ficha.join('\n        ')}
      </dl>
      ${acoes}
    </aside>
    ${ev.descricao ? `<div class="evento__texto">${paragrafos(ev.descricao)}</div>` : ''}
  </div>
</article>
${outros}`;

  return layout(ctx, {
    tipo: 'evento',
    menu: passado ? 'anteriores' : 'inicio',
    caminho: `eventos/${ev.id}/`,
    titulo: ev.titulo,
    descricao: `${periodoPorExtenso(ev, anoHoje)}, ${faixaHorario(ev)}, ${ev.local.nome}. ${ev.resumo || ''}`.trim().slice(0, 300),
    imagem: ev.imagem ? `${ev.imagem}.jpg` : null,
    ogTipo: 'article',
    corpo,
    cabecaExtra: `<script type="application/ld+json">${jsonEmScript(eventoLd(ctx, ev))}</script>\n`,
  });
}

// ------------------------------------------------------------------ anteriores

export function paginaAnteriores(ctx, passados) {
  const porMes = new Map();
  for (const ev of passados) {
    const chave = ultimoDia(ev).slice(0, 7);
    if (!porMes.has(chave)) porMes.set(chave, []);
    porMes.get(chave).push(ev);
  }
  const meses = [...porMes.keys()].sort().reverse();
  const blocos = meses
    .map((m) => {
      const [a, mm] = m.split('-').map(Number);
      const nome = `${MESES[mm - 1].charAt(0).toUpperCase()}${MESES[mm - 1].slice(1)} de ${a}`;
      const evs = porMes.get(m).slice().reverse();
      return `<section class="dia" aria-labelledby="mes-${m}">
  <h2 class="dia__titulo" id="mes-${m}">${esc(nome)}</h2>
  <ul class="cartoes">
${evs.map((ev) => cartao(ctx, ev, { nivel: 3, compacto: true })).join('\n')}
  </ul>
</section>`;
    })
    .join('\n');
  const corpo = `<div class="cabeca-pagina">
  <div class="faixa">
    <h1 class="cabeca-pagina__titulo">Eventos anteriores</h1>
    <p>O que já aconteceu em ${esc(ctx.site.cidade)} nos últimos meses.</p>
  </div>
</div>
<div class="faixa lista lista--anteriores">
${blocos || '<p class="vazio__titulo">Ainda não há eventos anteriores registrados.</p>'}
</div>`;
  return layout(ctx, { tipo: 'anteriores', menu: 'anteriores', caminho: 'anteriores/', titulo: 'Eventos anteriores', corpo });
}

// ------------------------------------------------------------------ divulgue

export function paginaDivulgue(ctx) {
  const { site, raiz } = ctx;
  const d = site.divulgacao || {};
  const canais = [];
  if (d.grupo_convite) canais.push(`<a class="botao botao--whatsapp" href="${esc(urlSegura(d.grupo_convite))}" rel="noopener" target="_blank">${icone('mensagem')} Entrar no grupo de divulgação</a>`);
  if (d.whatsapp) {
    const n = d.whatsapp.replace(/\D/g, '');
    canais.push(`<a class="botao botao--contorno" href="https://wa.me/${n.length <= 11 ? `55${n}` : n}" rel="noopener" target="_blank">${icone('telefone')} Falar com a equipe</a>`);
  }
  if (d.email) canais.push(`<a class="botao botao--contorno" href="mailto:${esc(d.email)}">${icone('mensagem')} ${esc(d.email)}</a>`);
  const blocoCanais = canais.length
    ? `<p class="acoes__grupo">${canais.join('\n')}</p>`
    : '<p class="aviso" role="note">O link do grupo de divulgação será publicado aqui em breve. Enquanto isso, procure a Secretaria de Cultura e Turismo do município.</p>';
  const assinatura = site.url.replace(/^https?:/, 'webcal:');
  const corpo = `<div class="cabeca-pagina">
  <div class="faixa">
    <h1 class="cabeca-pagina__titulo">Divulgue seu evento</h1>
    <p>É gratuito e simples. Qualquer pessoa, escola, entidade, CTG, clube, igreja ou empresa pode divulgar eventos abertos ao público em ${esc(site.cidade)}.</p>
  </div>
</div>
<div class="faixa conteudo">
  <section aria-labelledby="t-como">
    <h2 id="t-como">Como funciona</h2>
    <ol class="passos">
      <li><strong>Envie pelo WhatsApp.</strong> Mande no grupo de divulgação do jeito que for mais fácil: texto, áudio, vídeo, foto do cartaz, PDF ou o link da página do evento.</li>
      <li><strong>A equipe confere.</strong> Cada pedido passa pela aprovação da equipe responsável pela agenda. Se faltar alguma informação, você recebe uma pergunta no próprio WhatsApp.</li>
      <li><strong>Seu evento é publicado.</strong> Depois de aprovado, ele aparece na agenda e você recebe o link para compartilhar.</li>
    </ol>
    ${blocoCanais}
  </section>
  <section aria-labelledby="t-enviar">
    <h2 id="t-enviar">O que enviar</h2>
    <ul class="checklist">
      <li>Nome do evento</li>
      <li>Data e horário (de início e, se houver, de término)</li>
      <li>Local, com endereço</li>
      <li>Valor do ingresso ou se é gratuito</li>
      <li>Quem organiza e um contato para o público</li>
      <li>Cartaz ou foto, de preferência na vertical ou quadrada</li>
      <li>Link de inscrição ou de venda de ingressos, se houver</li>
    </ul>
    <p>Alterações, adiamentos e cancelamentos seguem o mesmo caminho: é só avisar no grupo.</p>
  </section>
  <section aria-labelledby="t-assinar" id="assinar">
    <h2 id="t-assinar">Assine a agenda no seu celular</h2>
    <p>Receba os eventos de ${esc(site.cidade)} direto no calendário do celular. Os novos eventos aparecem sozinhos.</p>
    <p class="acoes__grupo">
      <a class="botao botao--contorno" href="${esc(assinatura)}/agenda.ics">${icone('calendario')} Assinar no iPhone ou Outlook</a>
      <a class="botao botao--contorno" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(assinatura + '/agenda.ics')}" rel="noopener" target="_blank">${icone('calendario')} Assinar no Google Agenda</a>
    </p>
  </section>
  <section aria-labelledby="t-dados">
    <h2 id="t-dados">Dados abertos</h2>
    <p>A agenda é publicada também em formato aberto, para portais, aplicativos e veículos de imprensa reaproveitarem: <a href="${raiz}api/eventos.json">eventos em JSON</a>, <a href="${raiz}agenda.ics">calendário iCalendar</a> e <a href="${raiz}feed.xml">novidades em RSS</a>.</p>
  </section>
</div>`;
  return layout(ctx, {
    tipo: 'divulgue',
    menu: 'divulgue',
    caminho: 'divulgue/',
    titulo: 'Divulgue seu evento',
    descricao: `Divulgue gratuitamente seu evento na agenda de ${site.cidade} (${site.estado}) pelo WhatsApp: texto, áudio, vídeo, cartaz, PDF ou link.`,
    corpo,
  });
}

export function pagina404(ctx) {
  const corpo = `<div class="cabeca-pagina">
  <div class="faixa">
    <h1 class="cabeca-pagina__titulo">Página não encontrada</h1>
    <p>O endereço pode ter mudado ou o evento pode ter sido removido.</p>
    <p><a class="botao botao--sol" href="/">Ver os próximos eventos</a></p>
  </div>
</div>`;
  return layout({ ...ctx, raiz: '/' }, { tipo: 'erro', caminho: '404.html', titulo: 'Página não encontrada', corpo });
}
