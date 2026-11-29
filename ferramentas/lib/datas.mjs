// Datas da agenda. Alegrete fica no fuso de Brasília (UTC-3, sem horário de
// verão desde 2019), então toda conta de "hoje" usa o deslocamento fixo do
// site em vez do fuso da máquina que gera o site (o contêiner roda em UTC).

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

/** "sábado, 6 de dezembro de 2026" (o ano só aparece se for outro). */
export function dataPorExtenso(texto, { anoReferencia = null, semana = true } = {}) {
  const d = paraDia(texto);
  const dia = d.getUTCDate();
  const mes = MESES[d.getUTCMonth()];
  const ano = d.getUTCFullYear();
  const base = `${dia === 1 ? '1º' : dia} de ${mes}`;
  const comAno = anoReferencia === ano ? base : `${base} de ${ano}`;
  return semana ? `${DIAS_SEMANA[d.getUTCDay()]}, ${comAno}` : comAno;
}

/** Rótulo do grupo de um dia na lista: "Hoje", "Amanhã" ou a data por extenso. */
export function rotuloDia(texto, hoje) {
  const dif = diferencaDias(hoje, texto);
  if (dif === 0) return 'Hoje';
  if (dif === 1) return 'Amanhã';
  const extenso = dataPorExtenso(texto, { anoReferencia: paraDia(hoje).getUTCFullYear() });
  return extenso.charAt(0).toUpperCase() + extenso.slice(1);
}

/** "19h", "19h30". */
export function horaCurta(hora) {
  if (!hora) return '';
  const [h, m] = hora.split(':');
  return m === '00' ? `${Number(h)}h` : `${Number(h)}h${m}`;
}

/** Descrição do horário de um evento: "19h às 23h", "a partir das 20h", "dia inteiro". */
export function faixaHorario(ev) {
  if (ev.hora_inicio && ev.hora_fim && (!ev.data_fim || ev.data_fim === ev.data_inicio)) {
    return `${horaCurta(ev.hora_inicio)} às ${horaCurta(ev.hora_fim)}`;
  }
  if (ev.hora_inicio) return `${horaCurta(ev.hora_inicio)}`;
  return 'Horário a confirmar';
}

/** Período completo: "6 de dezembro, 19h" ou "6 a 8 de dezembro" ou "30 de novembro a 2 de dezembro". */
export function periodoPorExtenso(ev, anoReferencia) {
  const ini = paraDia(ev.data_inicio);
  if (!ev.data_fim || ev.data_fim === ev.data_inicio) {
    return dataPorExtenso(ev.data_inicio, { anoReferencia });
  }
  const fim = paraDia(ev.data_fim);
  const mesmoAno = ini.getUTCFullYear() === fim.getUTCFullYear();
  const anoFim = fim.getUTCFullYear() === anoReferencia ? '' : ` de ${fim.getUTCFullYear()}`;
  if (mesmoAno && ini.getUTCMonth() === fim.getUTCMonth()) {
    return `${ini.getUTCDate()} a ${fim.getUTCDate()} de ${MESES[fim.getUTCMonth()]}${anoFim}`;
  }
  const iniTxt = `${ini.getUTCDate()} de ${MESES[ini.getUTCMonth()]}${mesmoAno ? '' : ` de ${ini.getUTCFullYear()}`}`;
  return `${iniTxt} a ${fim.getUTCDate()} de ${MESES[fim.getUTCMonth()]}${anoFim}`;
}

/** Data e hora em ISO 8601 com o deslocamento do site (para JSON-LD e <time>). */
export function isoLocal(data, hora, fuso = '-03:00') {
  if (!hora) return data;
  return `${data}T${hora}:00${fuso}`;
}
