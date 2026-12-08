// Pareamento do WhatsApp: número no formato que o código exige e página com
// QR Code (sem rede e sem WhatsApp).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numeroAgente, config } from '../src/config.js';
import { qrSvg } from '../src/qr.js';
import { paginaPareamento } from '../src/servidor.js';
import { estadoWhatsapp } from '../src/whatsapp.js';

test('número do agente: sem o 55 (DDD + número) ganha o código do país', () => {
  assert.equal(numeroAgente('55 99123-4542'), '5555991234542');
  assert.equal(numeroAgente('(55) 9912-3454'), '555599123454');
  assert.equal(numeroAgente('+55 55 99123-4542'), '5555991234542');
  assert.equal(numeroAgente('5555991234542'), '5555991234542');
  assert.equal(numeroAgente(''), '');
});

test('QR Code: SVG com módulos desenhados', () => {
  const svg = qrSvg('2@abc,def,ghi');
  assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /<path d="M\d+ \d+h1v1h-1z/);
});

function capturar() {
  const res = { cabecalho: null, corpo: '' };
  res.writeHead = (codigo, cab) => { res.codigo = codigo; res.cabecalho = cab; };
  res.end = (texto) => { res.corpo = texto; };
  return res;
}

test('página de pareamento: charset primeiro, número pareado, QR e código', () => {
  const antes = { ...estadoWhatsapp };
  const numero = config.whatsappNumero;
  try {
    config.whatsappNumero = '5555991234542';
    Object.assign(estadoWhatsapp, { situacao: 'aguardando_pareamento', qr: '2@abc', codigoPareamento: 'S223QGVJ' });
    const res = capturar();
    paginaPareamento(res);
    assert.equal(res.codigo, 200);
    assert.match(res.corpo, /<head>\n<meta charset="utf-8">/);
    assert.match(res.corpo, /Número sendo pareado: <b>\(55\) 99123-4542<\/b>/);
    assert.match(res.corpo, /<svg /);
    assert.match(res.corpo, /S223QGVJ/);
    assert.match(res.corpo, /location\.reload\(\)/);

    Object.assign(estadoWhatsapp, { situacao: 'conectado', qr: null, codigoPareamento: null });
    const ok = capturar();
    paginaPareamento(ok);
    assert.match(ok.corpo, /WhatsApp conectado/);
    assert.doesNotMatch(ok.corpo, /location\.reload\(\)/);
  } finally {
    config.whatsappNumero = numero;
    Object.assign(estadoWhatsapp, antes);
  }
});
