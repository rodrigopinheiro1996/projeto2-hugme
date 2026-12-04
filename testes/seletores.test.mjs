// Os caminhos JS do HugMe da v3.2.0 precisam continuar no código, letra por letra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { raiz, lerCodigo } from './apoio.mjs';

const CAMINHOS_V320 = [
  `const PRIVATE_REPLY = "ticket-view-response[type=\\"'ra-private-reply'\\"]";`,
  `step1_search: '#input-id-reclamacao'`,
  `step2_privateReply: 'li.btn_resp_privada_tiqt > a.pointer'`,
  'step3_templateModel: `${PRIVATE_REPLY} > div.response-container > div.response-btn-reply > button.btn-model:nth-child(3)`',
  'step4_submit: `${PRIVATE_REPLY} > div.response-container > div.buttons-response > button.btn-undo`',
  `document.querySelector('.ticket-view-header, .ticket-header, .header-ticket, span.ticket-id, .id-reclamacao')`,
  `document.querySelector('.ticket-view, .ticket-content, ticket-view-header, .ticket-header, #main-content')`,
  `input.parentElement.querySelector('button, .fa-search, .icon-search, .btn-search')`,
  `box.querySelectorAll('button.btn-model')].find(b => isVisible(b) && /busca por contato/i.test(b.textContent))`,
  'document.querySelector(`${PRIVATE_REPLY} > div.response-container`)',
  `container.querySelector("div.note-editable, div[contenteditable='true']")`,
  `container.querySelector("textarea[ng-model*='message'], textarea.form-control, textarea")`,
  `if (scope) scope.$apply(() => { if (scope.tiqt) scope.tiqt.message = html; });`,
  `document.querySelector('.toast-success, .alert-success, .toastr-success, .notify-success, [role="alert"].success')`,
  "location.hash.match(/\\/(\\d{6,12})\\/?/)"
];

function codigoV320() {
  const t = readFileSync(join(raiz, 'instalar-rodbot-hugme-v3.2.0-anterior.html'), 'utf8');
  return decodeURIComponent(/href="javascript:([^"]*)"/.exec(t)[1].replace(/&amp;/g, '&'));
}

test('a lista de caminhos foi tirada da v3.2.0 de verdade', () => {
  const antigo = codigoV320();
  for (const c of CAMINHOS_V320) assert.ok(antigo.includes(c), `não está na v3.2.0: ${c}`);
});

test('todos os caminhos da v3.2.0 continuam idênticos no código novo', () => {
  const novo = lerCodigo();
  for (const c of CAMINHOS_V320) assert.ok(novo.includes(c), `caminho alterado ou removido: ${c}`);
});
