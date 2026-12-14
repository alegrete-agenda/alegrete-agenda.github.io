// Testes do gerador do site: node --test ferramentas/testes/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import { dataValida, periodoPorExtenso, rotuloDia, hojeNoFuso, somarDias, faixaHorario } from '../lib/datas.mjs';
import { esc, urlSegura, slug, jsonEmScript } from '../lib/html.mjs';
import { normalizar, problemas, estaPorVir, novoId, diasDoEvento, municipioDoEvento, lugarCompleto } from '../lib/eventos.mjs';
import { calendario, linkGoogle } from '../lib/ics.mjs';
import { gerar, cartazesFaltando } from '../gerar.mjs';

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

// ------------------------------------------------------------------ idiomas

test('idiomas: datas e horários em espanhol e inglês', () => {
  const ev = { data_inicio: '2026-12-05', data_fim: '2026-12-07', hora_inicio: '19:30', hora_fim: '23:00' };
  assert.equal(periodoPorExtenso(ev, 2026, 'es'), '5 al 7 de diciembre');
  assert.equal(periodoPorExtenso(ev, 2026, 'en'), 'December 5 to 7');
  assert.equal(periodoPorExtenso({ data_inicio: '2026-12-30', data_fim: '2027-01-02' }, 2026, 'en'), 'December 30, 2026 to January 2, 2027');
  assert.equal(rotuloDia('2026-12-05', '2026-12-05', 'es'), 'Hoy');
  assert.equal(rotuloDia('2026-12-06', '2026-12-05', 'en'), 'Tomorrow');
  assert.equal(rotuloDia('2026-12-12', '2026-12-05', 'en'), 'Saturday, December 12');
  const umDia = { data_inicio: '2026-12-05', hora_inicio: '00:00', hora_fim: '12:30' };
  assert.equal(faixaHorario(umDia, 'en'), '12 am to 12:30 pm');
  assert.equal(faixaHorario(umDia, 'es'), '0 h a 12:30 h');
  assert.equal(faixaHorario({ data_inicio: '2026-12-05' }, 'en'), 'Time to be confirmed');
});

test('idiomas: os três dicionários têm as mesmas chaves e nenhum travessão', async () => {
  const { chaves, t, IDIOMAS } = await import('../lib/i18n.mjs');
  const base = chaves('pt').sort();
  for (const idioma of IDIOMAS) {
    assert.deepEqual(chaves(idioma).sort(), base, idioma);
    for (const chave of base) assert.ok(!JSON.stringify(t(idioma, chave)).includes('—'), `${idioma}.${chave}`);
  }
});

test('idiomas: traduções normalizadas, validadas e aplicadas campo a campo', async () => {
  const { localizar } = await import('../lib/eventos.mjs');
  const ev = evento({ resumo: 'Resumo em português', traducoes: { es: { titulo: ' Show de prueba ', extra: 'x' }, en: {}, fr: { titulo: 'x' } } });
  assert.deepEqual(ev.traducoes, { es: { titulo: 'Show de prueba' } });
  const es = localizar(ev, 'es');
  assert.equal(es.titulo, 'Show de prueba');
  assert.equal(es.titulo_pt, 'Show de teste');
  assert.deepEqual(es.originais, ['resumo']);
  assert.equal(localizar(ev, 'en').traduzido, false);
  assert.ok(problemas(evento({ traducoes: { en: { titulo: 'x'.repeat(121) } } }), CATS).includes('titulo (en) passa de 120 caracteres'));
  assert.equal(evento().traducoes, undefined);
});

test('gerar: três idiomas, com hreflang, seletor e original marcado quando falta tradução', () => {
  const saida = pastaTemporaria();
  const brutos = [
    { ...evento(), traducoes: { es: { titulo: 'Show de prueba' }, en: { titulo: 'Test concert' } } },
    { ...evento({ id: 'sem-traducao-2026-12-06', titulo: 'Só em português', data_inicio: '2026-12-06' }) },
  ];
  const r = gerar({ saida, brutos, hoje: '2026-12-01', silencioso: true });
  assert.deepEqual(r.erros, []);
  const ler = (...p) => fs.readFileSync(path.join(saida, ...p), 'utf8');
  const en = ler('en', 'eventos', 'show-teste-2026-12-05', 'index.html');
  assert.match(en, /<html lang="en">/);
  assert.match(en, /<h1 class="evento__titulo">Test concert<\/h1>/);
  assert.match(en, /hreflang="es" href="https:\/\/agenda\.alegrete\.org\/es\/eventos\/show-teste-2026-12-05\/"/);
  assert.match(en, /hreflang="x-default" href="https:\/\/agenda\.alegrete\.org\/eventos\/show-teste-2026-12-05\/"/);
  assert.match(en, /class="idiomas__item" href="\.\.\/\.\.\/\.\.\/eventos\/show-teste-2026-12-05\/"/);
  assert.match(en, /data-idioma="en" aria-current="true"/);
  assert.match(en, /href="\.\.\/\.\.\/\.\.\/assets\/css\/site\.css/);
  assert.ok(!en.includes('location.replace'), 'só a versão em português redireciona');
  const sem = ler('es', 'eventos', 'sem-traducao-2026-12-06', 'index.html');
  assert.match(sem, /<h1 class="evento__titulo" lang="pt-BR">Só em português<\/h1>/);
  assert.match(sem, /aviso--idioma/);
  const pt = ler('index.html');
  assert.match(pt, /location\.replace/);
  assert.match(pt, /data-busca="[^"]*show de teste/);
  assert.match(ler('es', 'index.html'), /data-busca="show de prueba show de teste/);
  assert.match(ler('en', 'feed.xml'), /<language>en<\/language>/);
  assert.match(ler('en', 'agenda.ics'), /SUMMARY:Test concert/);
  assert.match(ler('sitemap.xml'), /xhtml:link rel="alternate" hreflang="en"/);
  assert.match(ler('404.html'), /href="\/es\/"/);
});

// ------------------------------------------------------------------ minha agenda e divulgação

test('minha agenda: estrela nos cartões por vir, dados para o navegador e botões de divulgação', () => {
  const saida = pastaTemporaria();
  const brutos = [
    evento({ imagem: 'img/eventos/show-teste', resumo: 'Resumo, com vírgula' }),
    evento({ id: 'passado-2026-11-01', titulo: 'Já foi', data_inicio: '2026-11-01' }),
  ];
  const r = gerar({ saida, brutos, hoje: '2026-12-01', silencioso: true });
  assert.deepEqual(r.erros, []);
  const ler = (...p) => fs.readFileSync(path.join(saida, ...p), 'utf8');
  const inicio = ler('index.html');
  assert.match(inicio, /<button type="button" class="salvar" data-salvar="show-teste-2026-12-05" aria-pressed="false" aria-label="Salvar na minha agenda: Show de teste" hidden>/);
  assert.match(inicio, /data-visao="minha"/);
  assert.match(inicio, /data-menu-minha hidden/);
  const dados = JSON.parse(/<script type="application\/json" id="dados-eventos">([^<]*)<\/script>/.exec(inicio)[1]);
  assert.equal(dados.fusoMin, -180);
  assert.equal(dados.inicio, 'https://agenda.alegrete.org/');
  assert.deepEqual(dados.eventos.map((e) => e.id), ['show-teste-2026-12-05']);
  assert.equal(dados.eventos[0].hi, '20:00');
  assert.equal(dados.eventos[0].img, 'img/eventos/show-teste.jpg');
  assert.match(dados.eventos[0].e, /Praça Getúlio Vargas, Alegrete - RS/);
  assert.ok(!ler('anteriores', 'index.html').includes('data-salvar='), 'evento passado não ganha estrela');
  const es = JSON.parse(/id="dados-eventos">([^<]*)</.exec(ler('es', 'index.html'))[1]);
  assert.equal(es.eventos[0].u, 'https://agenda.alegrete.org/es/eventos/show-teste-2026-12-05/');
  assert.match(es.eventos[0].q, /diciembre/);
  const pagina = ler('eventos', 'show-teste-2026-12-05', 'index.html');
  assert.match(pagina, /data-story="show-teste-2026-12-05"/);
  assert.match(pagina, /facebook\.com\/sharer\/sharer\.php\?u=https%3A%2F%2Fagenda\.alegrete\.org%2Feventos%2Fshow-teste-2026-12-05%2F/);
  assert.match(pagina, /t\.me\/share\/url/);
  assert.match(pagina, /mailto:\?subject=Show%20de%20teste/);
  assert.match(pagina, /id="dados-eventos"/);
  assert.ok(!ler('eventos', 'passado-2026-11-01', 'index.html').includes('id="dados-eventos"'));
  // O redirecionamento de idioma preserva ?selecao= dos links compartilhados.
  assert.match(inicio, /window\.location\.search \+ window\.location\.hash/);
  fs.rmSync(saida, { recursive: true, force: true });
});

test('prévia não listada: página com noindex, fora de listas, sitemap, feed e API', () => {
  const saida = pastaTemporaria();
  const token = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const rascunho = { titulo: 'Sarau de prévia', categoria: 'cultura', data_inicio: '2026-12-20', hora_inicio: '19:00', local: { nome: 'Casa de Cultura' } };
  const previas = [{ token, numero: 7, revisao: 'r1', evento: rascunho }, { token: '../fuga', numero: 8, evento: rascunho }];
  const r = gerar({ saida, hoje: '2026-12-01', brutos: [evento()], previas, silencioso: true });
  assert.deepEqual(r.erros, []);
  assert.equal(r.falhasPrevias.length, 1, 'token inválido é recusado, sem gravar fora da pasta');
  const html = fs.readFileSync(path.join(saida, 'previa', token, 'index.html'), 'utf8');
  assert.match(html, /<meta name="robots" content="noindex, nofollow, noarchive">/);
  assert.match(html, /<meta name="agenda-previa" content="r1">/);
  assert.match(html, /Prévia do pedido nº 7/);
  assert.match(html, /aprovar 7/);
  assert.ok(!html.includes('application/ld+json'), 'sem dados estruturados de evento');
  for (const arquivo of ['index.html', 'sitemap.xml', 'feed.xml', 'agenda.ics', path.join('api', 'eventos.json'), path.join('es', 'index.html')]) {
    const conteudo = fs.readFileSync(path.join(saida, arquivo), 'utf8');
    assert.ok(!conteudo.includes('Sarau de prévia') && !conteudo.includes(token), `${arquivo} não lista a prévia`);
  }
  assert.ok(!fs.existsSync(path.join(saida, 'fuga')));
  // Decidido o pedido, a prévia sai da lista e a página some na geração seguinte.
  gerar({ saida, hoje: '2026-12-01', brutos: [evento()], previas: [], silencioso: true });
  assert.ok(!fs.existsSync(path.join(saida, 'previa', token)));
});

test('cartaz: evento com imagem que não está no disco é recusado', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-cartaz-'));
  fs.mkdirSync(path.join(raiz, 'img', 'eventos'), { recursive: true });
  const completo = evento({ id: 'com-cartaz-2026-12-05', imagem: 'img/eventos/com-cartaz-2026-12-05' });
  for (const v of ['.jpg', '.webp', '-640.webp']) fs.writeFileSync(path.join(raiz, `${completo.imagem}${v}`), 'x');
  const quebrado = evento({ id: 'sem-arquivo-2026-12-05', imagem: 'img/eventos/sem-arquivo-2026-12-05' });
  const semImagem = evento({ id: 'sem-imagem-2026-12-05' });
  const erros = cartazesFaltando([completo, quebrado, semImagem], raiz);
  assert.deepEqual(erros.map((e) => e.id), ['sem-arquivo-2026-12-05']);
  assert.match(erros[0].problemas[0], /sem-arquivo-2026-12-05\.jpg/);
  // O site de verdade não pode ter cartaz faltando.
  assert.deepEqual(gerar({ verificar: true, saida: fs.mkdtempSync(path.join(os.tmpdir(), 'agenda-v-')) }).erros, []);
});

test('local: município vizinho no endereço não ganha a cidade do site', () => {
  const vizinho = evento({ local: { nome: 'Praia e Camping Rainha do Sol', endereco: 'Manoel Viana/RS' } });
  assert.deepEqual(municipioDoEvento(vizinho, SITE), { cidade: 'Manoel Viana', estado: 'RS', noEndereco: true });
  assert.equal(lugarCompleto(vizinho, SITE, [vizinho.local.nome, vizinho.local.endereco]), 'Praia e Camping Rainha do Sol, Manoel Viana/RS');
  assert.match(linkGoogle(vizinho, SITE), /Manoel\+Viana%2FRS&/);
  assert.doesNotMatch(calendario([vizinho], SITE), /Alegrete - RS/);
  const comParenteses = evento({ local: { nome: 'Estância', endereco: 'Localidade do Caverá, Alegrete/RS (ponto de encontro no Balneário)' } });
  assert.equal(municipioDoEvento(comParenteses, SITE).cidade, 'Alegrete');
  const daCidade = evento({ local: { nome: 'Centro Cultural', endereco: 'Rua dos Andradas, 100' } });
  assert.equal(municipioDoEvento(daCidade, SITE).noEndereco, false);
  assert.equal(lugarCompleto(daCidade, SITE, [daCidade.local.nome, daCidade.local.endereco]), `Centro Cultural, Rua dos Andradas, 100, ${SITE.cidade} - ${SITE.estado}`);
});
