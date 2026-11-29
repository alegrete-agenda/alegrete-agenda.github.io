// Datas da agenda. Alegrete fica no fuso de Brasília (UTC-3, sem horário de
// verão desde 2019), então toda conta de "hoje" usa o deslocamento fixo do
// site em vez do fuso da máquina que gera o site (o contêiner roda em UTC).

import { calendarioDe } from './i18n.mjs';

export const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
export const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export const DIAS_CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

const RE_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_HORA = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Confere uma data AAAA-MM-DD de calendário (recusa 31 de fevereiro). */
export function dataValida(texto) {
  const m = RE_DATA.exec(String(texto || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function horaValida(texto) {
  return RE_HORA.test(String(texto || ''));
}

/** Converte AAAA-MM-DD em Date à meia-noite UTC (só para aritmética de dias). */
export function paraDia(texto) {
  const [a, m, d] = texto.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

export function deDia(data) {
  return data.toISOString().slice(0, 10);
}

export function somarDias(texto, n) {
  const d = paraDia(texto);
  d.setUTCDate(d.getUTCDate() + n);
  return deDia(d);
}

export function diferencaDias(a, b) {
  return Math.round((paraDia(b) - paraDia(a)) / 86400000);
}

/** "Hoje" no fuso do site, como AAAA-MM-DD. */
export function hojeNoFuso(fuso = '-03:00', agora = new Date()) {
  const [h, m] = fuso.slice(1).split(':').map(Number);
  const sinal = fuso[0] === '-' ? -1 : 1;
  const local = new Date(agora.getTime() + sinal * (h * 60 + m) * 60000);
  return local.toISOString().slice(0, 10);
}

export function diaDaSemana(texto) {
  return paraDia(texto).getUTCDay();
}

/** Dia do mês por extenso: "1º" só no português. */
function diaTexto(dia, idioma) {
  return idioma === 'pt' && dia === 1 ? '1º' : String(dia);
}

/** "6 de dezembro", "6 de diciembre", "December 6" (com o ano, se pedido). */
function diaMes(d, idioma, comAno) {
  const cal = calendarioDe(idioma);
  const dia = diaTexto(d.getUTCDate(), idioma);
  const mes = cal.meses[d.getUTCMonth()];
  const ano = d.getUTCFullYear();
  if (idioma === 'en') return comAno ? `${mes} ${dia}, ${ano}` : `${mes} ${dia}`;
  return comAno ? `${dia} de ${mes} de ${ano}` : `${dia} de ${mes}`;
}

/** "sábado, 6 de dezembro de 2026" (o ano só aparece se for outro). */
export function dataPorExtenso(texto, { anoReferencia = null, semana = true, idioma = 'pt' } = {}) {
  const d = paraDia(texto);
  const base = diaMes(d, idioma, anoReferencia !== d.getUTCFullYear());
  if (!semana) return base;
  const nomeDia = calendarioDe(idioma).semana[d.getUTCDay()];
  return idioma === 'es' ? `${nomeDia} ${base}` : `${nomeDia}, ${base}`;
}

/** "4 de dez", "4 de dic", "Dec 4": data curta do "até" nos cartões. */
export function dataCurta(texto, idioma = 'pt') {
  const d = paraDia(texto);
  const mes = calendarioDe(idioma).mesesCurtos[d.getUTCMonth()];
  return idioma === 'en' ? `${mes} ${d.getUTCDate()}` : `${d.getUTCDate()} de ${mes}`;
}

const HOJE_AMANHA = { pt: ['Hoje', 'Amanhã'], es: ['Hoy', 'Mañana'], en: ['Today', 'Tomorrow'] };

/** Rótulo do grupo de um dia na lista: "Hoje", "Amanhã" ou a data por extenso. */
export function rotuloDia(texto, hoje, idioma = 'pt') {
  const dif = diferencaDias(hoje, texto);
  const [rHoje, rAmanha] = HOJE_AMANHA[idioma] || HOJE_AMANHA.pt;
  if (dif === 0) return rHoje;
  if (dif === 1) return rAmanha;
  const extenso = dataPorExtenso(texto, { anoReferencia: paraDia(hoje).getUTCFullYear(), idioma });
  return extenso.charAt(0).toUpperCase() + extenso.slice(1);
}

/** Verdadeiro se o rótulo é "Hoje"/"Amanhã" em algum idioma (ganha a data por extenso ao lado). */
export function rotuloRelativo(rotulo) {
  return Object.values(HOJE_AMANHA).some((par) => par.includes(rotulo));
}

/** "19h", "19h30" (pt); "19 h", "19:30 h" (es); "7 pm", "7:30 pm" (en). */
export function horaCurta(hora, idioma = 'pt') {
  if (!hora) return '';
  const [h, m] = hora.split(':');
  const hh = Number(h);
  if (idioma === 'en') {
    const sufixo = hh < 12 ? 'am' : 'pm';
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return m === '00' ? `${h12} ${sufixo}` : `${h12}:${m} ${sufixo}`;
  }
  if (idioma === 'es') return m === '00' ? `${hh} h` : `${hh}:${m} h`;
  return m === '00' ? `${hh}h` : `${hh}h${m}`;
}

const ATE_HORA = { pt: 'às', es: 'a', en: 'to' };
const SEM_HORA = { pt: 'Horário a confirmar', es: 'Horario a confirmar', en: 'Time to be confirmed' };

/** Descrição do horário de um evento: "19h às 23h", "19 h a 23 h", "7 pm to 11 pm". */
export function faixaHorario(ev, idioma = 'pt') {
  if (ev.hora_inicio && ev.hora_fim && (!ev.data_fim || ev.data_fim === ev.data_inicio)) {
    return `${horaCurta(ev.hora_inicio, idioma)} ${ATE_HORA[idioma] || ATE_HORA.pt} ${horaCurta(ev.hora_fim, idioma)}`;
  }
  if (ev.hora_inicio) return horaCurta(ev.hora_inicio, idioma);
  return SEM_HORA[idioma] || SEM_HORA.pt;
}

/** Período completo: "6 a 8 de dezembro", "6 al 8 de diciembre", "December 6 to 8". */
export function periodoPorExtenso(ev, anoReferencia, idioma = 'pt') {
  const ini = paraDia(ev.data_inicio);
  if (!ev.data_fim || ev.data_fim === ev.data_inicio) {
    return dataPorExtenso(ev.data_inicio, { anoReferencia, idioma });
  }
  const fim = paraDia(ev.data_fim);
  const mesmoAno = ini.getUTCFullYear() === fim.getUTCFullYear();
  const anoFimOutro = fim.getUTCFullYear() !== anoReferencia;
  const cal = calendarioDe(idioma);
  if (mesmoAno && ini.getUTCMonth() === fim.getUTCMonth()) {
    const mes = cal.meses[fim.getUTCMonth()];
    const ano = anoFimOutro ? fim.getUTCFullYear() : '';
    if (idioma === 'en') return `${mes} ${ini.getUTCDate()} to ${fim.getUTCDate()}${ano ? `, ${ano}` : ''}`;
    const liga = idioma === 'es' ? 'al' : 'a';
    return `${ini.getUTCDate()} ${liga} ${fim.getUTCDate()} de ${mes}${ano ? ` de ${ano}` : ''}`;
  }
  const iniTxt = diaMes(ini, idioma, !mesmoAno);
  const fimTxt = diaMes(fim, idioma, anoFimOutro);
  const liga = { pt: 'a', es: 'al', en: 'to' }[idioma] || 'a';
  return `${iniTxt} ${liga} ${fimTxt}`;
}

/** Data e hora em ISO 8601 com o deslocamento do site (para JSON-LD e <time>). */
export function isoLocal(data, hora, fuso = '-03:00') {
  if (!hora) return data;
  return `${data}T${hora}:00${fuso}`;
}
