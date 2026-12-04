// Monta o HTML instalador a partir de src/rodbot-hugme.js e ferramentas/instalador.html.
// O mesmo código vai no botão arrastável e na caixa "Copiar código".
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');

export function versaoDoCodigo(codigo) {
  const m = /const VERSION = '([^']+)'/.exec(codigo);
  if (!m) throw new Error('VERSION não encontrada em src/rodbot-hugme.js');
  return m[1];
}

export function montar(codigo, modelo) {
  const favorito = 'javascript:' + encodeURIComponent(codigo);
  return modelo.split('{{CODIGO}}').join(favorito).split('{{VERSAO}}').join(versaoDoCodigo(codigo));
}

export function lerFontes() {
  return {
    codigo: readFileSync(join(raiz, 'src/rodbot-hugme.js'), 'utf8'),
    modelo: readFileSync(join(raiz, 'ferramentas/instalador.html'), 'utf8')
  };
}

export const arquivoSaida = versao => `instalar-rodbot-hugme-v${versao}.html`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { codigo, modelo } = lerFontes();
  const saida = arquivoSaida(versaoDoCodigo(codigo));
  writeFileSync(join(raiz, saida), montar(codigo, modelo));
  console.log(`Gerado: ${saida}`);
}
