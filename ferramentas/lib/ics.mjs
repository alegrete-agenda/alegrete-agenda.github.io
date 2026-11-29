// Calendário iCalendar (RFC 5545) para "Adicionar à agenda" e para assinar a
// agenda inteira no celular (Google Agenda, Calendário do iPhone, Outlook).

import { Buffer } from 'node:buffer';
import { somarDias } from './datas.mjs';

function escapar(texto) {
  return String(texto || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/([,;])/g, '\\$1');
}

/** Dobra linhas em 75 octetos (exigência da RFC), sem partir caracteres UTF-8. */
function dobrar(linha) {
  const partes = [];
  let atual = '';
  let bytes = 0;
  for (const ch of linha) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (partes.length ? 74 : 75)) {
      partes.push(atual);
      atual = '';
      bytes = 0;
    }
    atual += ch;
    bytes += n;
  }
  partes.push(atual);
  return partes.join('\r\n ');
}

/** Converte data e hora locais (deslocamento fixo) em carimbo UTC "AAAAMMDDTHHMMSSZ". */
function utc(data, hora, fuso) {
  const iso = `${data}T${hora}:00${fuso}`;
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

// Prefixo do título de evento cancelado, no idioma do calendário.
const PREFIXO_CANCELADO = { pt: 'CANCELADO: ', es: 'CANCELADO: ', en: 'CANCELLED: ' };

/** Endereço da página do evento (no idioma dele, quando o gerador o informa). */
function urlEvento(ev, site) {
  return ev.url_pagina || `${site.url}/eventos/${ev.id}/`;
}

function compacta(data) {
  return data.replace(/-/g, '');
}

export function linhasEvento(ev, site, agora) {
  const fuso = site.fuso || '-03:00';
  const linhas = ['BEGIN:VEVENT', `UID:${ev.id}@${new URL(site.url).host}`, `DTSTAMP:${agora}`];
  if (ev.hora_inicio) {
    linhas.push(`DTSTART:${utc(ev.data_inicio, ev.hora_inicio, fuso)}`);
    const diaFim = ev.data_fim || ev.data_inicio;
    if (ev.hora_fim) {
      linhas.push(`DTEND:${utc(diaFim, ev.hora_fim, fuso)}`);
    } else if (ev.data_fim) {
      linhas.push(`DTEND:${utc(diaFim, '23:59', fuso)}`);
    } else {
      linhas.push('DURATION:PT2H');
    }
  } else {
    linhas.push(`DTSTART;VALUE=DATE:${compacta(ev.data_inicio)}`);
    linhas.push(`DTEND;VALUE=DATE:${compacta(somarDias(ev.data_fim || ev.data_inicio, 1))}`);
  }
  linhas.push(`SUMMARY:${escapar((ev.situacao === 'cancelado' ? PREFIXO_CANCELADO[ev.idioma] || PREFIXO_CANCELADO.pt : '') + ev.titulo)}`);
  const lugar = [ev.local.nome, ev.local.endereco, ev.local.bairro, `${site.cidade} - ${site.estado}`].filter(Boolean).join(', ');
  linhas.push(`LOCATION:${escapar(lugar)}`);
  const url = urlEvento(ev, site);
  const descricao = [ev.resumo || '', ev.preco ? `Valor: ${ev.preco}` : '', `Mais informações: ${url}`].filter(Boolean).join('\n');
  linhas.push(`DESCRIPTION:${escapar(descricao)}`);
  linhas.push(`URL:${url}`);
  if (ev.situacao === 'cancelado') linhas.push('STATUS:CANCELLED');
  else linhas.push('STATUS:CONFIRMED');
  linhas.push('END:VEVENT');
  return linhas;
}

export function calendario(eventos, site, nome, agora = new Date()) {
  const carimbo = agora.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const linhas = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Agenda Alegrete//Calendário de eventos//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapar(nome)}`,
    'X-WR-TIMEZONE:America/Sao_Paulo',
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
  ];
  for (const ev of eventos) linhas.push(...linhasEvento(ev, site, carimbo));
  linhas.push('END:VCALENDAR');
  return linhas.map(dobrar).join('\r\n') + '\r\n';
}

/** Link "Adicionar ao Google Agenda" (funciona em qualquer navegador, sem baixar arquivo). */
export function linkGoogle(ev, site) {
  const fuso = site.fuso || '-03:00';
  let datas;
  if (ev.hora_inicio) {
    const fimDia = ev.data_fim || ev.data_inicio;
    const fimHora = ev.hora_fim || (ev.data_fim ? '23:59' : null);
    const inicio = utc(ev.data_inicio, ev.hora_inicio, fuso);
    const fim = fimHora
      ? utc(fimDia, fimHora, fuso)
      : new Date(new Date(`${ev.data_inicio}T${ev.hora_inicio}:00${fuso}`).getTime() + 7200000)
          .toISOString()
          .replace(/[-:]/g, '')
          .replace(/\.\d{3}/, '');
    datas = `${inicio}/${fim}`;
  } else {
    datas = `${compacta(ev.data_inicio)}/${compacta(somarDias(ev.data_fim || ev.data_inicio, 1))}`;
  }
  const lugar = [ev.local.nome, ev.local.endereco, `${site.cidade} - ${site.estado}`].filter(Boolean).join(', ');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.titulo,
    dates: datas,
    location: lugar,
    details: `${ev.resumo || ''}\n${urlEvento(ev, site)}`.trim(),
    ctz: 'America/Sao_Paulo',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
