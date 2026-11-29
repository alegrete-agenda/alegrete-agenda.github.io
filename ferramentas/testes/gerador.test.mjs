// Testes do gerador do site: node --test ferramentas/testes/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import { dataValida, periodoPorExtenso, rotuloDia, hojeNoFuso, somarDias, faixaHorario } from '../lib/datas.mjs';
import { esc, urlSegura, slug, jsonEmScript } from '../lib/html.mjs';
import { normalizar, problemas, estaPorVir, novoId, diasDoEvento } from '../lib/eventos.mjs';
import { calendario, linkGoogle } from '../lib/ics.mjs';
import { gerar } from '../gerar.mjs';

const SITE = JSON.parse(fs.readFileSync(new URL('../../dados/site.json', import.meta.url), 'utf8'));
const CATS = SITE.categorias.map((c) => c.id);

function evento(extra = {}) {
  return normalizar({
    id: 'show-teste-2026-12-05',
    titulo: 'Show de teste',
    categoria: 'musica',
    data_inicio: '2026-12-05',
    hora_inicio: '20:00',
    local: { nome: 'Praça Getúlio Vargas' },
    ...extra,
  });
}

function pastaTemporaria() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-teste-'));
}

test('datas: valida calendário real e escreve períodos em português', () => {
  assert.equal(dataValida('2026-02-29'), false);
  assert.equal(dataValida('2028-02-29'), true);
  assert.equal(periodoPorExtenso({ data_inicio: '2026-12-05', data_fim: '2026-12-07' }, 2026), '5 a 7 de dezembro');
  assert.equal(periodoPorExtenso({ data_inicio: '2026-11-30', data_fim: '2026-12-02' }, 2026), '30 de novembro a 2 de dezembro');
  assert.equal(rotuloDia('2026-12-05', '2026-12-05'), 'Hoje');
  assert.equal(rotuloDia('2026-12-06', '2026-12-05'), 'Amanhã');
  assert.match(rotuloDia('2026-12-08', '2026-12-05'), /^Terça-feira, 8 de dezembro$/);
  assert.equal(faixaHorario({ hora_inicio: '19:00', hora_fim: '23:30' }), '19h às 23h30');
});

test('datas: "hoje" usa o fuso de Brasília, não o da máquina', () => {
  // 02:00 UTC de 6/12 ainda é 23:00 de 5/12 em Alegrete.
  assert.equal(hojeNoFuso('-03:00', new Date('2026-12-06T02:00:00Z')), '2026-12-05');
  assert.equal(somarDias('2026-12-31', 1), '2027-01-01');
});

test('html: escapa texto e recusa URLs perigosas', () => {
  assert.equal(esc('<b>"x" & \'y\'</b>'), '&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
  assert.equal(urlSegura('javascript:alert(1)'), '');
  assert.equal(urlSegura('data:text/html,oi'), '');
  assert.equal(urlSegura('https://exemplo.com/a'), 'https://exemplo.com/a');
  assert.equal(slug('Festa Junina São João!'), 'festa-junina-sao-joao');
  assert.ok(!jsonEmScript({ a: '</script><script>' }).includes('</script>'));
});

test('eventos: aponta o que falta e decide o que ainda está por vir', () => {
  assert.deepEqual(problemas(evento(), CATS), []);
  const ruim = evento({ titulo: '', data_inicio: '2026-13-01', local: {}, link: 'ftp://x' });
  const p = problemas(ruim, CATS).join(' | ');
  assert.match(p, /nome do evento/);
  assert.match(p, /data/);
  assert.match(p, /local/);
  assert.match(p, /link/);
  assert.equal(estaPorVir(evento({ data_fim: '2026-12-07' }), '2026-12-07'), true);
  assert.equal(estaPorVir(evento(), '2026-12-06'), false);
  assert.equal(novoId(evento(), new Set(['show-de-teste-2026-12-05'])), 'show-de-teste-2026-12-05-2');
  assert.deepEqual(diasDoEvento(evento({ data_fim: '2026-12-07' })), ['2026-12-05', '2026-12-06', '2026-12-07']);
});

test('ics: linhas dobradas em 75 octetos, dia inteiro com fim exclusivo e escape', () => {
  const longo = evento({ titulo: `Evento ${'com nome muito comprido e acentuação '.repeat(5)}`, hora_inicio: null, data_fim: '2026-12-06' });
  const ics = calendario([longo], SITE, 'Agenda');
  for (const linha of ics.split('\r\n')) assert.ok(Buffer.byteLength(linha) <= 75, `linha longa: ${linha}`);
  assert.match(ics, /DTSTART;VALUE=DATE:20261205/);
  assert.match(ics, /DTEND;VALUE=DATE:20261207/);
  const comVirgula = calendario([evento({ titulo: 'A, B; C' })], SITE, 'Agenda');
  assert.match(comVirgula, /SUMMARY:A\\, B\\; C/);
  // 20h em Alegrete = 23h UTC.
  assert.match(comVirgula, /DTSTART:20261205T230000Z/);
  assert.match(linkGoogle(evento(), SITE), /dates=20261205T230000Z%2F20261206T010000Z/);
});

test('gerar: páginas completas, conteúdo escapado e páginas órfãs removidas', () => {
  const saida = pastaTemporaria();
  const maligno = evento({
    id: 'maligno-2026-12-05',
    titulo: '<script>alert("x")</script> Festa',
    descricao: 'Linha 1\n\n<img src=x onerror=alert(1)>',
    link: 'javascript:alert(1)',
  });
  const brutos = [evento(), maligno, evento({ id: 'passado-2026-11-01', titulo: 'Já foi', data_inicio: '2026-11-01' })];
  // O link perigoso já é recusado na validação: o gerador para e avisa.
  const recusado = gerar({ saida, hoje: '2026-12-01', brutos });
  assert.equal(recusado.erros.length, 1);
  assert.match(recusado.erros[0].problemas.join(), /link/);

  delete maligno.link;
  const r = gerar({ saida, hoje: '2026-12-01', brutos });
  assert.deepEqual(r.erros, []);
  assert.equal(r.futuros, 2);
  assert.equal(r.passados, 1);
  const inicio = fs.readFileSync(path.join(saida, 'index.html'), 'utf8');
  assert.ok(inicio.startsWith('<!DOCTYPE html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">'));
  assert.ok(!inicio.includes('<script>alert'));
  assert.ok(inicio.includes('&lt;script&gt;alert'));
  const pagina = fs.readFileSync(path.join(saida, 'eventos', 'maligno-2026-12-05', 'index.html'), 'utf8');
  assert.ok(!pagina.includes('<img src=x'));
  assert.ok(fs.existsSync(path.join(saida, 'eventos', 'passado-2026-11-01', 'evento.ics')));
  assert.match(fs.readFileSync(path.join(saida, 'anteriores', 'index.html'), 'utf8'), /Já foi/);
  assert.ok(!inicio.includes('—'), 'travessão no HTML gerado');

  gerar({ saida, hoje: '2026-12-01', brutos: [evento()] });
  assert.ok(!fs.existsSync(path.join(saida, 'eventos', 'maligno-2026-12-05')));
  fs.rmSync(saida, { recursive: true, force: true });
});

test('gerar: dados reais do repositório são válidos', () => {
  const r = gerar({ verificar: true, saida: pastaTemporaria() });
  assert.deepEqual(r.erros, []);
});

test('gerar: lista vazia mostra convite para divulgar', () => {
  const saida = pastaTemporaria();
  gerar({ saida, hoje: '2026-12-01', brutos: [] });
  const inicio = fs.readFileSync(path.join(saida, 'index.html'), 'utf8');
  assert.match(inicio, /Ainda não há eventos agendados/);
  fs.rmSync(saida, { recursive: true, force: true });
});
