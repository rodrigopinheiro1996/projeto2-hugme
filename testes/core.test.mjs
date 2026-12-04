// Núcleo puro: marcadores por letra, fila, histórico por canal. Só dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregarCore, criarXlsx } from './apoio.mjs';

const C = carregarCore();

// Planilha fictícia: A = Nome, B = Protocolo, C = Id Origem ... AA = Observação (27ª coluna)
function planilha(dados) {
  const cab = ['Nome', 'Protocolo', 'Id Origem'];
  while (cab.length < 26) cab.push(`Col ${cab.length + 1}`);
  cab.push('Observação');
  return [cab, ...dados.map(d => { const l = Array(27).fill(''); Object.assign(l, d); return l; })];
}
const linha = (a, b, c, aa) => ({ 0: a, 1: b, 2: c, 26: aa });

test('exemplo do pedido: {A} e {C} viram os valores da linha', () => {
  const r = C.resolveMessage('Olá, {A}! O pedido {C} foi concluído.', ['Marina', 'Protocolo 47', '12345']);
  assert.equal(r.message, 'Olá, Marina! O pedido 12345 foi concluído.');
  assert.deepEqual(r.missing, []);
});

test('{AA} é a 27ª coluna e não vira {A} seguido de "A"', () => {
  const row = Array(27).fill('x'); row[0] = 'Primeira'; row[26] = 'Vigésima sétima';
  assert.equal(C.resolveMessage('{A}|{AA}', row).message, 'Primeira|Vigésima sétima');
});

test('um valor que contém {B} não é trocado de novo', () => {
  assert.equal(C.resolveMessage('{A} - {B}', ['texto {B}', 'segundo']).message, 'texto {B} - segundo');
});

test('quebras de linha, parágrafos e acentos são preservados', () => {
  const r = C.resolveMessage('Olá, {A}!\r\n\r\nAção concluída.\nAté já', ['João']);
  assert.equal(r.message, 'Olá, João!\n\nAção concluída.\nAté já');
  assert.equal(C.messageToHtml(r.message), '<p>Olá, João!</p><p><br></p><p>Ação concluída.</p><p>Até já</p>');
});

test('célula vazia ou só com espaços é falta de valor; "0" é valor', () => {
  assert.deepEqual(C.resolveMessage('{A} {B} {C}', ['', '   ']).missing, ['A', 'B', 'C']);
  const r = C.resolveMessage('Saldo: {A}', ['0']);
  assert.equal(r.message, 'Saldo: 0');
  assert.deepEqual(r.missing, []);
});

test('findPlaceholders separa letras válidas de marcadores não reconhecidos', () => {
  const p = C.findPlaceholders('{A} {AA} {A} {a} {1} {Especialista} { } [Nome do Cliente] {xx xxxx-xxxx}');
  assert.deepEqual(p.letters, ['A', 'AA']);
  assert.deepEqual(p.invalid, ['{a}', '{1}', '{Especialista}', '{ }', '[Nome do Cliente]', '{xx xxxx-xxxx}']);
});

test('checkTemplate: texto vazio, marcador estranho e coluna inexistente impedem o lote', () => {
  assert.match(C.checkTemplate('   ', 27).join(), /vazia/i);
  assert.match(C.checkTemplate('Oi {1}', 27).join(), /\{1\}/);
  assert.match(C.checkTemplate('Oi {AB}', 27).join(), /AB.*não existe/);
  assert.deepEqual(C.checkTemplate('Oi {AA}', 27), []);
});

test('sheetWidth considera cabeçalho e dados', () => {
  assert.equal(C.sheetWidth([['a', 'b'], ['1', '2', '3', '4']], 0), 4);
});

test('duas linhas geram mensagens diferentes, sem misturar clientes', () => {
  const rows = planilha([linha('Marina', 'Protocolo 47', '1000001', 'obs 1'), linha('Paulo', 'Protocolo 48', '1000002', 'obs 2')]);
  const cols = C.resolveColumns(rows[0]);
  const q = C.buildQueue(rows, cols, 0, 'Olá, {A}! Pedido {C} ({AA}).');
  assert.equal(q.length, 2);
  assert.equal(q[0].idOrigem, '1000001');
  assert.equal(q[0].message, 'Olá, Marina! Pedido 1000001 (obs 1).');
  assert.equal(q[1].idOrigem, '1000002');
  assert.equal(q[1].message, 'Olá, Paulo! Pedido 1000002 (obs 2).');
  assert.equal(q[0].status, 'pendente');
});

test('linha com marcador sem valor fica ignorada com o motivo; as outras seguem', () => {
  const rows = planilha([linha('Marina', '', '1000001', ''), linha('Paulo', 'P', '1000002', 'x')]);
  const q = C.buildQueue(rows, C.resolveColumns(rows[0]), 0, 'Olá {A}, {B} {AA}');
  assert.equal(q[0].status, 'ignorado');
  assert.match(q[0].note, /\{B\} vazia/);
  assert.match(q[0].note, /\{AA\} vazia/);
  assert.equal(q[1].status, 'pendente');
});

test('sem ID Origem ou com ID repetido a linha é ignorada (não há atendimento)', () => {
  const rows = planilha([linha('Ana', '', '', ''), linha('Bia', '', '1000001', ''), linha('Caio', '', '1000001', '')]);
  const q = C.buildQueue(rows, C.resolveColumns(rows[0]), 0, 'Oi {A}');
  assert.match(q[0].note, /ID Origem vazio/);
  assert.equal(q[1].status, 'pendente');
  assert.match(q[2].note, /repetido/);
});

test('nome, telefone e especialista não são mais obrigatórios', () => {
  const rows = planilha([linha('', '', '1000001', '')]);
  const q = C.buildQueue(rows, C.resolveColumns(rows[0]), 0, 'Mensagem sem marcadores.');
  assert.equal(q[0].status, 'pendente');
  assert.equal(q[0].message, 'Mensagem sem marcadores.');
});

test('histórico por canal: privado usa a chave antiga (só o ID), público tem prefixo', () => {
  assert.equal(C.historyKey('privada', '1000001'), '1000001');
  assert.equal(C.historyKey('publica', '1000001'), 'publica:1000001');
});

test('log registra o canal', () => {
  const e = C.buildLogEntry({ idOrigem: '1', rowNumber: 2, nomeCliente: 'Ana' }, { modo: 'teste', resultado: 'teste-ok', canal: 'publica' });
  assert.equal(e.canal, 'publica');
  assert.match(C.logToCsv([e]).split('\r\n')[0], /canal/);
});

test('o leitor de .xlsx mantém "0", acentos e quebras na célula', async () => {
  const rows = await C.parseXlsx(criarXlsx([['Nome', 'Saldo', 'Id Origem'], ['José', '0', '1000001'], ['Lúcia\nSilva', '', '1000002']]));
  assert.deepEqual(rows[1], ['José', '0', '1000001']);
  assert.equal(rows[2][0], 'Lúcia\nSilva');
  assert.equal(rows[2][1] ?? '', '');
});
