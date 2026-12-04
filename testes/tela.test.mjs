// Painel de ponta a ponta numa PÁGINA FALSA do HugMe (testes/pagina-falsa/hugme.html).
// Passar aqui NÃO prova que funciona no HugMe real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { raiz, lerCodigo, criarXlsx } from './apoio.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const pagina = readFileSync(join(raiz, 'testes/pagina-falsa/hugme.html'));
let server, url, browser;

before(async () => {
  server = createServer((_, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pagina); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}/app.html`;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); });

// A = Nome, B = Pedido, C = Id Origem, AA = Observação (27ª coluna). Tudo fictício.
function planilha(linhas) {
  const cab = ['Nome', 'Pedido', 'Id Origem'];
  while (cab.length < 26) cab.push(`Col ${cab.length + 1}`);
  cab.push('Observação');
  return criarXlsx([cab, ...linhas.map(([a, b, c, aa]) => { const l = Array(27).fill(null); l[0] = a; l[1] = b; l[2] = c; l[26] = aa; return l; })]);
}

async function abrir({ historico } = {}) {
  const page = await browser.newPage();
  page.on('dialog', d => d.accept());
  await page.goto(url);
  if (historico) await page.evaluate(h => localStorage.setItem('__rodbot_hugme_history__', JSON.stringify(h)), historico);
  await page.addScriptTag({ content: lerCodigo() });
  await page.waitForFunction(() => window.__rodbotHugme);
  return page;
}

async function carregar(page, linhas) {
  await page.setInputFiles('#file', { name: 'ficticia.xlsx', mimeType: 'application/octet-stream', buffer: planilha(linhas) });
  await page.waitForFunction(() => window.__rodbotHugme.getQueue().length > 0);
}

async function escrever(page, canal, texto) {
  await page.locator('.tab[data-tab="3"]').click();
  await page.locator(canal === 'publica' ? '#draftPublica' : '#draftPrivada').fill(texto);
}

async function enviarDeVerdade(page) {
  await page.locator('.tab[data-tab="5"]').click();
  await page.locator('#send').dispatchEvent('pointerdown');
  await page.waitForTimeout(2300);
  await page.waitForFunction(() => /concluído|INCERTA|Erro/.test(document.querySelector('#rodbot-hugme').shadowRoot.getElementById('diag').textContent), null, { timeout: 60000 });
}

const diag = page => page.locator('#diag').textContent();

test('envio privado: duas linhas geram mensagens diferentes, com {A}, {AA} e quebras de linha', { timeout: 90000 }, async () => {
  const page = await abrir();
  await carregar(page, [['Marina', '12345', '1000001', 'entrega rápida'], ['Paulo', '67890', '1000002', 'troca']]);
  await escrever(page, 'privada', 'Olá, {A}!\n\nO pedido {B} foi concluído.\nObs.: {AA}');
  await enviarDeVerdade(page);
  const enviados = await page.evaluate(() => window.__enviados);
  assert.equal(enviados.length, 2, await diag(page));
  assert.equal(enviados[0].id, '1000001');
  assert.equal(enviados[0].html, '<p>Olá, Marina!</p><p><br></p><p>O pedido 12345 foi concluído.</p><p>Obs.: entrega rápida</p>');
  assert.equal(enviados[1].id, '1000002');
  assert.match(enviados[1].texto, /Olá, Paulo!/);
  assert.match(enviados[1].texto, /pedido 67890/);
  assert.doesNotMatch(enviados[1].texto, /Marina|12345/);
  await page.close();
});

test('testar não clica em "Responder privado" e deixa a mensagem no editor', { timeout: 60000 }, async () => {
  const page = await abrir();
  await carregar(page, [['Marina', '12345', '1000001', 'x']]);
  await escrever(page, 'privada', 'Oi {A}, pedido {B}.');
  await page.locator('.tab[data-tab="5"]').click();
  await page.locator('#testOne').click();
  await page.waitForFunction(() => /Teste concluído/.test(document.querySelector('#rodbot-hugme').shadowRoot.getElementById('diag').textContent), null, { timeout: 30000 });
  assert.deepEqual(await page.evaluate(() => window.__enviados), []);
  assert.equal(await page.locator('div.note-editable').innerText(), 'Oi Marina, pedido 12345.');
  await page.close();
});

test('linha com marcador sem valor é ignorada e as outras seguem; sem "Resposta privada" vira pulado', { timeout: 90000 }, async () => {
  const page = await abrir();
  await carregar(page, [['Marina', '', '1000001', 'x'], ['Ana', '111', '1000003', 'x'], ['Paulo', '67890', '1000002', 'y']]);
  await escrever(page, 'privada', 'Oi {A}, pedido {B}.');
  const fila = await page.evaluate(() => window.__rodbotHugme.getQueue().map(i => [i.status, i.note]));
  assert.equal(fila[0][0], 'ignorado');
  assert.match(fila[0][1], /\{B\} vazia/);
  await enviarDeVerdade(page);
  const enviados = await page.evaluate(() => window.__enviados.map(e => e.id));
  assert.deepEqual(enviados, ['1000002']);
  const st = await page.evaluate(() => window.__rodbotHugme.getQueue().map(i => i.status));
  assert.deepEqual(st, ['ignorado', 'pulado', 'enviado']);
  await page.close();
});

test('trocar de aba: o rascunho privado não aparece no público e o público fica desligado', { timeout: 60000 }, async () => {
  const page = await abrir();
  await carregar(page, [['Marina', '12345', '1000001', 'x']]);
  await escrever(page, 'privada', 'Texto PRIVADO {A}');
  await page.locator('#chPublica').click();
  assert.equal(await page.evaluate(() => window.__rodbotHugme.getChannel()), 'publica');
  assert.equal(await page.locator('#draftPublica').inputValue(), '');
  assert.ok(await page.locator('#draftPublica').isVisible());
  assert.ok(!(await page.locator('#draftPrivada').isVisible()));
  assert.match(await page.locator('#activeChannel').textContent(), /RESPOSTA PÚBLICA.*Reclame Aqui.*DESLIGADO/);
  assert.match(await page.locator('#sendLabel').textContent(), /PUBLICAR NO RECLAME AQUI/);
  assert.ok(await page.locator('#send').isDisabled());
  assert.ok(await page.locator('#testAll').isDisabled());
  assert.doesNotMatch(await page.locator('#preview').textContent(), /PRIVADO/);
  await page.locator('#chPrivada').click();
  assert.equal(await page.locator('#draftPrivada').inputValue(), 'Texto PRIVADO {A}');
  assert.match(await page.locator('#sendLabel').textContent(), /ENVIAR POR E-MAIL/);
  await page.close();
});

test('histórico da v3.2.0 é respeitado: ID já enviado não recebe de novo por e-mail', { timeout: 90000 }, async () => {
  const page = await abrir({ historico: { 1000001: { status: 'enviado', at: '2026-11-01T12:00:00.000Z' } } });
  await carregar(page, [['Marina', '12345', '1000001', 'x'], ['Paulo', '67890', '1000002', 'y']]);
  await escrever(page, 'privada', 'Oi {A}.');
  await enviarDeVerdade(page);
  assert.deepEqual(await page.evaluate(() => window.__enviados.map(e => e.id)), ['1000002']);
  await page.close();
});

test('marcador não reconhecido bloqueia o lote e aparece o aviso', { timeout: 60000 }, async () => {
  const page = await abrir();
  await carregar(page, [['Marina', '12345', '1000001', 'x']]);
  await escrever(page, 'privada', 'Oi {Especialista} e {1}');
  assert.match(await page.locator('#tplErrors').textContent(), /\{Especialista\}[\s\S]*\{1\}/);
  await page.locator('.tab[data-tab="5"]').click();
  await page.locator('#testOne').click();
  assert.match(await diag(page), /Corrija a mensagem/);
  assert.equal(await page.locator('div.note-editable').count(), 0);
  await page.close();
});
