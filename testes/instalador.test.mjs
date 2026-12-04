// O instalador gerado está em sincronia com src/ e entrega o mesmo código no botão e na caixa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { raiz } from './apoio.mjs';
import { lerFontes, montar, versaoDoCodigo, arquivoSaida } from '../ferramentas/montar.mjs';

const { codigo, modelo } = lerFontes();
const versao = versaoDoCodigo(codigo);
const html = readFileSync(join(raiz, arquivoSaida(versao)), 'utf8');

test('o HTML do repositório é o que montar.mjs gera agora (rode npm run montar)', () => {
  assert.equal(html, montar(codigo, modelo));
});

test('botão arrastável e caixa "Copiar código" têm exatamente o mesmo código', () => {
  const href = /<a class="bm" href="([^"]*)"/.exec(html)[1];
  const caixa = /<textarea id="code" readonly>([^<]*)<\/textarea>/.exec(html)[1];
  assert.equal(href, caixa);
  assert.equal(decodeURIComponent(href.slice('javascript:'.length)), codigo);
});

test('versão aparece no nome do arquivo, no título e no painel', () => {
  assert.match(html, new RegExp(`<title>Instalar · RodBot RA HugMe v${versao.replace(/\./g, '\\.')}</title>`));
  assert.ok(codigo.includes(`const VERSION = '${versao}';`));
  assert.ok(codigo.includes('<span class="ver">v${VERSION}</span>'));
});
