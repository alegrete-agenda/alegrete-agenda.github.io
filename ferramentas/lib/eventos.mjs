// Modelo de evento: validação, normalização e ordenação. É a fonte única das
// regras: o gerador do site e o agente do WhatsApp importam este arquivo.

import { dataValida, horaValida, diferencaDias, somarDias } from './datas.mjs';
import { slug } from './html.mjs';

export const SITUACOES = ['confirmado', 'adiado', 'cancelado'];

export const LIMITES = {
  titulo: 120,
  resumo: 220,
  descricao: 4000,
  preco: 160,
  organizador: 160,
  observacao: 300,
  imagem_alt: 300,
  link_rotulo: 40,
};

const CAMPOS_TEXTO = Object.keys(LIMITES);

// Idiomas além do português e campos que têm tradução. Nomes de locais,
// organizadores, contatos, datas e horários não são traduzidos.
export const IDIOMAS_TRADUCAO = ['es', 'en'];
export const CAMPOS_TRADUZIVEIS = ['titulo', 'resumo', 'descricao', 'preco', 'observacao', 'imagem_alt', 'link_rotulo'];
const CAMPOS_CONTATO = ['whatsapp', 'telefone', 'email', 'instagram', 'site'];
const CAMPOS_LOCAL = ['nome', 'endereco', 'bairro', 'mapa'];

function texto(valor) {
  if (valor === null || valor === undefined) return '';
  return String(valor).replace(/\s+$/g, '').replace(/^\s+/g, '');
}

function textoOuNulo(valor) {
  const t = texto(valor);
  return t ? t : null;
}

/** Cria um id legível e único: "festival-de-inverno-2026-07-12". */
export function novoId(ev, existentes = new Set()) {
  const base = `${slug(ev.titulo, 50) || 'evento'}-${ev.data_inicio || 'sem-data'}`;
  let id = base;
  let n = 2;
  while (existentes.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}

/** Normaliza campos (aparas, nulos, tipos) sem inventar informação. */
export function normalizar(bruto) {
  const ev = { ...bruto };
  ev.titulo = texto(ev.titulo);
  for (const campo of CAMPOS_TEXTO.filter((c) => c !== 'titulo')) ev[campo] = textoOuNulo(ev[campo]);
  ev.categoria = texto(ev.categoria) || 'outros';
  ev.data_inicio = texto(ev.data_inicio);
  ev.data_fim = textoOuNulo(ev.data_fim);
  if (ev.data_fim === ev.data_inicio) ev.data_fim = null;
  ev.hora_inicio = textoOuNulo(ev.hora_inicio);
  ev.hora_fim = textoOuNulo(ev.hora_fim);
  ev.link = textoOuNulo(ev.link);
  ev.imagem = textoOuNulo(ev.imagem);
  ev.gratuito = ev.gratuito === true ? true : ev.gratuito === false ? false : null;
  ev.destaque = ev.destaque === true;
  ev.situacao = SITUACOES.includes(ev.situacao) ? ev.situacao : 'confirmado';
  const local = ev.local && typeof ev.local === 'object' ? ev.local : { nome: ev.local };
  ev.local = {};
  for (const c of CAMPOS_LOCAL) ev.local[c] = textoOuNulo(local[c]);
  const contato = ev.contato && typeof ev.contato === 'object' ? ev.contato : {};
  ev.contato = {};
  for (const c of CAMPOS_CONTATO) {
    const v = textoOuNulo(contato[c]);
    if (v) ev.contato[c] = v;
  }
  const traducoes = normalizarTraducoes(ev.traducoes);
  if (traducoes) ev.traducoes = traducoes;
  else delete ev.traducoes;
  return ev;
}

/** Só os idiomas e campos conhecidos, aparados; idioma sem nenhum campo some. */
function normalizarTraducoes(bruto) {
  if (!bruto || typeof bruto !== 'object') return null;
  const saida = {};
  for (const idioma of IDIOMAS_TRADUCAO) {
    const origem = bruto[idioma];
    if (!origem || typeof origem !== 'object') continue;
    const campos = {};
    for (const c of CAMPOS_TRADUZIVEIS) {
      const v = textoOuNulo(origem[c]);
      if (v) campos[c] = v;
    }
    if (Object.keys(campos).length) saida[idioma] = campos;
  }
  return Object.keys(saida).length ? saida : null;
}

function duracaoDias(ev) {
  if (!dataValida(ev.data_inicio) || !ev.data_fim || !dataValida(ev.data_fim)) return 0;
  return diferencaDias(ev.data_inicio, ev.data_fim);
}

const ehHttp = (v) => /^https?:\/\//i.test(v);

// Cada verificação: [teste que indica problema, mensagem em português simples].
const VERIFICACOES = [
  [(ev) => !ev.id || !/^[a-z0-9][a-z0-9-]{2,90}$/.test(ev.id), 'identificador inválido'],
  [(ev) => !ev.titulo, 'falta o nome do evento'],
  [(ev) => !dataValida(ev.data_inicio), 'falta a data (ou ela é inválida)'],
  [(ev) => ev.data_fim && !dataValida(ev.data_fim), 'data de término inválida'],
  [(ev) => duracaoDias(ev) < 0, 'a data de término vem antes da data de início'],
  [(ev) => duracaoDias(ev) > 366, 'o evento dura mais de um ano'],
  [(ev) => ev.hora_inicio && !horaValida(ev.hora_inicio), 'horário de início inválido (use HH:MM)'],
  [(ev) => ev.hora_fim && !horaValida(ev.hora_fim), 'horário de término inválido (use HH:MM)'],
  [(ev) => !ev.local || !ev.local.nome, 'falta o local'],
  [(ev) => ev.link && !ehHttp(ev.link), 'o link deve começar com http:// ou https://'],
  [(ev) => ev.local && ev.local.mapa && !ehHttp(ev.local.mapa), 'o link do mapa deve começar com https://'],
  [(ev) => ev.imagem && !/^img\/eventos\/[a-z0-9-]+$/.test(ev.imagem), 'caminho de imagem inválido'],
];

/** Lista de problemas (vazia se o evento estiver bom). Mensagens em português simples. */
export function problemas(ev, categorias = null) {
  const erros = VERIFICACOES.filter(([teste]) => teste(ev)).map(([, mensagem]) => mensagem);
  if (categorias && !categorias.includes(ev.categoria)) erros.push(`categoria desconhecida: ${ev.categoria}`);
  for (const [campo, max] of Object.entries(LIMITES)) {
    if (ev[campo] && String(ev[campo]).length > max) erros.push(`${campo} passa de ${max} caracteres`);
    for (const idioma of IDIOMAS_TRADUCAO) {
      const t = ev.traducoes && ev.traducoes[idioma];
      if (t && t[campo] && String(t[campo]).length > max) erros.push(`${campo} (${idioma}) passa de ${max} caracteres`);
    }
  }
  return erros;
}

/** Último dia em que o evento acontece. */
/**
 * Município do evento. Se o endereço já traz "Cidade/UF" ou "Cidade - UF"
 * (evento em município vizinho, como "Manoel Viana/RS"), vale o do endereço,
 * e a cidade do site não é acrescentada: antes saía "Manoel Viana/RS,
 * Alegrete - RS" no Google Agenda, no .ics e no mapa.
 */
const MUNICIPIO_NO_ENDERECO = /(?:^|[,(])\s*([^,()/]+?)\s*(?:\/|\s-\s)\s*([A-Z]{2})(?![A-Za-z])/;

export function municipioDoEvento(ev, site) {
  const m = MUNICIPIO_NO_ENDERECO.exec((ev.local && ev.local.endereco) || '');
  if (m) return { cidade: m[1].trim(), estado: m[2], noEndereco: true };
  return { cidade: site.cidade, estado: site.estado, noEndereco: false };
}

/** Partes do lugar para mapa e calendário, com a cidade do site só quando o endereço não traz município. */
export function lugarCompleto(ev, site, partes) {
  const lista = [...new Set(partes.filter(Boolean))];
  if (!municipioDoEvento(ev, site).noEndereco) lista.push(`${site.cidade} - ${site.estado}`);
  return lista.join(', ');
}

export function ultimoDia(ev) {
  return ev.data_fim || ev.data_inicio;
}

/** Um evento é "futuro" (aparece na agenda) até o fim do seu último dia. */
export function estaPorVir(ev, hoje) {
  return diferencaDias(hoje, ultimoDia(ev)) >= 0;
}

/** Dia em que o evento aparece na lista: o início, ou hoje se já começou. */
export function diaNaLista(ev, hoje) {
  return diferencaDias(hoje, ev.data_inicio) >= 0 ? ev.data_inicio : hoje;
}

export function comparar(a, b) {
  return (
    a.data_inicio.localeCompare(b.data_inicio) ||
    (a.hora_inicio || '99:99').localeCompare(b.hora_inicio || '99:99') ||
    a.titulo.localeCompare(b.titulo, 'pt-BR')
  );
}

/**
 * Evento no idioma pedido: os campos traduzidos substituem os originais,
 * campo a campo. `originais` lista os campos que ficaram em português (para
 * a página marcá-los com lang="pt-BR") e `traduzido` diz se havia ao menos o
 * título traduzido; sem ele, a página mostra o original com um aviso.
 */
export function localizar(ev, idioma) {
  // titulo_pt fica na cópia para a busca achar o evento também pelo nome original.
  const copia = { ...ev, idioma, titulo_pt: ev.titulo, originais: [], traduzido: true };
  if (idioma === 'pt') return copia;
  const t = (ev.traducoes && ev.traducoes[idioma]) || {};
  for (const c of CAMPOS_TRADUZIVEIS) {
    if (t[c]) copia[c] = t[c];
    else if (ev[c]) copia.originais.push(c);
  }
  copia.traduzido = Boolean(t.titulo);
  return copia;
}

/** Dias (AAAA-MM-DD) cobertos por um evento, para o calendário. */
export function diasDoEvento(ev) {
  const fim = ultimoDia(ev);
  const dias = [];
  for (let d = ev.data_inicio; diferencaDias(d, fim) >= 0 && dias.length < 400; d = somarDias(d, 1)) dias.push(d);
  return dias;
}

/** Lê e valida a lista inteira; devolve os eventos e os erros por id. */
export function validarLista(lista, categorias) {
  const ids = new Set();
  const erros = [];
  const eventos = [];
  for (const bruto of lista) {
    const ev = normalizar(bruto);
    const p = problemas(ev, categorias);
    if (ids.has(ev.id)) p.push('identificador repetido');
    ids.add(ev.id);
    if (p.length) erros.push({ id: ev.id || '(sem id)', problemas: p });
    else eventos.push(ev);
  }
  return { eventos: eventos.sort(comparar), erros };
}
