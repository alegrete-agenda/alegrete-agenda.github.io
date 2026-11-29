/* Agenda Alegrete: filtros, busca, calendário e compartilhamento.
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
      const valor = decodeURIComponent((kv[1] || '').replace(/\+/g, ' '));
      if (chave === 'q' || chave === 'categoria' || chave === 'dia') estado[chave] = valor;
      if (chave === 'periodo' && intervalo(valor)) estado.periodo = valor;
      if (chave === 'gratis') estado.gratis = valor === '1';
      if (chave === 'visao' && valor === 'calendario') estado.visao = valor;
    });
  }

  function gravarUrl() {
    if (!window.history || !window.history.replaceState) return;
    const partes = [];
    if (estado.q) partes.push('q=' + encodeURIComponent(estado.q));
    if (estado.categoria) partes.push('categoria=' + encodeURIComponent(estado.categoria));
    if (estado.periodo !== 'todos') partes.push('periodo=' + estado.periodo);
    if (estado.gratis) partes.push('gratis=1');
    if (estado.dia) partes.push('dia=' + estado.dia);
    if (estado.visao === 'calendario') partes.push('visao=calendario');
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
    const ini = cartao.getAttribute('data-inicio');
    const fim = cartao.getAttribute('data-fim');
    if (fim < HOJE) return false;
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
    atualizarControles(elementos);
    if (elementos.calendario && !elementos.calendario.hidden) desenharCalendario(elementos);
    gravarUrl();
  }

  function filtrosAtivos() {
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
    elementos.calendario.hidden = !calendario;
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
      mostrarVisao(elementos);
    }
    aplicar(elementos);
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
    iniciarAgenda();
    iniciarCompartilhar();
    iniciarIdiomas();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
