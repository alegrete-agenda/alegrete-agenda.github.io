// Testes de unidade do agente (sem rede, sem WhatsApp, sem Claude).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analisarComando } from '../src/operador.js';
import { mesmoNumero, formatar } from '../src/numeros.js';
import { semTravessao, cartaoPedido, quando } from '../src/textos.js';
import { Agrupador } from '../src/agrupador.js';
import { Armazem } from '../src/armazem.js';
import { argumentos, lerSaida, ErroClaude } from '../src/claude.js';
import { acharPessoa, escolherNumero } from '../src/cli.js';

test('comandos: formatos aceitos, com acentos, negrito e motivos preservados', () => {
  assert.deepEqual(analisarComando('aprovar 12'), { acao: 'aprovar', numero: 12 });
  assert.deepEqual(analisarComando('*Aprovar* #7'), { acao: 'aprovar', numero: 7 });
  assert.deepEqual(analisarComando('ok 3'), { acao: 'aprovar', numero: 3 });
  const r = analisarComando('rejeitar 5 Não é aberto ao público');
  assert.equal(r.acao, 'rejeitar');
  assert.equal(r.motivo, 'Não é aberto ao público');
  assert.deepEqual(analisarComando('editar 4 horário de início 20h30'), { acao: 'editar', numero: 4, instrucao: 'horário de início 20h30' });
  assert.equal(analisarComando('cancelar evento 9 chuva forte').acao, 'cancelar_evento');
  assert.equal(analisarComando('remover evento 9').acao, 'remover_evento');
  assert.equal(analisarComando('site trocar o texto da página Divulgue').acao, 'modificar_site');
  assert.equal(analisarComando('confirmar site 2').acao, 'confirmar_modificacao');
  assert.equal(analisarComando('Pendentes').acao, 'pendentes');
  assert.equal(analisarComando('pode publicar o 12'), null);
  assert.equal(analisarComando('aprovar'), null);
});

test('comandos: alterar evento com cortesia, sinônimos e sem instrução', () => {
  assert.deepEqual(analisarComando('Quero alterar evento 14'), { acao: 'alterar_evento', numero: 14, instrucao: null });
  assert.deepEqual(analisarComando('quero alterar o evento 14.'), { acao: 'alterar_evento', numero: 14, instrucao: null });
  assert.deepEqual(analisarComando('Gostaria de mudar o evento nº 14'), { acao: 'alterar_evento', numero: 14, instrucao: null });
  assert.deepEqual(analisarComando('Por favor, corrigir evento #14: horário às 21h'), { acao: 'alterar_evento', numero: 14, instrucao: 'horário às 21h' });
  assert.deepEqual(analisarComando('editar evento 14 local: Praça Getúlio Vargas'), { acao: 'alterar_evento', numero: 14, instrucao: 'local: Praça Getúlio Vargas' });
  assert.deepEqual(analisarComando('alterar evento 7 novo local: Praça Nova'), { acao: 'alterar_evento', numero: 7, instrucao: 'novo local: Praça Nova' });
  assert.equal(analisarComando('quero aprovar 12').acao, 'aprovar');
  assert.equal(analisarComando('quero alterar o horário do rodeio'), null);
});

test('números: aceita o número com e sem o nono dígito', () => {
  assert.ok(mesmoNumero('5555999991234', '555599991234'));
  assert.ok(mesmoNumero('(55) 99999-1234', '5555999991234'));
  assert.ok(!mesmoNumero('5555999991234', '5555999991235'));
  assert.equal(formatar('5555999991234'), '(55) 99999-1234');
});

test('textos: nunca saem com travessão; cartão traz os comandos do pedido', () => {
  assert.equal(semTravessao('Show — às 20h'), 'Show, às 20h');
  assert.deepEqual(semTravessao({ a: ['x — y'] }), { a: ['x, y'] });
  const pedido = {
    numero: 4,
    tipo: 'novo',
    origem: { autor: '5555999991234', autorNome: 'Ana', grupoNome: 'Divulga Alegrete' },
    evento: { titulo: 'Sarau', data_inicio: '2026-12-05', hora_inicio: '19:00', local: { nome: 'Biblioteca' }, categoria: 'cultura', gratuito: true, contato: {} },
    analise: { resumo_para_operadores: 'Tudo certo.', alertas: [] },
  };
  const texto = cartaoPedido(pedido, 'Cultura e arte');
  assert.match(texto, /Pedido #4/);
  assert.match(texto, /aprovar 4/);
  assert.match(texto, /sáb 05\/12\/2026, 19h/);
  assert.ok(!texto.includes('—'));
  assert.equal(quando({ data_inicio: '2026-12-05', data_fim: '2026-12-06', hora_inicio: null }), 'sáb 05/12/2026 a dom 06/12/2026, horário não informado');
});

test('agrupador: junta mensagens da mesma pessoa e separa pessoas diferentes', async () => {
  const pacotes = [];
  const g = new Agrupador((m) => pacotes.push(m.map((x) => x.id)), 60);
  g.adicionar({ id: 'a1', chat: 'g', autor: '1' });
  g.adicionar({ id: 'b1', chat: 'g', autor: '2' });
  await new Promise((r) => setTimeout(r, 30));
  g.adicionar({ id: 'a2', chat: 'g', autor: '1' });
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(pacotes.sort(), [['a1', 'a2'], ['b1']].sort());
  assert.equal(g.abertos(), 0);
});

test('armazém: grava de forma atômica, recupera do .bak e não duplica mensagens', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'armazem-'));
  const arquivo = path.join(dir, 'estado.json');
  const a = new Armazem(arquivo);
  const p = a.novoPedido({ estado: 'aguardando_autor', origem: { chat: 'g', autor: '1' }, evento: {} });
  assert.equal(p.numero, 1);
  assert.equal(a.registrarEntrada({ id: 'm1', chat: 'g' }), true);
  assert.equal(a.registrarEntrada({ id: 'm1', chat: 'g' }), false);
  a.salvar();
  fs.writeFileSync(arquivo, '{corrompido');
  const b = new Armazem(arquivo);
  assert.equal(b.pedidoAbertoDe('g', '1').numero, 1);
  assert.equal(b.dados.proximoPedido, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('claude: linha de comando isolada e leitura da saída estruturada', () => {
  const args = argumentos({ sistema: 'x', esquema: { type: 'object' }, ferramentas: ['Read'], modelo: 'claude-opus-5-5', esforco: 'medium' });
  for (const esperado of ['-p', '--no-session-persistence', '--strict-mcp-config', '--json-schema', '--tools']) assert.ok(args.includes(esperado), esperado);
  assert.equal(args[args.indexOf('--tools') + 1], 'Read');
  assert.throws(() => argumentos({ sistema: 'x', modelo: 'rm -rf /' }), ErroClaude);
  assert.deepEqual(lerSaida(JSON.stringify({ structured_output: { ok: true }, total_cost_usd: 0.01 }), true).dados, { ok: true });
  assert.throws(() => lerSaida(JSON.stringify({ result: 'texto' }), true), /fora do formato/);
  assert.throws(() => lerSaida(JSON.stringify({ is_error: true, result: 'limite' }), true), /erro/);
});

test('setup: acha pessoa por número da lista, nome ou telefone e recusa nome ambíguo', () => {
  const s = { operadores: [{ nome: 'Ana Souza', whatsapp: '5555999991111' }, { nome: 'Ana Lima', whatsapp: '5555999992222' }, { nome: 'Carlos', whatsapp: '5555999993333' }] };
  assert.equal(acharPessoa(s, '3').nome, 'Carlos');
  assert.equal(acharPessoa(s, '99999-2222').nome, 'Ana Lima');
  assert.equal(acharPessoa(s, 'carl').nome, 'Carlos');
  assert.throws(() => acharPessoa(s, 'ana'), /2 pessoas/);
});

test('segurança: endereços não públicos, credenciais e pergunta por modelo fixo', async () => {
  const { enderecoProibido, contemSegredo, baixarPublico } = await import('../src/seguranca.js');
  const { perguntaPadrao } = await import('../src/textos.js');
  const { NEGADOS } = await import('../src/claude.js');
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.17.0.1', '192.168.0.10', '169.254.169.254', '100.64.1.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.ok(enderecoProibido(ip), ip);
  }
  for (const ip of ['8.8.8.8', '200.160.2.3', '2001:4860:4860::8888']) assert.ok(!enderecoProibido(ip), ip);
  await assert.rejects(baixarPublico('http://127.0.0.1/'), /não público/);
  await assert.rejects(baixarPublico('http://localhost:8080/status'), /sem porta/);
  await assert.rejects(baixarPublico('file:///etc/passwd'), /só links/);
  assert.ok(contemSegredo({ a: 'xx sk-ant-oat01-abcdefghijklmnopqrstuv' }));
  assert.ok(contemSegredo('ghp_abcdefghijklmnopqrstuvwxyz0123456789'));
  assert.ok(contemSegredo('meu-token-conhecido-123', ['meu-token-conhecido-123']));
  assert.ok(!contemSegredo('Festival de Inverno, 19h, gratuito'));
  assert.equal(perguntaPadrao(['data', 'local']), 'Olá! Para divulgar o evento na Agenda Alegrete, falta informar a data e o local. Pode mandar aqui mesmo?');
  for (const regra of ['WebFetch', 'Bash', 'Read(//run/**)', 'Read(//data/**)', 'Read(//tmp/**)', 'Read(//proc/**)']) assert.ok(NEGADOS.includes(regra), regra);
});

test('traduções: limpeza pelo contrato, invalidação de campo mudado e pedido ao Claude', async () => {
  const { limparTraducoes, invalidarTraducoes, comTraducoes, esquemaTraducoes } = await import('../src/traducoes.js');
  const { montarAnalise } = await import('../src/interprete.js');
  const { linhaTraducoes } = await import('../src/textos.js');
  const ev = { titulo: 'Rodeio Crioulo', resumo: 'Provas campeiras.', descricao: null, observacao: 'Chuva adia.' };
  const bruto = {
    es: { titulo: ' Rodeo Criollo — tradicional ', resumo: 'Pruebas camperas.', descricao: 'inventado', preco: null, observacao: 'x'.repeat(301), imagem_alt: null, link_rotulo: null, extra: 'fora do contrato' },
    en: { titulo: 'Gaucho Rodeo (Rodeio Crioulo)', resumo: null, descricao: null, preco: 3, observacao: null, imagem_alt: null, link_rotulo: null },
    fr: { titulo: 'Rodéo' },
  };
  assert.deepEqual(limparTraducoes(bruto, ev), {
    es: { titulo: 'Rodeo Criollo, tradicional', resumo: 'Pruebas camperas.' },
    en: { titulo: 'Gaucho Rodeo (Rodeio Crioulo)' },
  });
  assert.equal(limparTraducoes(null, ev), null);
  assert.equal(limparTraducoes({ es: { titulo: '  ' } }, ev), null);
  assert.ok(!('traducoes' in comTraducoes({ ...ev, traducoes: null })));

  const publicado = { ...ev, traducoes: { es: { titulo: 'Rodeo Criollo', observacao: 'La lluvia lo posterga.' }, en: { observacao: 'Postponed due to rain.' } } };
  const mudado = invalidarTraducoes(publicado, { ...publicado, observacao: 'Novo motivo' });
  assert.deepEqual(mudado.traducoes, { es: { titulo: 'Rodeo Criollo' } }, 'só a observação mudou: o resto da tradução fica');
  assert.equal(invalidarTraducoes(publicado, { ...publicado, situacao: 'adiado' }).traducoes, publicado.traducoes);

  const esquema = esquemaTraducoes();
  assert.deepEqual(esquema.required, ['es', 'en']);
  assert.equal(esquema.properties.es.additionalProperties, false);
  const { sistema, esquema: esqAnalise } = montarAnalise({ mensagens: [], anexos: { itens: [] }, categorias: ['cultura'], eventosProximos: [{ id: 'a', traducoes: { es: { titulo: 'X' } } }] });
  assert.ok(esqAnalise.properties.evento.anyOf[0].required.includes('traducoes'));
  assert.match(sistema, /rio-platense/);
  const { regrasDeTraducao } = await import('../src/traducoes.js');
  assert.ok(!regrasDeTraducao().includes('—'), 'as regras de tradução não trazem travessão');
  assert.ok(!montarAnalise({ mensagens: [], anexos: { itens: [] }, categorias: ['cultura'], eventosProximos: [{ id: 'a', traducoes: { es: { titulo: 'X' } } }] }).entrada.includes('traducoes'), 'o contexto não leva as traduções dos eventos publicados');

  assert.match(linhaTraducoes({ traducoes: { es: { titulo: 'a' }, en: { titulo: 'b' } } }), /espanhol e inglês preparadas/);
  assert.match(linhaTraducoes({ traducoes: { en: { titulo: 'b' } } }), /só em inglês/);
  assert.match(linhaTraducoes({}), /Sem tradução/);
});

test('ilustração: só aceita cena e alt completos, sem credencial, e nunca para evento com imagem', async () => {
  const { validarIlustracao, pedirIlustracao } = await import('../src/ilustracao.js');
  const boa = { prompt: 'A rodeo  arena at sunset', alt_pt: 'Ilustração gerada por IA: rodeio — ao pôr do sol', alt_es: 'Ilustración generada por IA: rodeo', alt_en: 'AI-generated illustration: rodeo' };
  const v = validarIlustracao(boa);
  assert.equal(v.prompt, 'A rodeo arena at sunset');
  assert.ok(!v.alt.pt.includes('—'), 'sem travessão no texto que vai ao site');
  assert.equal(validarIlustracao(null), null);
  assert.equal(validarIlustracao({ ...boa, alt_en: '' }), null);
  assert.equal(validarIlustracao({ ...boa, prompt: 'x'.repeat(901) }), null);
  assert.equal(validarIlustracao({ ...boa, prompt: 'token sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA' }), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ilustra-'));
  try {
    assert.equal(pedirIlustracao({ id: 'com-cartaz-2099-01-01', imagem: 'img/eventos/x' }, boa, dir), null);
    assert.equal(pedirIlustracao({ id: '../fora' }, boa, dir), null, 'id fora do formato não vira caminho');
    const arq = pedirIlustracao({ id: 'rodeio-2099-01-01', titulo: 'Rodeio' }, boa, dir);
    assert.equal(path.basename(arq), 'rodeio-2099-01-01.json');
    assert.deepEqual(fs.readdirSync(dir), ['rodeio-2099-01-01.json']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('configurar grupos: escolhe um único grupo pelo número', () => {
  assert.deepEqual(escolherNumero('2', 3), { indice: 1 });
  assert.deepEqual(escolherNumero(' 3 ', 3), { indice: 2 });
  assert.ok(escolherNumero('0', 3).erro);
  assert.ok(escolherNumero('4', 3).erro);
  assert.ok(escolherNumero('1 2', 3).erro);
  assert.ok(escolherNumero('x', 3).erro);
});
