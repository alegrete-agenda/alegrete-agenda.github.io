/* Agenda Alegrete: filtros, busca, calendário, minha agenda e compartilhamento.
   A página já chega completa do servidor; este arquivo só melhora a
   experiência. Escrito em ES2015 sem recursos mais novos (?. , ??, async),
   para rodar em celulares antigos. Sem dependências. */
(function () {
  'use strict';

  if (!document.querySelector || !window.addEventListener || !Array.prototype.forEach) return;

  /** Textos no idioma da página (o gerador embute o JSON em #textos-agenda). */
  function lerTextos() {
    const padrao = {
      meses: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
      semana: ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'],
      iniciais: ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'],
      hoje: 'Hoje', amanha: 'Amanhã', extenso: '{semana}, {dia} de {mes}', mesAno: '{Mes} de {ano}',
      nenhum: 'Nenhum evento encontrado', um: '1 evento', varios: '{n} eventos', em: '{texto} em {data}', agendados: '{texto} agendados',
      mesAnterior: 'Mês anterior', proximoMes: 'Próximo mês', semEventos: 'sem eventos', evento: 'evento', eventos: 'eventos',
      legenda: 'Toque em um dia marcado para ver os eventos.', legendaDia: 'Mostrando os eventos de {data}. Toque de novo no dia para ver todos.',
      compartilhar: 'Compartilhar', copiado: 'Link copiado',
    };
    const el = document.getElementById('textos-agenda');
    if (!el || !window.JSON) return padrao;
    try {
      const lidos = JSON.parse(el.textContent);
      Object.keys(lidos).forEach(function (k) {
        padrao[k] = lidos[k];
      });
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      // JSON ilegível: fica o português.
    }
    return padrao;
  }

  const T = lerTextos();

  /** Troca os marcadores {nome} de um texto. */
  function preencher(modelo, valores) {
    return modelo.replace(/\{(\w+)\}/g, function (inteiro, nome) {
      return Object.prototype.hasOwnProperty.call(valores, nome) ? String(valores[nome]) : inteiro;
    });
  }

  function maiuscula(texto) {
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  function todos(seletor, raiz) {
    return Array.prototype.slice.call((raiz || document).querySelectorAll(seletor));
  }

  function esvaziar(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  /** Element.closest com alternativa para navegadores sem ele (Safari 9, Android 4). */
  function maisProximo(el, seletor) {
    const casa = el.matches || el.msMatchesSelector || el.webkitMatchesSelector;
    let atual = el;
    while (atual && atual.nodeType === 1) {
      if (casa && casa.call(atual, seletor)) return atual;
      atual = atual.parentNode;
    }
    return null;
  }

  function doisDigitos(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function paraTexto(d) {
    return d.getFullYear() + '-' + doisDigitos(d.getMonth() + 1) + '-' + doisDigitos(d.getDate());
  }

  function paraData(texto) {
    const p = texto.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12);
  }

  function somarDias(texto, n) {
    const d = paraData(texto);
    d.setDate(d.getDate() + n);
    return paraTexto(d);
  }

  function semAcento(texto) {
    let t = String(texto || '').toLowerCase();
    if (t.normalize) return t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    const mapa = { á: 'a', à: 'a', â: 'a', ã: 'a', é: 'e', ê: 'e', í: 'i', ó: 'o', ô: 'o', õ: 'o', ú: 'u', ü: 'u', ç: 'c' };
    t = t.replace(/[áàâãéêíóôõúüç]/g, function (c) {
      return mapa[c];
    });
    return t;
  }

  function extenso(texto) {
    const d = paraData(texto);
    return preencher(T.extenso, { semana: T.semana[d.getDay()], dia: d.getDate(), mes: T.meses[d.getMonth()] });
  }

  const HOJE = paraTexto(new Date());

  // ------------------------------------------------------------ minha agenda: dados e armazenamento

  const CHAVE_MINHA = 'alegrete-minha-agenda';
  const CHAVE_CONTATO = 'alegrete-contato';

  /** Dados dos eventos da página (o gerador embute o JSON em #dados-eventos). */
  function lerDados() {
    const vazio = { cidade: 'Alegrete', estado: 'RS', inicio: '', fusoMin: -180, eventos: [] };
    const el = document.getElementById('dados-eventos');
    if (!el || !window.JSON) return vazio;
    try {
      const dados = JSON.parse(el.textContent);
      dados.ok = Array.isArray(dados.eventos);
      if (!dados.ok) dados.eventos = [];
      return dados;
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      return vazio;
    }
  }

  const DADOS = lerDados();

  /** ids: eventos salvos neste navegador; recebida: seleção aberta por link compartilhado. */
  const minha = { ids: [], recebida: null, disponivel: false, aoMudar: null };

  function idValido(id) {
    return typeof id === 'string' && /^[a-z0-9-]{1,120}$/.test(id);
  }

  function lerLocal(chave) {
    try {
      return window.localStorage.getItem(chave);
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      return null;
    }
  }

  function gravarLocal(chave, valor) {
    try {
      window.localStorage.setItem(chave, valor);
      return true;
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      return false;
    }
  }

  function lerMinha() {
    // Testa a gravação: Safari antigo em navegação privada lê, mas recusa gravar.
    minha.disponivel = Boolean(window.JSON) && gravarLocal('alegrete-teste', '1');
    if (!minha.disponivel) return;
    try {
      const lista = JSON.parse(lerLocal(CHAVE_MINHA) || '[]');
      minha.ids = Array.isArray(lista) ? lista.filter(idValido) : [];
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      minha.ids = [];
    }
  }

  function gravarMinha() {
    gravarLocal(CHAVE_MINHA, JSON.stringify(minha.ids));
  }

  function listaAtiva() {
    return minha.recebida || minha.ids;
  }

  function dadoDe(id) {
    for (let i = 0; i < DADOS.eventos.length; i += 1) {
      if (DADOS.eventos[i].id === id) return DADOS.eventos[i];
    }
    return null;
  }

  /** Eventos da seleção ativa que ainda vão acontecer, na ordem da agenda. */
  function selecionados() {
    const lista = listaAtiva();
    return DADOS.eventos.filter(function (ev) {
      return lista.indexOf(ev.id) !== -1 && (ev.df || ev.di) >= HOJE;
    });
  }

  // ------------------------------------------------------------ período

  /** Intervalo [início, fim] de cada período, a partir de hoje no aparelho. */
  function intervalo(periodo) {
    if (periodo === 'hoje') return [HOJE, HOJE];
    if (periodo === '7') return [HOJE, somarDias(HOJE, 6)];
    if (periodo === 'mes') {
      const d = paraData(HOJE);
      return [HOJE, paraTexto(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12))];
    }
    if (periodo === 'fds') {
      const dia = paraData(HOJE).getDay();
      if (dia === 0) return [HOJE, HOJE];
      const ateSexta = dia <= 5 ? 5 - dia : 0;
      return [somarDias(HOJE, ateSexta), somarDias(HOJE, 7 - dia)];
    }
    return null;
  }

  // ------------------------------------------------------------ estado e URL

  const estado = { q: '', categoria: '', periodo: 'todos', gratis: false, dia: '', visao: 'lista' };

  function lerUrl() {
    const busca = window.location.search.replace(/^\?/, '').split('&');
    busca.forEach(function (par) {
      if (!par) return;
      const kv = par.split('=');
      const chave = decodeURIComponent(kv[0]);
      lerParametro(chave, decodeURIComponent((kv[1] || '').replace(/\+/g, ' ')));
    });
  }

  function lerParametro(chave, valor) {
    if (chave === 'q' || chave === 'categoria' || chave === 'dia') estado[chave] = valor;
    if (chave === 'periodo' && intervalo(valor)) estado.periodo = valor;
    if (chave === 'gratis') estado.gratis = valor === '1';
    if (chave === 'visao' && (valor === 'calendario' || valor === 'minha')) estado.visao = valor;
    if (chave === 'selecao') {
      // Seleção compartilhada por link: abre na minha agenda, sem misturar com a do aparelho.
      minha.recebida = valor.split(',').filter(idValido).slice(0, 60);
      estado.visao = 'minha';
    }
  }

  function partesDaUrl() {
    const partes = [];
    if (estado.q) partes.push('q=' + encodeURIComponent(estado.q));
    if (estado.categoria) partes.push('categoria=' + encodeURIComponent(estado.categoria));
    if (estado.periodo !== 'todos') partes.push('periodo=' + estado.periodo);
    if (estado.gratis) partes.push('gratis=1');
    if (estado.dia) partes.push('dia=' + estado.dia);
    if (estado.visao !== 'lista') partes.push('visao=' + estado.visao);
    if (estado.visao === 'minha' && minha.recebida) partes.push('selecao=' + minha.recebida.join(','));
    return partes;
  }

  function gravarUrl() {
    if (!window.history || !window.history.replaceState) return;
    const partes = partesDaUrl();
    const url = window.location.pathname + (partes.length ? '?' + partes.join('&') : '') + window.location.hash;
    try {
      window.history.replaceState(null, '', url);
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      // Alguns navegadores recusam replaceState em file://; o filtro funciona igual.
    }
  }

  // ------------------------------------------------------------ filtragem

  function passa(cartao, faixa, termos) {
    if (cartao.getAttribute('data-fim') < HOJE) return false;
    // Na minha agenda valem só os eventos escolhidos, sem os outros filtros.
    if (estado.visao === 'minha') return listaAtiva().indexOf(cartao.getAttribute('data-id')) !== -1;
    return passaFiltros(cartao, faixa, termos);
  }

  function passaFiltros(cartao, faixa, termos) {
    const ini = cartao.getAttribute('data-inicio');
    const fim = cartao.getAttribute('data-fim');
    if (estado.categoria && cartao.getAttribute('data-categoria') !== estado.categoria) return false;
    if (estado.gratis && cartao.getAttribute('data-gratuito') !== '1') return false;
    if (faixa && (ini > faixa[1] || fim < faixa[0])) return false;
    const texto = cartao.getAttribute('data-busca') || '';
    for (let i = 0; i < termos.length; i += 1) {
      if (texto.indexOf(termos[i]) === -1) return false;
    }
    return true;
  }

  function faixaAtual() {
    if (estado.dia) return [estado.dia, estado.dia];
    return intervalo(estado.periodo);
  }

  function aplicar(elementos) {
    const faixa = faixaAtual();
    const termos = semAcento(estado.q).split(/\s+/).filter(Boolean);
    let total = 0;
    todos('.dia', elementos.lista).forEach(function (secao) {
      let visiveis = 0;
      todos('[data-evento]', secao).forEach(function (cartao) {
        const ok = passa(cartao, faixa, termos);
        cartao.hidden = !ok;
        if (ok) visiveis += 1;
      });
      secao.hidden = visiveis === 0;
      total += visiveis;
    });
    atualizarResumo(elementos, total);
    if (estado.visao === 'minha') atualizarPainelMinha(elementos, total);
    atualizarControles(elementos);
    if (elementos.calendario && !elementos.calendario.hidden) desenharCalendario(elementos);
    gravarUrl();
  }

  function filtrosAtivos() {
    if (estado.visao === 'minha') return false;
    return Boolean(estado.q || estado.categoria || estado.gratis || estado.dia || estado.periodo !== 'todos');
  }

  function atualizarResumo(elementos, total) {
    let texto = total === 0 ? T.nenhum : total === 1 ? T.um : preencher(T.varios, { n: total });
    if (estado.dia) texto = preencher(T.em, { texto: texto, data: extenso(estado.dia) });
    else if (total > 0 && !filtrosAtivos()) texto = preencher(T.agendados, { texto: texto });
    elementos.resumo.textContent = texto + '.';
    if (elementos.vazio) elementos.vazio.hidden = total > 0;
  }

  function atualizarControles(elementos) {
    todos('[data-periodo]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(!estado.dia && b.getAttribute('data-periodo') === estado.periodo));
    });
    if (elementos.categoria) elementos.categoria.value = estado.categoria;
    if (elementos.gratis) elementos.gratis.checked = estado.gratis;
    if (elementos.busca && document.activeElement !== elementos.busca) elementos.busca.value = estado.q;
    if (elementos.limpar) elementos.limpar.hidden = !filtrosAtivos();
  }

  /** Reescreve "Hoje"/"Amanhã" pela data do aparelho (o site pode ter sido gerado ontem). */
  function rotularDias(lista) {
    const amanha = somarDias(HOJE, 1);
    todos('.dia', lista).forEach(function (secao) {
      const dia = secao.getAttribute('data-dia');
      const titulo = secao.querySelector('.dia__titulo');
      if (!dia || !titulo) return;
      let rotulo = maiuscula(extenso(dia));
      let sub = '';
      if (dia === HOJE || dia === amanha) {
        sub = extenso(dia);
        rotulo = dia === HOJE ? T.hoje : T.amanha;
      }
      esvaziar(titulo);
      const tempo = document.createElement('time');
      tempo.setAttribute('datetime', dia);
      tempo.textContent = rotulo;
      titulo.appendChild(tempo);
      if (sub) {
        const span = document.createElement('span');
        span.className = 'dia__sub';
        span.textContent = sub;
        titulo.appendChild(span);
      }
    });
  }

  // ------------------------------------------------------------ calendário

  const cal = { ano: 0, mes: 0, min: '', max: '' };

  function eventosPorDia(lista) {
    const mapa = {};
    todos('[data-evento]', lista).forEach(function (cartao) {
      const fim = cartao.getAttribute('data-fim');
      if (fim < HOJE) return;
      const cor = cartao.style.getPropertyValue('--cor-cat') || '#475569';
      let d = cartao.getAttribute('data-inicio');
      if (d < HOJE) d = HOJE;
      for (let n = 0; d <= fim && n < 400; n += 1) {
        if (!mapa[d]) mapa[d] = [];
        mapa[d].push(cor.trim());
        d = somarDias(d, 1);
      }
    });
    return mapa;
  }

  function celulaDia(texto, cores) {
    const td = document.createElement('td');
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'cal__dia' + (cores ? ' cal__dia--com' : '') + (texto === HOJE ? ' cal__dia--hoje' : '');
    botao.textContent = String(Number(texto.slice(8)));
    if (cores) {
      botao.setAttribute('data-dia', texto);
      botao.setAttribute('aria-pressed', String(estado.dia === texto));
      botao.setAttribute('aria-label', extenso(texto) + ', ' + cores.length + ' ' + (cores.length === 1 ? T.evento : T.eventos));
      const pontos = document.createElement('span');
      pontos.className = 'cal__pontos';
      pontos.setAttribute('aria-hidden', 'true');
      cores.slice(0, 3).forEach(function (cor) {
        const p = document.createElement('span');
        p.className = 'cal__ponto';
        p.style.backgroundColor = cor;
        pontos.appendChild(p);
      });
      botao.appendChild(pontos);
    } else {
      botao.disabled = true;
      botao.setAttribute('aria-label', extenso(texto) + ', ' + T.semEventos);
    }
    td.appendChild(botao);
    return td;
  }

  function linhasDoMes(mapa) {
    const primeiro = new Date(cal.ano, cal.mes, 1, 12);
    const dias = new Date(cal.ano, cal.mes + 1, 0, 12).getDate();
    const corpo = document.createElement('tbody');
    let linha = document.createElement('tr');
    for (let i = 0; i < primeiro.getDay(); i += 1) linha.appendChild(document.createElement('td'));
    for (let dia = 1; dia <= dias; dia += 1) {
      const texto = cal.ano + '-' + doisDigitos(cal.mes + 1) + '-' + doisDigitos(dia);
      linha.appendChild(celulaDia(texto, mapa[texto]));
      if (linha.children.length === 7) {
        corpo.appendChild(linha);
        linha = document.createElement('tr');
      }
    }
    if (linha.children.length) corpo.appendChild(linha);
    return corpo;
  }

  function botaoNav(rotulo, simbolo, passo, desativado) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cal__nav';
    b.setAttribute('aria-label', rotulo);
    b.setAttribute('data-mes', String(passo));
    b.textContent = simbolo;
    b.disabled = desativado;
    return b;
  }

  function desenharCalendario(elementos) {
    const mapa = eventosPorDia(elementos.lista);
    const caixa = elementos.calendario;
    const chaveMes = cal.ano + '-' + doisDigitos(cal.mes + 1);
    esvaziar(caixa);
    const cabeca = document.createElement('div');
    cabeca.className = 'cal__cabeca';
    const titulo = document.createElement('h3');
    titulo.className = 'cal__mes';
    titulo.setAttribute('aria-live', 'polite');
    titulo.textContent = preencher(T.mesAno, { Mes: maiuscula(T.meses[cal.mes]), ano: cal.ano });
    cabeca.appendChild(botaoNav(T.mesAnterior, '‹', -1, chaveMes <= cal.min));
    cabeca.appendChild(titulo);
    cabeca.appendChild(botaoNav(T.proximoMes, '›', 1, chaveMes >= cal.max));
    const tabela = document.createElement('table');
    tabela.className = 'cal__grade';
    const th = document.createElement('thead');
    const tr = document.createElement('tr');
    T.iniciais.forEach(function (letra, i) {
      const c = document.createElement('th');
      c.scope = 'col';
      c.textContent = letra;
      c.setAttribute('abbr', T.semana[i]);
      tr.appendChild(c);
    });
    th.appendChild(tr);
    tabela.appendChild(th);
    tabela.appendChild(linhasDoMes(mapa));
    const legenda = document.createElement('p');
    legenda.className = 'cal__legenda';
    legenda.textContent = estado.dia ? preencher(T.legendaDia, { data: extenso(estado.dia) }) : T.legenda;
    caixa.appendChild(cabeca);
    caixa.appendChild(tabela);
    caixa.appendChild(legenda);
  }

  function prepararCalendario(elementos) {
    const ultimos = todos('[data-evento]', elementos.lista).map(function (c) {
      return c.getAttribute('data-fim');
    });
    ultimos.sort();
    const hoje = paraData(HOJE);
    cal.ano = hoje.getFullYear();
    cal.mes = hoje.getMonth();
    cal.min = HOJE.slice(0, 7);
    cal.max = ultimos.length ? ultimos[ultimos.length - 1].slice(0, 7) : cal.min;
    if (cal.max < cal.min) cal.max = cal.min;
    if (estado.dia && estado.dia.slice(0, 7) >= cal.min) {
      cal.ano = Number(estado.dia.slice(0, 4));
      cal.mes = Number(estado.dia.slice(5, 7)) - 1;
    }
  }

  function trocarMes(passo) {
    const d = new Date(cal.ano, cal.mes + passo, 1, 12);
    cal.ano = d.getFullYear();
    cal.mes = d.getMonth();
  }

  function mostrarVisao(elementos) {
    const calendario = estado.visao === 'calendario';
    const ehMinha = estado.visao === 'minha';
    elementos.calendario.hidden = !calendario;
    if (elementos.minha) elementos.minha.hidden = !ehMinha;
    if (elementos.filtros) elementos.filtros.hidden = ehMinha;
    todos('[data-visao]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-visao') === estado.visao));
    });
    if (calendario) desenharCalendario(elementos);
  }

  // ------------------------------------------------------------ eventos de interface

  function ligarFiltros(elementos) {
    document.addEventListener('click', function (e) {
      const alvo = maisProximo(e.target, '[data-periodo],[data-visao],button[data-dia],[data-mes],[data-limpar]');
      if (!alvo) return;
      if (alvo.hasAttribute('data-periodo')) {
        estado.periodo = alvo.getAttribute('data-periodo');
        estado.dia = '';
      } else if (alvo.hasAttribute('data-visao')) {
        estado.visao = alvo.getAttribute('data-visao');
        minha.recebida = null;
        mostrarVisao(elementos);
      } else if (alvo.hasAttribute('data-mes')) {
        trocarMes(Number(alvo.getAttribute('data-mes')));
      } else if (alvo.hasAttribute('data-limpar')) {
        estado.q = '';
        estado.categoria = '';
        estado.periodo = 'todos';
        estado.gratis = false;
        estado.dia = '';
      } else if (alvo.classList.contains('cal__dia')) {
        const dia = alvo.getAttribute('data-dia');
        estado.dia = estado.dia === dia ? '' : dia;
        estado.periodo = 'todos';
      }
      aplicar(elementos);
    });
    if (elementos.categoria) {
      elementos.categoria.addEventListener('change', function () {
        estado.categoria = elementos.categoria.value;
        aplicar(elementos);
      });
    }
    if (elementos.gratis) {
      elementos.gratis.addEventListener('change', function () {
        estado.gratis = elementos.gratis.checked;
        aplicar(elementos);
      });
    }
    ligarBusca(elementos);
  }

  function ligarBusca(elementos) {
    if (!elementos.busca) return;
    let espera = null;
    elementos.busca.addEventListener('input', function () {
      clearTimeout(espera);
      espera = setTimeout(function () {
        estado.q = elementos.busca.value.trim();
        aplicar(elementos);
      }, 180);
    });
    const form = document.querySelector('[data-busca-form]');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        estado.q = elementos.busca.value.trim();
        aplicar(elementos);
        const alvo = document.getElementById('t-agenda');
        if (alvo && alvo.scrollIntoView) alvo.scrollIntoView();
      });
    }
  }

  function iniciarAgenda() {
    const lista = document.querySelector('[data-lista]');
    if (!lista) return;
    const elementos = {
      lista: lista,
      resumo: document.querySelector('[data-resumo]'),
      vazio: document.querySelector('[data-vazio]'),
      calendario: document.querySelector('[data-calendario]'),
      categoria: document.querySelector('[data-filtro-categoria]'),
      gratis: document.querySelector('[data-filtro-gratuito]'),
      busca: document.querySelector('[data-filtro-busca]'),
      limpar: document.querySelector('[data-limpar]'),
      filtros: document.querySelector('[data-filtros]'),
      minha: document.querySelector('[data-minha]'),
    };
    const temEventos = todos('[data-evento]', lista).length > 0;
    lerUrl();
    rotularDias(lista);
    if (temEventos) {
      todos('[data-filtros],[data-visoes]').forEach(function (el) {
        el.hidden = false;
      });
      prepararCalendario(elementos);
      ligarFiltros(elementos);
      ligarPainelMinha(elementos);
      mostrarVisao(elementos);
    } else {
      estado.visao = 'lista';
    }
    minha.aoMudar = function () {
      if (estado.visao === 'minha') aplicar(elementos);
    };
    aplicar(elementos);
  }

  // ------------------------------------------------------------ minha agenda: interface

  let recado = null;
  let recadoTempo = null;

  /** Recado flutuante (role="status"): confirma ações e, ao salvar, leva à minha agenda. */
  function criarRecado() {
    recado = document.createElement('div');
    recado.className = 'recado';
    recado.setAttribute('role', 'status');
    document.body.appendChild(recado);
  }

  function avisar(texto, comLink) {
    if (!recado) return;
    esvaziar(recado);
    const caixa = document.createElement('span');
    caixa.className = 'recado__caixa';
    const frase = document.createElement('span');
    frase.textContent = texto;
    caixa.appendChild(frase);
    recado.appendChild(caixa);
    const menu = document.querySelector('[data-menu-minha] a');
    if (comLink && menu && estado.visao !== 'minha') {
      const link = document.createElement('a');
      link.href = menu.getAttribute('href');
      link.textContent = T.verMinha;
      caixa.appendChild(link);
    }
    recado.className = 'recado recado--visivel';
    clearTimeout(recadoTempo);
    recadoTempo = setTimeout(function () {
      recado.className = 'recado';
    }, 5000);
  }

  function atualizarSalvos() {
    todos('[data-salvar]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(minha.ids.indexOf(b.getAttribute('data-salvar')) !== -1));
    });
    const n = minha.ids.length;
    todos('[data-contador]').forEach(function (el) {
      el.textContent = String(n);
      el.hidden = n === 0;
    });
  }

  function alternarSalvo(id) {
    const posicao = minha.ids.indexOf(id);
    if (posicao === -1) minha.ids.push(id);
    else minha.ids.splice(posicao, 1);
    gravarMinha();
    atualizarSalvos();
    avisar(posicao === -1 ? T.salvo : T.removido, posicao === -1);
    if (minha.aoMudar) minha.aoMudar();
  }

  function mostrar(el, visivel) {
    if (el) el.hidden = !visivel;
  }

  function atualizarPainelMinha(elementos, total) {
    const painel = elementos.minha;
    if (!painel) return;
    mostrar(painel.querySelector('[data-minha-recebida]'), Boolean(minha.recebida) && total > 0 && minha.disponivel);
    mostrar(painel.querySelector('[data-minha-vazia]'), total === 0);
    mostrar(painel.querySelector('[data-minha-acoes]'), total > 0);
    const limpar = painel.querySelector('[data-acao="limpar"]');
    if (limpar) mostrar(limpar.parentNode, !minha.recebida && minha.disponivel);
    if (elementos.vazio) elementos.vazio.hidden = true;
  }

  function importarRecebida(elementos) {
    (minha.recebida || []).forEach(function (id) {
      if (minha.ids.indexOf(id) === -1 && dadoDe(id)) minha.ids.push(id);
    });
    minha.recebida = null;
    gravarMinha();
    atualizarSalvos();
    avisar(T.importado, false);
    aplicar(elementos);
  }

  function limparMinha(elementos) {
    if (window.confirm && !window.confirm(T.limparConfirmar)) return;
    minha.ids = [];
    gravarMinha();
    atualizarSalvos();
    aplicar(elementos);
  }

  function executarAcao(acao, elementos) {
    const lista = selecionados();
    if (acao === 'importar') importarRecebida(elementos);
    else if (acao === 'limpar') limparMinha(elementos);
    else if (!lista.length) return;
    else if (acao === 'ics') baixarIcs(lista);
    else if (acao === 'link') copiarTexto(urlSelecao(lista), T.linkCopiado);
    else if (acao === 'compartilhar') compartilharSelecao(lista);
    else if (acao === 'story') abrirStory(lista, false);
  }

  function ligarPainelMinha(elementos) {
    const painel = elementos.minha;
    if (!painel) return;
    const contato = lerContato();
    const email = painel.querySelector('[data-campo-email]');
    const fone = painel.querySelector('[data-campo-whatsapp]');
    if (email && contato.email) email.value = contato.email;
    if (fone && contato.whatsapp) fone.value = contato.whatsapp;
    if (navigator.share) mostrar(painel.querySelector('[data-acao="compartilhar"]'), true);
    painel.addEventListener('click', function (e) {
      const alvo = maisProximo(e.target, '[data-acao]');
      if (alvo) executarAcao(alvo.getAttribute('data-acao'), elementos);
    });
    todos('[data-envio]', painel).forEach(function (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (form.getAttribute('data-envio') === 'email') enviarEmail(email);
        else enviarWhatsapp(fone);
      });
    });
  }

  // ------------------------------------------------------------ minha agenda: textos, envio e cópia

  function hostDoSite() {
    return DADOS.inicio.split('/')[2] || window.location.host;
  }

  function tituloMinha() {
    return preencher(T.minhaTitulo, { cidade: DADOS.cidade });
  }

  /** Link que abre a mesma seleção em qualquer aparelho (e deixa quem recebe salvá-la). */
  function urlSelecao(lista) {
    const ids = lista.map(function (ev) {
      return ev.id;
    });
    const base = DADOS.inicio || window.location.href.split(/[?#]/)[0];
    return base + '?visao=minha&selecao=' + ids.join(',') + '#t-agenda';
  }

  function textoSelecao(lista, negrito, limite) {
    const linhas = [tituloMinha(), ''];
    lista.slice(0, limite).forEach(function (ev) {
      linhas.push(negrito ? '*' + ev.t + '*' : '• ' + ev.t, ev.q + ', ' + ev.h, ev.l, ev.u, '');
    });
    if (lista.length > limite) linhas.push(preencher(T.maisN, { n: lista.length - limite }), '');
    linhas.push(preencher(T.abrirSelecao, { url: urlSelecao(lista) }));
    return linhas.join('\n');
  }

  function lerContato() {
    try {
      const contato = JSON.parse(lerLocal(CHAVE_CONTATO) || '{}');
      return contato && typeof contato === 'object' ? contato : {};
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      return {};
    }
  }

  /** O contato fica só neste navegador, para não precisar digitar de novo. */
  function guardarContato(campo, valor) {
    const contato = lerContato();
    contato[campo] = valor;
    gravarLocal(CHAVE_CONTATO, JSON.stringify(contato));
  }

  function abrirJanela(url) {
    const janela = window.open(url, '_blank');
    if (janela) janela.opener = null;
    else window.location.href = url;
  }

  function enviarEmail(campo) {
    const lista = selecionados();
    const email = campo ? campo.value.trim() : '';
    if (!lista.length) return;
    if (email && !/^[^\s@?&<>]+@[^\s@?&<>]+\.[^\s@?&<>]+$/.test(email)) {
      avisar(T.emailInvalido, false);
      campo.focus();
      return;
    }
    guardarContato('email', email);
    window.location.href = 'mailto:' + email + '?subject=' + encodeURIComponent(tituloMinha()) + '&body=' + encodeURIComponent(textoSelecao(lista, false, 12));
  }

  /** Número para o wa.me: só dígitos; no site em português, DDD sem o 55 ganha o código do Brasil. */
  function numeroWhatsapp(bruto) {
    const texto = String(bruto || '').trim();
    let numero = texto.replace(/\D/g, '').replace(/^00/, '');
    if (numero && texto.charAt(0) !== '+' && T.ddi && numero.length <= 11) numero = T.ddi + numero.replace(/^0+/, '');
    return numero;
  }

  function enviarWhatsapp(campo) {
    const lista = selecionados();
    if (!lista.length) return;
    const bruto = campo ? campo.value.trim() : '';
    guardarContato('whatsapp', bruto);
    abrirJanela('https://wa.me/' + numeroWhatsapp(bruto) + '?text=' + encodeURIComponent(textoSelecao(lista, true, 15)));
  }

  function compartilharSelecao(lista) {
    if (!navigator.share) return;
    const titulos = lista.map(function (ev) {
      return '• ' + ev.t + ' (' + ev.q + ')';
    });
    navigator.share({ title: tituloMinha(), text: tituloMinha() + '\n' + titulos.join('\n'), url: urlSelecao(lista) }).catch(function () {
      // Cancelado pela pessoa: nada a fazer.
    });
  }

  function copiarAntigo(texto, aviso) {
    const area = document.createElement('textarea');
    area.value = texto;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    document.body.appendChild(area);
    area.select();
    let copiou;
    try {
      copiou = document.execCommand('copy');
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      copiou = false;
    }
    document.body.removeChild(area);
    if (copiou) avisar(aviso, false);
    else window.prompt(aviso, texto);
  }

  function copiarTexto(texto, aviso) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(
        function () {
          avisar(aviso, false);
        },
        function () {
          copiarAntigo(texto, aviso);
        },
      );
    } else {
      copiarAntigo(texto, aviso);
    }
  }

  function baixarArquivo(nome, blob) {
    if (window.navigator.msSaveBlob) {
      window.navigator.msSaveBlob(blob, nome);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = nome;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 10000);
  }

  // ------------------------------------------------------------ minha agenda: arquivo .ics (RFC 5545)

  function escaparIcs(texto) {
    return String(texto || '')
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/([,;])/g, '\\$1');
  }

  /** Dobra em 75 octetos sem partir caracteres UTF-8 (igual ao ics.mjs do gerador). */
  function dobrarIcs(linha) {
    const partes = [];
    let atual = '';
    let bytes = 0;
    let i = 0;
    while (i < linha.length) {
      const codigo = linha.charCodeAt(i);
      const par = codigo >= 0xd800 && codigo <= 0xdbff && i + 1 < linha.length;
      const letra = par ? linha.slice(i, i + 2) : linha.charAt(i);
      const tamanho = par ? 4 : codigo < 0x80 ? 1 : codigo < 0x800 ? 2 : 3;
      if (bytes + tamanho > (partes.length ? 74 : 75)) {
        partes.push(atual);
        atual = '';
        bytes = 0;
      }
      atual += letra;
      bytes += tamanho;
      i += letra.length;
    }
    partes.push(atual);
    return partes.join('\r\n ');
  }

  function carimboUtc(ms) {
    return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }

  /** Data e hora de Alegrete (deslocamento fixo do site) em milissegundos UTC. */
  function utcLocal(data, hora) {
    const d = data.split('-');
    const h = hora.split(':');
    return Date.UTC(Number(d[0]), Number(d[1]) - 1, Number(d[2]), Number(h[0]), Number(h[1])) - DADOS.fusoMin * 60000;
  }

  function datasIcs(ev) {
    if (!ev.hi) {
      return ['DTSTART;VALUE=DATE:' + ev.di.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + somarDias(ev.df || ev.di, 1).replace(/-/g, '')];
    }
    const inicio = utcLocal(ev.di, ev.hi);
    let fim = inicio + 7200000;
    if (ev.hf) fim = utcLocal(ev.df || ev.di, ev.hf);
    else if (ev.df) fim = utcLocal(ev.df, '23:59');
    // Termina depois da meia-noite (22h às 2h): o fim é no dia seguinte.
    if (fim <= inicio) fim += 86400000;
    return ['DTSTART:' + carimboUtc(inicio), 'DTEND:' + carimboUtc(fim)];
  }

  function montarIcs(lista) {
    const agora = carimboUtc(Date.now());
    const linhas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Agenda Alegrete//Minha agenda//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + escaparIcs(tituloMinha()), 'X-WR-TIMEZONE:America/Sao_Paulo'];
    lista.forEach(function (ev) {
      // Mesmo UID do calendário publicado: quem também assina a agenda não fica com o evento repetido.
      linhas.push('BEGIN:VEVENT', 'UID:' + ev.id + '@' + hostDoSite(), 'DTSTAMP:' + agora);
      Array.prototype.push.apply(linhas, datasIcs(ev));
      linhas.push(
        'SUMMARY:' + escaparIcs(ev.t),
        'LOCATION:' + escaparIcs(ev.e),
        'DESCRIPTION:' + escaparIcs([ev.r, ev.u].filter(Boolean).join('\n')),
        'URL:' + ev.u,
        'STATUS:' + (ev.x ? 'CANCELLED' : 'CONFIRMED'),
        'END:VEVENT',
      );
    });
    linhas.push('END:VCALENDAR');
    return linhas.map(dobrarIcs).join('\r\n') + '\r\n';
  }

  function baixarIcs(lista) {
    const ics = montarIcs(lista);
    if (window.Blob && window.URL && URL.createObjectURL) baixarArquivo('minha-agenda-' + DADOS.cidade.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.ics', new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    else window.location.href = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
    avisar(T.icsBaixado, false);
  }

  // ------------------------------------------------------------ imagem para o Instagram (1080 x 1920, formato de story)

  const STORY = { largura: 1080, altura: 1920, margem: 90 };
  const COR = { navy: '#0b2d4f', noite: '#071f38', ouro: '#f4b94e', papel: '#fbf8f1', vermelho: '#a82921', claro: '#c9d6e6' };

  function fonte(peso, tamanho, titulo) {
    return peso + ' ' + tamanho + 'px ' + (titulo ? 'Fraunces, Georgia, serif' : 'Archivo, Arial, sans-serif');
  }

  function carregarFontes() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.all([document.fonts.load(fonte(700, 80, true)), document.fonts.load(fonte(700, 40, false)), document.fonts.load(fonte(400, 40, false))]).catch(function () {
      // Sem as fontes do site, o desenho usa Georgia e Arial.
    });
  }

  function carregarImagem(src) {
    return new Promise(function (resolve) {
      if (!src) {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        resolve(null);
      };
      img.src = src;
    });
  }

  function cortar(g, texto, largura) {
    let t = texto;
    if (g.measureText(t).width <= largura) return t;
    while (t && g.measureText(t + '…').width > largura) t = t.slice(0, -1);
    return t.replace(/[\s,.;:]+$/, '') + '…';
  }

  /** Quebra o texto em linhas que cabem na largura; passa de `maximo` linhas, corta com reticências. */
  function linhasTexto(g, texto, largura, maximo) {
    const linhas = [];
    let atual = '';
    String(texto || '')
      .split(/\s+/)
      .forEach(function (palavra) {
        const teste = atual ? atual + ' ' + palavra : palavra;
        if (!atual || g.measureText(teste).width <= largura) atual = teste;
        else {
          linhas.push(atual);
          atual = palavra;
        }
      });
    if (atual) linhas.push(atual);
    const visiveis = linhas.slice(0, maximo);
    if (linhas.length > maximo) visiveis[maximo - 1] = cortar(g, visiveis[maximo - 1] + ' ' + linhas[maximo], g.measureText(visiveis[maximo - 1]).width);
    return visiveis.map(function (l) {
      return cortar(g, l, largura);
    });
  }

  function escrever(g, linhas, x, y, altura) {
    linhas.forEach(function (l, i) {
      g.fillText(l, x, y + i * altura);
    });
    return y + linhas.length * altura;
  }

  /** Retângulo de cantos arredondados; `r` = { x, y, largura, altura }. */
  function caminhoArredondado(g, r, raio) {
    const x = r.x;
    const y = r.y;
    const largura = r.largura;
    const altura = r.altura;
    g.beginPath();
    g.moveTo(x + raio, y);
    g.lineTo(x + largura - raio, y);
    g.quadraticCurveTo(x + largura, y, x + largura, y + raio);
    g.lineTo(x + largura, y + altura - raio);
    g.quadraticCurveTo(x + largura, y + altura, x + largura - raio, y + altura);
    g.lineTo(x + raio, y + altura);
    g.quadraticCurveTo(x, y + altura, x, y + altura - raio);
    g.lineTo(x, y + raio);
    g.quadraticCurveTo(x, y, x + raio, y);
    g.closePath();
  }

  function circulo(g, x, y, raio, cor) {
    g.fillStyle = cor;
    g.beginPath();
    g.arc(x, y, raio, 0, Math.PI * 2);
    g.fill();
  }

  /** Pasta dos logos oficiais, deduzida do endereço do próprio agenda.js (vale para a raiz, es/, en/ e eventos/). */
  function pastaMarca() {
    const script = document.querySelector('script[src*="assets/js/agenda.js"]');
    return script ? script.src.replace(/assets\/js\/agenda\.js.*$/, 'assets/img/marca/') : 'assets/img/marca/';
  }

  /** Logos do cabeçalho e do rodapé, como no alegrete.org; sem eles o desenho segue só com texto. */
  function carregarLogos() {
    const pasta = pastaMarca();
    return Promise.all([carregarImagem(pasta + 'visit-alegrete-clara.png'), carregarImagem(pasta + 'alegrete-baita-chao-branca.png')]).then(function (imgs) {
      return { topo: imgs[0], rodape: imgs[1] };
    });
  }

  /** Onda da base, como na imagem de compartilhamento do site: faixa azul e, por baixo, o papel. */
  function ondaStory(g, cor, y, sobe, desce) {
    g.fillStyle = cor;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(320, y - sobe, 720, y + desce, 1080, y - sobe);
    g.lineTo(1080, STORY.altura);
    g.lineTo(0, STORY.altura);
    g.fill();
  }

  /** Fundo na identidade do alegrete.org: azul-marinho com brilho suave, pontos da paleta e onda na base. */
  function fundoStory(g, logos) {
    const gradiente = g.createLinearGradient(0, 0, 0, STORY.altura);
    gradiente.addColorStop(0, COR.navy);
    gradiente.addColorStop(1, COR.noite);
    g.fillStyle = gradiente;
    g.fillRect(0, 0, STORY.largura, STORY.altura);
    const brilho = g.createRadialGradient(900, 260, 0, 900, 260, 560);
    brilho.addColorStop(0, 'rgba(244, 185, 78, 0.16)');
    brilho.addColorStop(1, 'rgba(244, 185, 78, 0)');
    g.fillStyle = brilho;
    g.fillRect(0, 0, STORY.largura, STORY.altura);
    ['#a82921', COR.ouro, '#446830', '#6f9bb0', '#8e5b30'].forEach(function (cor, i) {
      circulo(g, 822 + i * 42, 136, 12, cor);
    });
    ondaStory(g, '#1d3f6b', 1790, 40, 50);
    ondaStory(g, COR.papel, 1850, 30, 40);
    if (logos.topo) g.drawImage(logos.topo, STORY.margem, 82, 296, 110);
    else {
      g.textAlign = 'left';
      g.fillStyle = COR.ouro;
      g.font = fonte(800, 38, false);
      g.fillText(('Agenda ' + DADOS.cidade).toUpperCase(), STORY.margem, 150);
    }
  }

  function rodapeStory(g, logos) {
    g.textAlign = 'left';
    g.fillStyle = COR.ouro;
    g.fillRect(STORY.margem, 1556, 70, 4);
    g.fillStyle = COR.claro;
    g.font = fonte(400, 36, false);
    g.fillText(T.storyRodape, STORY.margem, 1620);
    g.fillStyle = '#fff';
    g.font = fonte(700, 52, false);
    g.fillText(hostDoSite(), STORY.margem, 1686);
    if (logos.rodape) g.drawImage(logos.rodape, 750, 1570, 240, 98);
  }

  /** Foto cortada para cobrir o retângulo (como object-fit: cover). */
  function imagemCobrindo(g, img, r) {
    const escala = Math.max(r.largura / img.width, r.altura / img.height);
    const l = img.width * escala;
    const a = img.height * escala;
    g.save();
    caminhoArredondado(g, r, 36);
    g.clip();
    g.drawImage(img, r.x + (r.largura - l) / 2, r.y + (r.altura - a) / 2, l, a);
    g.restore();
  }

  function desenharEvento(g, ev, img) {
    const largura = STORY.largura - 2 * STORY.margem;
    const x = STORY.margem;
    let y = img ? 900 : 640;
    if (img) imagemCobrindo(g, img, { x: x, y: 250, largura: largura, altura: 580 });
    circulo(g, x + 14, y - 13, 14, ev.c || COR.ouro);
    g.fillStyle = COR.claro;
    g.font = fonte(700, 34, false);
    g.fillText(cortar(g, String(ev.k || '').toUpperCase(), largura - 44), x + 44, y);
    g.fillStyle = '#fff';
    g.font = fonte(700, img ? 80 : 104, true);
    y = escrever(g, linhasTexto(g, ev.t, largura, img ? 3 : 4), x, y + (img ? 100 : 130), img ? 92 : 118);
    g.fillStyle = COR.ouro;
    g.font = fonte(700, 46, false);
    y = escrever(g, linhasTexto(g, ev.q, largura, 1), x, y + 30, 60);
    g.fillStyle = '#fff';
    g.font = fonte(400, 42, false);
    y = escrever(g, linhasTexto(g, ev.h, largura, 1), x, y, 56);
    escrever(g, linhasTexto(g, ev.l, largura, 1), x, y, 56);
  }

  function itemSelecao(g, ev, y, largura) {
    const d = paraData(ev.di < HOJE ? HOJE : ev.di);
    const x = STORY.margem;
    g.fillStyle = COR.papel;
    caminhoArredondado(g, { x: x, y: y, largura: 130, altura: 150 }, 24);
    g.fill();
    g.textAlign = 'center';
    g.fillStyle = COR.navy;
    g.font = fonte(700, 64, true);
    g.fillText(String(d.getDate()), x + 65, y + 84);
    g.fillStyle = COR.vermelho;
    g.font = fonte(800, 28, false);
    g.fillText(T.meses[d.getMonth()].slice(0, 3).toUpperCase(), x + 65, y + 124);
    g.textAlign = 'left';
    g.fillStyle = '#fff';
    g.font = fonte(700, 44, false);
    const depois = escrever(g, linhasTexto(g, ev.t, largura - 170, 2), x + 170, y + 46, 52);
    g.fillStyle = COR.claro;
    g.font = fonte(400, 34, false);
    escrever(g, linhasTexto(g, ev.h + ' · ' + ev.l, largura - 170, 1), x + 170, depois + 2, 44);
    return y + 190;
  }

  function desenharSelecao(g, lista) {
    const largura = STORY.largura - 2 * STORY.margem;
    g.fillStyle = '#fff';
    g.font = fonte(700, 92, true);
    let y = escrever(g, linhasTexto(g, tituloMinha(), largura, 2), STORY.margem, 330, 104) + 10;
    const cabem = lista.length > 5 ? 4 : lista.length;
    lista.slice(0, cabem).forEach(function (ev) {
      y = itemSelecao(g, ev, y, largura);
    });
    if (lista.length > cabem) {
      g.fillStyle = COR.ouro;
      g.font = fonte(700, 42, false);
      g.fillText(preencher(T.maisN, { n: lista.length - cabem }), STORY.margem, y + 40);
    }
  }

  function paraBlob(canvas) {
    return new Promise(function (resolve, reject) {
      if (canvas.toBlob) {
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('toBlob'));
        }, 'image/png');
        return;
      }
      const binario = window.atob(canvas.toDataURL('image/png').split(',')[1]);
      const bytes = new Uint8Array(binario.length);
      for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
      resolve(new Blob([bytes], { type: 'image/png' }));
    });
  }

  function desenharStory(lista, unico, img, logos) {
    const canvas = document.createElement('canvas');
    canvas.width = STORY.largura;
    canvas.height = STORY.altura;
    const g = canvas.getContext('2d');
    fundoStory(g, logos);
    if (unico) desenharEvento(g, lista[0], img);
    else desenharSelecao(g, lista);
    rodapeStory(g, logos);
    return paraBlob(canvas);
  }

  function hashtags() {
    const cidade = DADOS.cidade.replace(/\s+/g, '');
    return '#' + cidade + ' #Agenda' + cidade + (DADOS.estado === 'RS' ? ' #RioGrandeDoSul' : '');
  }

  function legendaStory(lista, unico) {
    if (unico) {
      const ev = lista[0];
      return [ev.t, ev.q + ', ' + ev.h, ev.l, '', ev.u, '', hashtags()].join('\n');
    }
    const itens = lista.slice(0, 10).map(function (ev) {
      return '• ' + ev.t + ' (' + ev.q + ')';
    });
    return [tituloMinha(), ''].concat(itens, ['', urlSelecao(lista), '', hashtags()]).join('\n');
  }

  function suportaStory() {
    const canvas = document.createElement('canvas');
    return Boolean(window.Promise && window.Blob && window.URL && URL.createObjectURL && canvas.getContext && canvas.getContext('2d'));
  }

  function abrirStory(lista, unico) {
    if (!lista.length) return;
    avisar(T.storyGerando, false);
    const nome = 'agenda-' + (unico ? lista[0].id : 'minha-selecao') + '.png';
    let img = null;
    let logos = { topo: null, rodape: null };
    carregarFontes()
      .then(carregarLogos)
      .then(function (carregados) {
        logos = carregados;
        return carregarImagem(unico ? lista[0].img : null);
      })
      .then(function (carregada) {
        img = carregada;
        return desenharStory(lista, unico, img, logos);
      })
      .catch(function (erro) {
        // Imagem de outra origem (prévia local) "suja" o canvas: refaz sem a foto e sem os logos.
        if (img || logos.topo || logos.rodape) return desenharStory(lista, unico, null, { topo: null, rodape: null });
        throw erro;
      })
      .then(function (blob) {
        mostrarStory(blob, legendaStory(lista, unico), nome);
      })
      .catch(function () {
        avisar(T.storyErro, false);
      });
  }

  // ------------------------------------------------------------ janela da imagem (prévia, compartilhar, baixar, legenda)

  let storyAberta = null;

  function criar(tag, classe, texto) {
    const el = document.createElement(tag);
    if (classe) el.className = classe;
    if (texto) el.textContent = texto;
    return el;
  }

  function botaoStory(classe, texto, acao) {
    const b = criar('button', 'botao ' + classe, texto);
    b.type = 'button';
    b.addEventListener('click', acao);
    return b;
  }

  function criarArquivo(blob, nome) {
    try {
      return new File([blob], nome, { type: 'image/png' });
      // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
    } catch (e) {
      return null;
    }
  }

  function fecharStory() {
    if (!storyAberta) return;
    document.body.removeChild(storyAberta.fundo);
    document.removeEventListener('keydown', storyAberta.teclado);
    URL.revokeObjectURL(storyAberta.url);
    if (storyAberta.antes && storyAberta.antes.focus) storyAberta.antes.focus();
    storyAberta = null;
  }

  /** Mantém o foco dentro da janela (Tab e Shift+Tab) e fecha com Esc. */
  function tecladoStory(caixa) {
    return function (e) {
      if (e.key === 'Escape' || e.key === 'Esc') {
        fecharStory();
        return;
      }
      if (e.key !== 'Tab') return;
      const focaveis = todos('button, a[href], textarea', caixa);
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      if (e.shiftKey && document.activeElement === primeiro) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && document.activeElement === ultimo) {
        e.preventDefault();
        primeiro.focus();
      }
    };
  }

  function acoesStory(blob, legenda, nome, url) {
    const grupo = criar('p', 'acoes__grupo');
    const arquivo = criarArquivo(blob, nome);
    if (arquivo && navigator.share && navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      grupo.appendChild(
        botaoStory('botao--instagram', T.storyCompartilhar, function () {
          copiarTexto(legenda, T.legendaCopiada);
          navigator.share({ files: [arquivo], text: legenda }).catch(function () {
            // Cancelado pela pessoa: nada a fazer.
          });
        }),
      );
    }
    const baixar = criar('a', 'botao botao--contorno', T.storyBaixar);
    baixar.href = url;
    baixar.download = nome;
    baixar.addEventListener('click', function () {
      copiarTexto(legenda, T.legendaCopiada);
    });
    grupo.appendChild(baixar);
    return grupo;
  }

  function mostrarStory(blob, legenda, nome) {
    fecharStory();
    if (recado) recado.className = 'recado';
    const url = URL.createObjectURL(blob);
    const fundo = criar('div', 'story');
    const caixa = criar('div', 'story__caixa');
    caixa.setAttribute('role', 'dialog');
    caixa.setAttribute('aria-modal', 'true');
    caixa.setAttribute('aria-labelledby', 'story-titulo');
    const titulo = criar('h2', 'story__titulo', T.storyTitulo);
    titulo.id = 'story-titulo';
    const img = criar('img', 'story__img');
    img.src = url;
    img.width = 270;
    img.height = 480;
    img.alt = legenda.split('\n')[0];
    const rotulo = criar('label', 'campo__rotulo', T.storyLegenda);
    rotulo.setAttribute('for', 'story-legenda');
    const area = criar('textarea', 'story__legenda');
    area.id = 'story-legenda';
    area.readOnly = true;
    area.rows = 5;
    area.value = legenda;
    const rodape = criar('p', 'acoes__grupo');
    rodape.appendChild(
      botaoStory('botao--contorno', T.storyCopiar, function () {
        copiarTexto(legenda, T.legendaCopiada);
      }),
    );
    rodape.appendChild(botaoStory('botao--contorno', T.storyFechar, fecharStory));
    [titulo, img, criar('p', 'story__dica', T.storyDica), acoesStory(blob, legenda, nome, url), rotulo, area, rodape].forEach(function (el) {
      caixa.appendChild(el);
    });
    fundo.appendChild(caixa);
    fundo.addEventListener('click', function (e) {
      if (e.target === fundo) fecharStory();
    });
    document.body.appendChild(fundo);
    storyAberta = { fundo: fundo, url: url, antes: document.activeElement, teclado: tecladoStory(caixa) };
    document.addEventListener('keydown', storyAberta.teclado);
    const primeiro = caixa.querySelector('button, a[href]');
    if (primeiro) primeiro.focus();
  }

  // ------------------------------------------------------------ minha agenda: início

  function iniciarMinha() {
    lerMinha();
    criarRecado();
    // Na página inicial, os dados trazem todos os eventos por vir: o que não
    // está mais lá já passou e sai da seleção.
    if (DADOS.ok && document.querySelector('[data-lista]')) {
      const antes = minha.ids.length;
      minha.ids = minha.ids.filter(dadoDe);
      if (minha.ids.length !== antes) gravarMinha();
    }
    if (minha.disponivel) {
      todos('[data-salvar],[data-menu-minha],[data-salvar-bloco]').forEach(function (el) {
        el.hidden = false;
      });
      document.addEventListener('click', function (e) {
        const botao = maisProximo(e.target, 'button[data-salvar]');
        if (botao) alternarSalvo(botao.getAttribute('data-salvar'));
      });
    }
    const imagem = suportaStory();
    todos('[data-story]').forEach(function (botao) {
      if (!imagem) return;
      botao.hidden = false;
      botao.addEventListener('click', function () {
        const ev = dadoDe(botao.getAttribute('data-story'));
        if (ev) abrirStory([ev], true);
      });
    });
    if (!imagem) mostrar(document.querySelector('[data-acao="story"]'), false);
    atualizarSalvos();
  }

  // ------------------------------------------------------------ página do evento

  function iniciarCompartilhar() {
    const botao = document.querySelector('[data-compartilhar]');
    if (botao && navigator.share) {
      botao.addEventListener('click', function (e) {
        e.preventDefault();
        navigator.share({ title: botao.getAttribute('data-titulo'), text: botao.getAttribute('data-texto'), url: botao.getAttribute('data-url') }).catch(function () {
          // Cancelado pela pessoa: nada a fazer.
        });
      });
      const rotulo = botao.lastChild;
      if (rotulo && rotulo.nodeType === 3) rotulo.textContent = ' ' + T.compartilhar;
    }
    const copiar = document.querySelector('[data-copiar]');
    if (copiar && navigator.clipboard && navigator.clipboard.writeText) {
      copiar.hidden = false;
      copiar.addEventListener('click', function () {
        navigator.clipboard.writeText(copiar.getAttribute('data-copiar')).then(function () {
          copiar.lastChild.textContent = ' ' + T.copiado;
        });
      });
    }
  }

  // ------------------------------------------------------------ idioma

  /** Guarda o idioma escolhido no seletor (a versão em português respeita a escolha). */
  function iniciarIdiomas() {
    todos('[data-idioma]').forEach(function (link) {
      link.addEventListener('click', function () {
        try {
          window.localStorage.setItem('alegrete-lang', link.getAttribute('data-idioma'));
          // eslint-disable-next-line no-unused-vars -- "catch {" sem variável não existe no ES2015 (celulares antigos).
        } catch (e) {
          // Sem localStorage: o link funciona igual, só não lembra a escolha.
        }
      });
    });
  }

  function iniciar() {
    iniciarMinha();
    iniciarAgenda();
    iniciarCompartilhar();
    iniciarIdiomas();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
