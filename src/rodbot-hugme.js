/*
=== RodBot RA HugMe v3.3.0 — MAPA JS (4 passos da Resposta privada) ===
URL: https://app.hugme.com.br/app.html#/tickets/minha-lista/...
[Passo #1] ID de origem ........ #input-id-reclamacao
[Passo #2] Resposta privada .... li.btn_resp_privada_tiqt > a.pointer
[Passo #3] Busca por contato ... ticket-view-response[type="'ra-private-reply'"] > div.response-container > div.response-btn-reply > button.btn-model:nth-child(3)
[Passo #4] Responder privado ... ticket-view-response[type="'ra-private-reply'"] > div.response-container > div.buttons-response > button.btn-undo
[Resposta pública] ainda sem caminhos: o canal fica desligado até o Mapa JS dele.
*/
(async function () {
'use strict';
// RodBot RA HugMe — núcleo de lógica pura (sem DOM).
// Roda igual no navegador (dentro do bookmarklet) e no Node (testes).
const RodbotCore = (() => {
  'use strict';

  // ---------- Mensagem com marcadores por letra de coluna ----------
  // {A}, {B}, ..., {Z}, {AA}, {AB}: a letra é a POSIÇÃO da coluna na planilha carregada.
  // O valor vem da linha ligada ao ticket (mesma linha do ID Origem). Nenhum significado fixo por coluna.
  const LETTER_RE = /\{([A-Z]{1,3})\}/g;
  // Marcadores do modelo antigo e chaves que não são letras: avisados para não irem ao cliente sem querer.
  const ODD_RE = /\{[^{}\n]*\}|\[Nome do Cliente\]/g;

  function normalizeText(text) {
    return String(text ?? '').replace(/\r\n?/g, '\n');
  }

  function findPlaceholders(text) {
    const t = normalizeText(text);
    const letters = [];
    const invalid = [];
    let m;
    ODD_RE.lastIndex = 0;
    while ((m = ODD_RE.exec(t))) {
      const valid = /^\{[A-Z]{1,3}\}$/.test(m[0]);
      const list = valid ? letters : invalid;
      const value = valid ? m[0].slice(1, -1) : m[0];
      if (!list.includes(value)) list.push(value);
    }
    return { letters, invalid };
  }

  // Largura da planilha: a maior linha entre o cabeçalho e os dados.
  function sheetWidth(rows, headerRowIndex = 0) {
    let w = 0;
    for (let r = headerRowIndex; r < (rows || []).length; r++) w = Math.max(w, (rows[r] || []).length);
    return w;
  }

  // Problemas que impedem o lote inteiro de começar (lista vazia = texto pronto para usar).
  function checkTemplate(text, width) {
    const t = normalizeText(text);
    const errors = [];
    if (!t.trim()) errors.push('Mensagem vazia: escreva o texto antes de testar ou enviar.');
    const { letters, invalid } = findPlaceholders(t);
    for (const raw of invalid) errors.push(`Marcador não reconhecido: ${raw}. Use letras de coluna, ex.: {A}, {AA}.`);
    const last = width > 0 ? colIndexToLetter(width - 1) : '';
    for (const L of letters) {
      if (colLetterToIndex(L) >= width) errors.push(`A coluna {${L}} não existe na planilha (última coluna: ${last || 'nenhuma'}).`);
    }
    return errors;
  }

  // Troca cada {LETRA} pelo valor da linha, numa passada só (um valor com "{B}" não é trocado de novo).
  // Célula vazia ou só com espaços = falta de valor. "0" é valor.
  function resolveMessage(text, row) {
    const missing = [];
    const message = normalizeText(text).replace(LETTER_RE, (all, L) => {
      const v = normalizeText((row || [])[colLetterToIndex(L)] ?? '');
      if (!v.trim()) { if (!missing.includes(L)) missing.push(L); return all; }
      return v;
    });
    return { message, missing };
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Formato que o editor do HugMe (Summernote) espera: um <p> por linha, <p><br></p> para linha vazia.
  function messageToHtml(message) {
    return String(message)
      .split('\n')
      .map(l => (l.trim() ? `<p>${escapeHtml(l)}</p>` : '<p><br></p>'))
      .join('');
  }

  // ---------- Texto / colunas ----------
  function normalize(s) {
    return String(s ?? '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function colLetterToIndex(letter) {
    const m = /^[A-Z]{1,3}$/.exec(String(letter ?? '').trim().toUpperCase());
    if (!m) return -1;
    let idx = 0;
    for (const ch of m[0]) idx = idx * 26 + (ch.charCodeAt(0) - 64);
    return idx - 1;
  }

  function colIndexToLetter(index) {
    let n = index + 1;
    let s = '';
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  // Campos que o bot lê. `col` = posição padrão (a do bookmarklet original); `aliases` = nomes de cabeçalho aceitos.
  // O texto da mensagem não usa estes campos: usa as letras {A}, {B}... escritas pelo operador.
  const FIELDS = {
    idOrigem: { label: 'ID Origem', col: 'C', required: true, aliases: ['Id Origem', 'ID da Origem', 'Id Reclamação', 'ID RA'] },
    nome: { label: 'Nome do cliente (só para conferência)', col: 'Q', required: false, aliases: ['Nome', 'Nome do Cliente', 'Cliente', 'Consumidor'] }
  };

  // Primeira linha (entre as 10 primeiras) que tem um cabeçalho de ID Origem.
  function detectHeaderRow(rows) {
    const idAliases = FIELDS.idOrigem.aliases.map(normalize);
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const r = rows[i] || [];
      if (r.some(c => idAliases.includes(normalize(c)))) return i;
    }
    for (let i = 0; i < rows.length; i++) {
      if ((rows[i] || []).some(c => String(c ?? '').trim())) return i;
    }
    return 0;
  }

  // Resolve a coluna de cada campo.
  // saved[field] = { header?: string, col?: string } — escolha do operador (salva no navegador).
  // Ordem: cabeçalho escolhido > nomes conhecidos do campo > letra escolhida > letra padrão.
  // Procurar pelo cabeçalho primeiro faz a leitura sobreviver a colunas que mudam de lugar.
  function resolveColumns(headerRow, saved = {}) {
    const headers = (headerRow || []).map(normalize);
    const out = {};
    for (const [field, def] of Object.entries(FIELDS)) {
      const pref = saved[field] || {};
      const names = [pref.header, ...def.aliases].filter(Boolean).map(normalize);
      let index = -1;
      let source = '';
      for (const n of names) {
        index = headers.indexOf(n);
        if (index !== -1) { source = 'cabeçalho'; break; }
      }
      if (index === -1) {
        index = colLetterToIndex(pref.col || def.col);
        source = pref.col ? 'letra escolhida' : 'letra padrão';
      }
      out[field] = {
        index,
        letter: index >= 0 ? colIndexToLetter(index) : '',
        header: index >= 0 ? String((headerRow || [])[index] ?? '') : '',
        source
      };
    }
    return out;
  }

  // ---------- Fila ----------
  function cell(row, col) {
    return col && col.index >= 0 ? String(row[col.index] ?? '').trim() : '';
  }

  // Uma linha da planilha = um ticket (ligado pelo ID Origem). `text` = mensagem do canal ativo.
  function buildQueue(rows, columns, headerRowIndex, text) {
    const queue = [];
    const seen = new Set();
    for (let r = headerRowIndex + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || !row.some(c => String(c ?? '').trim())) continue;

      const idOrigem = cell(row, columns.idOrigem);
      const nomeCliente = cell(row, columns.nome);
      const { message, missing } = resolveMessage(text, row);

      const problems = [];
      if (!idOrigem) problems.push('ID Origem vazio (sem ticket para responder)');
      else if (seen.has(idOrigem)) problems.push('ID Origem repetido na planilha');
      for (const L of missing) problems.push(`{${L}} vazia na linha ${r + 1}`);
      if (idOrigem) seen.add(idOrigem);

      queue.push({
        rowNumber: r + 1,
        idOrigem,
        nomeCliente,
        cells: row,
        message,
        missing,
        problems,
        status: problems.length ? 'ignorado' : 'pendente',
        note: problems.join('; '),
        log: []
      });
    }
    return queue;
  }

  // Um item só pode ir para o HugMe sem problemas na planilha.
  function blockReason(item) {
    return item.problems && item.problems.length ? item.problems.join('; ') : '';
  }

  const SKIP_NO_REPLY_NOTE = 'Pulado — sem botão "Resposta privada"';

  // ---------- Canais ----------
  const CHANNELS = {
    privada: { id: 'privada', label: 'Resposta privada', destino: 'chega no e-mail do cliente', acao: 'ENVIAR POR E-MAIL' },
    publica: { id: 'publica', label: 'Resposta pública', destino: 'fica visível no Reclame Aqui', acao: 'PUBLICAR NO RECLAME AQUI' }
  };
  // O histórico da v3.2.0 (chave = ID Origem) é todo da resposta privada: a chave privada continua igual.
  function historyKey(channel, idOrigem) {
    return channel === 'publica' ? `publica:${idOrigem}` : String(idOrigem);
  }

  // ---------- Leitor XLSX (ZIP + XML, só Web APIs padrão) ----------
  function decodeXmlEntities(s) {
    return s
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }

  function attr(attrs, name) {
    const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
    return m ? decodeXmlEntities(m[1]) : null;
  }

  function textOfRuns(xml) {
    const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    let out = '';
    const re = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let m;
    while ((m = re.exec(clean))) out += decodeXmlEntities(m[1]);
    return out;
  }

  async function inflateRaw(data) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function readZipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = p => view.getUint16(p, true);
    const u32 = p => view.getUint32(p, true);

    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
      if (u32(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error('Arquivo não é um .xlsx válido (fim do ZIP não encontrado).');

    const count = u16(eocd + 10);
    let pos = u32(eocd + 16);
    const entries = new Map();
    const dec = new TextDecoder('utf-8');
    for (let i = 0; i < count; i++) {
      if (u32(pos) !== 0x02014b50) throw new Error('Diretório do ZIP corrompido.');
      const nameLen = u16(pos + 28);
      const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      entries.set(name, {
        method: u16(pos + 10),
        compressedSize: u32(pos + 20),
        localOffset: u32(pos + 42)
      });
      pos += 46 + nameLen + u16(pos + 30) + u16(pos + 32);
    }

    async function read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const lh = e.localOffset;
      if (u32(lh) !== 0x04034b50) throw new Error(`Entrada ZIP inválida: ${name}`);
      const start = lh + 30 + u16(lh + 26) + u16(lh + 28);
      const data = bytes.subarray(start, start + e.compressedSize);
      let raw;
      if (e.method === 0) raw = data;
      else if (e.method === 8) raw = await inflateRaw(data);
      else throw new Error(`Compressão ZIP não suportada (${e.method}) em ${name}`);
      return dec.decode(raw);
    }
    return { has: n => entries.has(n), read };
  }

  // Caminho da primeira aba da pasta de trabalho (não assume sheet1.xml).
  async function firstSheetPath(zip) {
    const wb = await zip.read('xl/workbook.xml');
    const rels = await zip.read('xl/_rels/workbook.xml.rels');
    if (wb && rels) {
      const sheet = /<sheet\b([^>]*?)\/?>/.exec(wb);
      const rid = sheet && attr(sheet[1], 'r:id');
      if (rid) {
        const relRe = /<Relationship\b([^>]*?)\/?>/g;
        let m;
        while ((m = relRe.exec(rels))) {
          if (attr(m[1], 'Id') === rid) {
            const target = attr(m[1], 'Target') || '';
            const p = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
            if (zip.has(p)) return p;
          }
        }
      }
    }
    return 'xl/worksheets/sheet1.xml';
  }

  // Retorna a primeira aba como matriz rows[linha][coluna] de strings (índices base 0).
  async function parseXlsx(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const zip = readZipEntries(bytes);

    const shared = [];
    const sst = await zip.read('xl/sharedStrings.xml');
    if (sst) {
      const re = /<si>([\s\S]*?)<\/si>|<si\/>/g;
      let m;
      while ((m = re.exec(sst))) shared.push(m[1] ? textOfRuns(m[1]) : '');
    }

    const sheetXml = await zip.read(await firstSheetPath(zip));
    if (!sheetXml) throw new Error('Aba da planilha não encontrada no .xlsx.');

    const rows = [];
    const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let rm;
    let nextRow = 0;
    while ((rm = rowRe.exec(sheetXml))) {
      const r = attr(rm[1], 'r');
      const rIdx = r ? parseInt(r, 10) - 1 : nextRow;
      nextRow = rIdx + 1;
      const cells = [];
      let nextCol = 0;
      let cm;
      const body = rm[2] || '';
      cellRe.lastIndex = 0;
      while ((cm = cellRe.exec(body))) {
        const ref = attr(cm[1], 'r');
        const letters = ref ? /^([A-Z]+)/.exec(ref) : null;
        const cIdx = letters ? colLetterToIndex(letters[1]) : nextCol;
        nextCol = cIdx + 1;
        const type = attr(cm[1], 't');
        const inner = cm[2] || '';
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
        const rawVal = v ? decodeXmlEntities(v[1]) : '';
        let val;
        if (type === 's') val = shared[parseInt(rawVal, 10)] ?? '';
        else if (type === 'inlineStr') val = textOfRuns(inner);
        else val = rawVal; // números/IDs/telefones mantidos como texto exato
        cells[cIdx] = val;
      }
      rows[rIdx] = cells;
    }
    return rows;
  }

  // ---------- Log ----------
  function buildLogEntry(item, { modo, resultado, nota, canal }) {
    return {
      at: new Date().toISOString(),
      canal: canal || 'privada', // 'privada' | 'publica'
      modo, // 'teste' | 'envio'
      resultado, // 'teste-ok' | 'enviado' | 'incerto' | 'erro' | 'pulado'
      idOrigem: item.idOrigem,
      linha: item.rowNumber,
      cliente: item.nomeCliente,
      nota: nota || ''
    };
  }

  function logToCsv(entries) {
    const cols = ['at', 'canal', 'modo', 'resultado', 'idOrigem', 'linha', 'cliente', 'nota'];
    const esc = v => {
      const s = String(v ?? '');
      return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [cols.join(';'), ...entries.map(e => cols.map(c => esc(e[c])).join(';'))].join('\r\n');
  }

  return {
    FIELDS,
    CHANNELS,
    normalizeText,
    findPlaceholders,
    sheetWidth,
    checkTemplate,
    resolveMessage,
    escapeHtml,
    messageToHtml,
    normalize,
    colLetterToIndex,
    colIndexToLetter,
    detectHeaderRow,
    resolveColumns,
    buildQueue,
    blockReason,
    historyKey,
    SKIP_NO_REPLY_NOTE,
    parseXlsx,
    buildLogEntry,
    logToCsv
  };
})();


// RodBot RA HugMe — automação do HugMe + painel flutuante.
// Concatenado depois de src/core.js pelo build.mjs, dentro de uma função async.
// Depende de: RodbotCore.

const VERSION = '3.3.0';
const C = RodbotCore;

// 1. Origem: HugMe ou página simulada local
const isHugMe = location.hostname === 'app.hugme.com.br';
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
if (!isHugMe && !isLocal && !confirm('Você não parece estar no HugMe (https://app.hugme.com.br).\nAbrir o RodBot RA mesmo assim?')) {
  return;
}

// 2. Uma instância por página
if (window.__rodbotHugme) {
  window.__rodbotHugme.focus();
  return;
}

// 3. Paths JS mapeados no HugMe (mesmos do bookmarklet original)
const PRIVATE_REPLY = "ticket-view-response[type=\"'ra-private-reply'\"]";
const SELECTORS = {
  step1_search: '#input-id-reclamacao',
  step2_privateReply: 'li.btn_resp_privada_tiqt > a.pointer',
  step3_templateModel: `${PRIVATE_REPLY} > div.response-container > div.response-btn-reply > button.btn-model:nth-child(3)`,
  step4_submit: `${PRIVATE_REPLY} > div.response-container > div.buttons-response > button.btn-undo`
};

// 3b. Resposta pública: SEM caminhos mapeados ainda. Nenhum seletor da resposta privada vale aqui.
// Quando chegarem os JS Paths (Mapa JS), entram neste objeto e o canal é ligado.
const PUBLIC_SELECTORS = null;
const publicReady = () => Boolean(PUBLIC_SELECTORS);

// 4. Armazenamento local
const KEYS = {
  history: '__rodbot_hugme_history__', // { [idOrigem]: { status, at, note } } — compatível com a v2
  columns: '__rodbot_hugme_columns__',
  webhook: '__rodbot_hugme_webhook__',
  log: '__rodbot_hugme_log__',
  channel: '__rodbot_hugme_canal__',
  draftPrivada: '__rodbot_hugme_rascunho_privada__', // rascunhos separados: um canal nunca lê o do outro
  draftPublica: '__rodbot_hugme_rascunho_publica__'
};
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }
};

// 5. Utilitários
const sleep = ms => new Promise(res => setTimeout(res, ms));

function isVisible(el) {
  if (!el) return false;
  const s = getComputedStyle(el);
  return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0' && el.offsetWidth > 0 && el.offsetHeight > 0;
}

async function waitFor(predicate, timeoutMs, signal) {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    if (signal && signal.aborted) throw new Error('Operação cancelada pelo operador.');
    try {
      const res = predicate();
      if (res) return res;
    } catch {}
    await sleep(250);
  }
  return null;
}

function setNgModel(el, value) {
  try {
    if (!window.angular) return;
    const ctrl = window.angular.element(el).controller('ngModel');
    if (ctrl) { ctrl.$setViewValue(value); ctrl.$render(); }
  } catch {}
}

function visibleTicketId() {
  const m = location.hash.match(/\/(\d{6,12})\/?/);
  if (m) return m[1];
  const el = document.querySelector('.ticket-view-header, .ticket-header, .header-ticket, span.ticket-id, .id-reclamacao');
  return el ? el.textContent.trim() : '';
}

const squash = s => String(s).replace(/\s+/g, ' ').trim();

// 6. Os passos no HugMe
const Hugme = {
  // Passo #1 — busca pelo ID Origem e confirma que o ticket certo abriu
  async searchTicket(idOrigem, signal) {
    const input = document.querySelector(SELECTORS.step1_search);
    if (!input) throw new Error(`[Passo #1] Campo de busca não encontrado: ${SELECTORS.step1_search}`);
    const target = String(idOrigem).trim();
    const initialUrl = location.href;
    const mainText = () => {
      const main = document.querySelector('.ticket-view, .ticket-content, ticket-view-header, .ticket-header, #main-content');
      return main ? main.textContent : '';
    };
    // ID como número inteiro no texto: "4614558" não casa dentro de "104614558".
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hasId = text => new RegExp(`(^|\\D)${escaped}(\\D|$)`).test(text);
    // Já está no ticket certo (ex.: testar a mesma linha duas vezes): a URL não vai mudar.
    const alreadyOpen = /\/tickets\/.*\/\d{6,12}\/?$/.test(location.hash) && hasId(mainText());

    input.focus();
    input.value = target;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    setNgModel(input, target);
    for (const type of ['keydown', 'keypress', 'keyup']) {
      input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }
    const btn = input.parentElement && input.parentElement.querySelector('button, .fa-search, .icon-search, .btn-search');
    if (btn) btn.click();

    // O ID no texto só vale junto com troca de URL: uma mensagem "ID X não encontrado" também contém o ID.
    const ok = await waitFor(() => {
      if (location.href !== initialUrl && visibleTicketId() === target) return true;
      return (location.href !== initialUrl || alreadyOpen) && hasId(mainText());
    }, 12000, signal);
    if (!ok) throw new Error(`[Passo #1] Ticket com ID Origem ${target} não confirmado na tela após 12s.`);
  },

  // Passo #2 — abre "Resposta privada"
  async openPrivateReply(signal) {
    // Dá alguns segundos para o ticket terminar de carregar antes de concluir que o link não existe.
    const link = await waitFor(() => document.querySelector(SELECTORS.step2_privateReply), 5000, signal);
    if (!link) {
      // Ticket sem "Resposta privada": nada foi preenchido nem clicado, então é seguro pular para o próximo.
      const err = new Error(`[Passo #2] Link "Resposta privada" não encontrado: ${SELECTORS.step2_privateReply}`);
      err.skipNote = C.SKIP_NO_REPLY_NOTE;
      throw err;
    }
    link.click();
    const ok = await waitFor(() => isVisible(document.querySelector(PRIVATE_REPLY)), 8000, signal);
    if (!ok) throw new Error('[Passo #2] A área de resposta privada não abriu após o clique.');
  },

  // Passo #3 — clica no modelo "Busca por contato"
  async selectTemplate(signal) {
    const btn = await waitFor(() => {
      const exact = document.querySelector(SELECTORS.step3_templateModel);
      if (exact && isVisible(exact)) return exact;
      const box = document.querySelector(PRIVATE_REPLY);
      if (!box) return null;
      return [...box.querySelectorAll('button.btn-model')].find(b => isVisible(b) && /busca por contato/i.test(b.textContent)) || null;
    }, 10000, signal);
    if (!btn) {
      const box = document.querySelector(PRIVATE_REPLY);
      const names = box ? [...box.querySelectorAll('button')].map(b => squash(b.textContent)).filter(Boolean) : [];
      throw new Error(`[Passo #3] Botão "Busca por contato" não apareceu em 10s. Botões na área: [${names.join(' | ')}]`);
    }
    btn.click();
    await sleep(800); // tempo para o triggerSetReply do HugMe carregar o modelo no editor
    return squash(btn.textContent);
  },

  // Passo #3b — troca o texto do editor pela mensagem personalizada e confere
  async fillEditor(message, signal) {
    const container = document.querySelector(`${PRIVATE_REPLY} > div.response-container`);
    if (!container) throw new Error('[Passo #3] Container da resposta privada não encontrado.');

    let editor = container.querySelector("div.note-editable, div[contenteditable='true']");
    const isTextarea = !editor;
    if (!editor) editor = container.querySelector("textarea[ng-model*='message'], textarea.form-control, textarea");
    if (!editor) throw new Error('[Passo #3] Editor da resposta privada não encontrado.');

    const html = C.messageToHtml(message);
    editor.focus();
    if (isTextarea) editor.value = message;
    else editor.innerHTML = html;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    editor.dispatchEvent(new Event('change', { bubbles: true }));
    try {
      if (window.angular) {
        const scope = window.angular.element(editor).scope() || window.angular.element(container).scope();
        if (scope) scope.$apply(() => { if (scope.tiqt) scope.tiqt.message = html; });
      }
    } catch {}

    await sleep(300);
    if (signal && signal.aborted) throw new Error('Operação cancelada pelo operador.');
    const readBack = squash(isTextarea ? editor.value : editor.innerText);
    const missing = message.split('\n').map(squash).filter(Boolean).find(line => !readBack.includes(line));
    if (missing) throw new Error(`[Passo #3] O editor não ficou com a mensagem esperada. Linha ausente: "${missing}"`);
  },

  // Confere o botão "Responder privado" sem clicar
  findSubmit() {
    const btn = document.querySelector(SELECTORS.step4_submit);
    if (!btn) throw new Error(`[Passo #4] Botão "Responder privado" não encontrado: ${SELECTORS.step4_submit}`);
    if (btn.disabled || btn.classList.contains('disabled') || btn.hasAttribute('disabled')) {
      throw new Error('[Passo #4] Botão "Responder privado" está desabilitado.');
    }
    return btn;
  },

  // Passo #4 — ENVIO REAL. Único lugar do código que clica em "Responder privado".
  async submit(signal) {
    const btn = this.findSubmit();
    btn.click();
    const ok = await waitFor(() => {
      const toast = document.querySelector('.toast-success, .alert-success, .toastr-success, .notify-success, [role="alert"].success');
      if (toast && isVisible(toast)) return true;
      return !isVisible(document.querySelector(PRIVATE_REPLY));
    }, 10000, signal);
    return ok
      ? { resultado: 'enviado', nota: 'Resposta privada enviada e confirmada.' }
      : { resultado: 'incerto', nota: 'Clique feito, mas a confirmação não apareceu em 10s. Conferir no HugMe.' };
  }
};


// 7. Log (localStorage + webhook n8n opcional)
let logEntries = store.get(KEYS.log, []);
let webhookUrl = store.get(KEYS.webhook, '');
let webhookStatus = '';

async function recordLog(item, data) {
  const entry = C.buildLogEntry(item, data);
  logEntries.push(entry);
  if (logEntries.length > 5000) logEntries = logEntries.slice(-5000);
  store.set(KEYS.log, logEntries);
  if (!webhookUrl) return;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    // Formulário (x-www-form-urlencoded) é uma "requisição simples": sem preflight CORS,
    // e o Webhook do n8n já entrega os campos em $json.body.
    const res = await fetch(webhookUrl, {
      method: 'POST',
      body: new URLSearchParams(Object.entries(entry).map(([k, v]) => [k, String(v ?? '')])),
      signal: ctrl.signal
    });
    webhookStatus = res.ok ? `n8n ok (${new Date().toLocaleTimeString()})` : `n8n respondeu HTTP ${res.status}`;
  } catch (e) {
    webhookStatus = `n8n indisponível: ${e.message}. O log continua salvo no navegador.`;
  } finally {
    clearTimeout(timer);
    ui.renderWebhookStatus();
  }
}

// 8. Estado
let queue = [];
let rows = [];
let headerIdx = 0;
let columns = null;
let savedColumns = store.get(KEYS.columns, {});
let history = store.get(KEYS.history, {});
let selectedIdx = 0;
let channel = store.get(KEYS.channel, 'privada') === 'publica' ? 'publica' : 'privada';
const drafts = {
  privada: String(store.get(KEYS.draftPrivada, '') ?? ''),
  publica: String(store.get(KEYS.draftPublica, '') ?? '')
};
let run = null; // { mode, channel, text, abort, paused } — canal e texto copiados no início do lote

const draftKey = ch => (ch === 'publica' ? KEYS.draftPublica : KEYS.draftPrivada);
const width = () => C.sheetWidth(rows, headerIdx);
const templateErrors = (ch = channel) => C.checkTemplate(drafts[ch], width());
const histOf = (ch, item) => history[C.historyKey(ch, item.idOrigem)];

function rebuildQueue() {
  columns = C.resolveColumns(rows[headerIdx] || [], savedColumns);
  queue = C.buildQueue(rows, columns, headerIdx, drafts[channel]);
  for (const item of queue) {
    const h = histOf(channel, item);
    if (h && item.status === 'pendente' && (h.status === 'enviado' || h.status === 'incerto' || h.status === 'enviando')) {
      item.status = h.status === 'enviado' ? 'enviado' : 'incerto';
      item.note = `Histórico (${C.CHANNELS[channel].label}): ${h.status} em ${new Date(h.at).toLocaleString()}`;
    }
  }
  selectedIdx = Math.min(selectedIdx, Math.max(0, queue.length - 1));
}

async function loadFile(file) {
  ui.diag(`Lendo ${file.name}...`);
  try {
    rows = await C.parseXlsx(await file.arrayBuffer());
    headerIdx = C.detectHeaderRow(rows);
    rebuildQueue();
    ui.fileInfo(file);
    ui.renderAll();
    ui.showTab(3);
    ui.diag(`${queue.length} linhas lidas (cabeçalho na linha ${headerIdx + 1}). Escreva a mensagem e confira a prévia.`, 'ok');
  } catch (e) {
    console.error(e);
    ui.diag(`Erro ao ler a planilha: ${e.message}`, 'err');
  }
}

// 9. Execução da fila
async function processItem(item, snap, signal) {
  // Texto resolvido a partir da cópia feita no início do lote e da linha DESTE ticket.
  const { message, missing } = C.resolveMessage(snap.text, item.cells);
  if (missing.length) throw new Error(`Marcador sem valor: ${missing.map(L => `{${L}}`).join(', ')}`);
  if (snap.channel !== 'privada') {
    // Canal público sem caminhos mapeados: nunca usa os seletores da resposta privada.
    throw new Error('Resposta pública ainda sem caminhos do HugMe (Mapa JS). Nada foi feito neste ticket.');
  }
  await Hugme.searchTicket(item.idOrigem, signal);
  ui.diag(`[Linha ${item.rowNumber}] Passo #2: abrindo Resposta privada...`);
  await Hugme.openPrivateReply(signal);
  ui.diag(`[Linha ${item.rowNumber}] Passo #3: "Busca por contato" + mensagem...`);
  await Hugme.selectTemplate(signal);
  await Hugme.fillEditor(message, signal);

  if (snap.mode === 'teste') {
    Hugme.findSubmit(); // só confere que existe e está habilitado
    return { resultado: 'teste-ok', nota: 'Mensagem preenchida e conferida. "Responder privado" NÃO foi clicado.' };
  }
  Hugme.findSubmit(); // botão ausente/desabilitado = erro comum, não "envio incerto"
  history[C.historyKey(snap.channel, item.idOrigem)] = { status: 'enviando', at: new Date().toISOString() };
  store.set(KEYS.history, history);
  ui.diag(`[Linha ${item.rowNumber}] Passo #4: clicando em "Responder privado"...`);
  return Hugme.submit(signal);
}

function canRun(ch) {
  if (!queue.length) return 'Carregue uma planilha primeiro.';
  if (ch === 'publica' && !publicReady()) return 'Resposta pública ainda não está ligada: faltam os caminhos do HugMe (Mapa JS).';
  const errs = templateErrors(ch);
  if (errs.length) return `Corrija a mensagem antes: ${errs.join(' ')}`;
  return '';
}

async function startRun(mode, indexes) {
  if (run) return;
  const why = canRun(channel);
  if (why) { ui.diag(why, 'warn'); if (queue.length) ui.showTab(3); return; }
  // Cópia do canal e do texto: o editor e a troca de canal ficam travados durante o lote.
  run = { mode, channel, text: drafts[channel], abort: new AbortController(), paused: false };
  const snap = run;
  const tag = `${mode === 'teste' ? 'TESTE' : 'ENVIO'} · ${C.CHANNELS[snap.channel].label}`;
  ui.setRunning(true);
  let done = 0;
  let skipped = 0;
  const reasons = [];
  try {
    for (const i of indexes) {
      const item = queue[i];
      if (!item || item.status === 'enviado') continue;
      if (item.status === 'ignorado') {
        if (indexes.length === 1) ui.diag(`Linha ${item.rowNumber} ignorada: ${item.note}`, 'warn');
        continue;
      }
      // Nunca reenvia: o histórico salvo do canal é a fonte da verdade, não só o status em memória.
      const h = histOf(snap.channel, item);
      if (mode === 'envio' && (item.status === 'incerto' || (h && ['enviado', 'incerto', 'enviando'].includes(h.status)))) continue;
      while (run.paused && !run.abort.signal.aborted) await sleep(300);
      if (run.abort.signal.aborted) break;

      selectedIdx = i;
      ui.diag(`[${tag}] Linha ${item.rowNumber} · Passo #1: buscando ID Origem ${item.idOrigem}...`);
      let res;
      try {
        res = await processItem(item, snap, run.abort.signal);
      } catch (e) {
        // Se o clique final já aconteceu (histórico 'enviando'), qualquer falha depois dele,
        // inclusive "Parar", vira 'incerto' — nunca volta a ser pendente.
        const key = C.historyKey(snap.channel, item.idOrigem);
        const clicked = mode === 'envio' && history[key] && history[key].status === 'enviando';
        item.note = e.message;
        if (clicked) {
          item.status = 'incerto';
          history[key] = { status: 'incerto', at: new Date().toISOString(), note: e.message };
          store.set(KEYS.history, history);
          ui.renderAll();
        }
        if (e.skipNote && !clicked && !run.abort.signal.aborted) {
          item.status = 'pulado';
          item.note = e.skipNote;
          skipped++;
          reasons.push(`linha ${item.rowNumber}: ${e.skipNote}`);
          await recordLog(item, { canal: snap.channel, modo: mode, resultado: 'pulado', nota: e.skipNote });
          ui.renderAll();
          ui.diag(`[${tag}] Linha ${item.rowNumber} (ID ${item.idOrigem}): ${e.skipNote}. Seguindo para a próxima.`);
          await sleep(800);
          continue;
        }
        if (run.abort.signal.aborted) {
          if (clicked) await recordLog(item, { canal: snap.channel, modo: mode, resultado: 'incerto', nota: 'Parado durante a confirmação do envio.' });
          break;
        }
        await recordLog(item, { canal: snap.channel, modo: mode, resultado: clicked ? 'incerto' : 'erro', nota: e.message });
        ui.renderAll();
        ui.diag(`Erro na linha ${item.rowNumber} (ID ${item.idOrigem}): ${e.message}`, 'err');
        break;
      }

      item.note = res.nota;
      if (mode === 'envio') {
        item.status = res.resultado; // 'enviado' | 'incerto'
        history[C.historyKey(snap.channel, item.idOrigem)] = { status: res.resultado, at: new Date().toISOString(), note: res.nota };
        store.set(KEYS.history, history);
      } else {
        item.status = 'testado';
      }
      await recordLog(item, { canal: snap.channel, modo: mode, resultado: res.resultado, nota: res.nota });
      done++;
      ui.renderAll();

      if (res.resultado === 'incerto') {
        ui.diag(`Linha ${item.rowNumber} (ID ${item.idOrigem}) ficou INCERTA. Fila parada para você conferir no HugMe.`, 'warn');
        break;
      }
      await sleep(1500);
    }
    if (!run.abort.signal.aborted && !/err|warn/.test(ui.diagClass())) {
      const ignored = indexes.filter(i => queue[i] && queue[i].status === 'ignorado').length;
      const tail = (skipped ? ` ${skipped} pulado(s): ${reasons.join('; ')}.` : '')
        + (ignored ? ` ${ignored} ignorado(s) por problema na planilha (veja a fila).` : '');
      ui.diag((mode === 'teste'
        ? `Teste concluído (${C.CHANNELS[snap.channel].label}): ${done} ticket(s) preenchido(s), nenhum enviado.`
        : `Envio concluído (${C.CHANNELS[snap.channel].label}): ${done} ticket(s) processado(s).`) + tail, 'ok');
    }
  } finally {
    if (run.abort.signal.aborted) ui.diag('Interrompido pelo operador.', 'warn');
    run = null;
    ui.setRunning(false);
  }
}

function eligibleIndexes() {
  return queue.map((_, i) => i);
}

// 10. Painel
const host = document.createElement('div');
host.id = 'rodbot-hugme';
document.body.appendChild(host);
const shadow = host.attachShadow({ mode: 'open' });

shadow.innerHTML = `
<style>
  :host { all: initial; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #e6edf3; }
  * { box-sizing: border-box; }
  .panel { position: fixed; top: 24px; right: 24px; width: 580px; max-width: calc(100vw - 24px); max-height: calc(100vh - 48px);
    background: #0d1117; border: 1px solid #30363d; border-radius: 12px; box-shadow: 0 16px 40px rgba(0,0,0,.6);
    display: flex; flex-direction: column; z-index: 2147483647; overflow: hidden; }
  .header { padding: 10px 14px; background: #161b22; border-bottom: 1px solid #30363d; display: flex; align-items: center; justify-content: space-between; cursor: move; user-select: none; }
  .badge { background: #1f6feb; color: #fff; font-weight: 700; font-size: 11px; padding: 2px 7px; border-radius: 6px; margin-right: 8px; }
  .title { font-weight: 600; color: #f0f6fc; }
  .ver { color: #8b949e; font-size: 11px; margin-left: 6px; }
  .icon { background: none; border: 0; color: #8b949e; cursor: pointer; font-size: 16px; padding: 2px 8px; border-radius: 6px; }
  .icon:hover { background: #21262d; color: #f0f6fc; }
  .body { padding: 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
  .channels { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .ch { text-align: left; padding: 9px 11px; border-radius: 8px; background: #161b22; color: #8b949e; cursor: pointer; font-size: 12px; border: 2px solid #30363d; }
  .ch b { display: block; font-size: 13px; }
  .ch .on { display: none; font-weight: 700; font-size: 11px; }
  .ch[aria-selected="true"] { color: #fff; }
  .ch[aria-selected="true"] .on { display: block; }
  .ch-privada[aria-selected="true"] { background: #0f2a4a; border-color: #58a6ff; border-style: solid; }
  .ch-publica[aria-selected="true"] { background: #3a2410; border-color: #f0883e; border-style: dashed; }
  .ch:disabled { cursor: not-allowed; opacity: .6; }
  .active-channel { padding: 8px 11px; border-radius: 8px; font-weight: 700; font-size: 12px; letter-spacing: .02em; }
  .active-channel.privada { border: 2px solid #58a6ff; background: #0c1a2c; }
  .active-channel.publica { border: 2px dashed #f0883e; background: #2a1a0b; }
  .tabs { display: flex; gap: 6px; }
  .tab { flex: 1; padding: 7px 4px; background: #161b22; border: 1px solid #30363d; border-radius: 8px; color: #8b949e; font-weight: 600; font-size: 12px; cursor: pointer; }
  .tab.active { background: #238636; border-color: #2ea043; color: #fff; }
  .card { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .hidden { display: none !important; }
  .drop { border: 2px dashed #30363d; border-radius: 8px; padding: 22px; text-align: center; cursor: pointer; }
  .drop:hover, .drop.over { border-color: #58a6ff; }
  .muted { color: #8b949e; font-size: 11px; }
  .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 9px 14px; border-radius: 6px; font-weight: 600; font-size: 12px; cursor: pointer; border: 1px solid transparent; }
  .btn:disabled { opacity: .45; cursor: not-allowed; }
  .btn-test { background: #d29922; color: #161b22; }
  .btn-send { position: relative; overflow: hidden; background: #1f6feb; color: #fff; }
  .btn-send.publica { background: #9a4a10; }
  .btn-send .fill { position: absolute; inset: 0 auto 0 0; width: 0; background: #da3633; pointer-events: none; }
  .btn-send span { position: relative; }
  .btn-sec { background: #21262d; color: #c9d1d9; border-color: #30363d; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .row > .btn { flex: 1; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { position: sticky; top: 0; background: #161b22; text-align: left; padding: 6px; color: #8b949e; border-bottom: 1px solid #30363d; }
  td { padding: 6px; border-bottom: 1px solid #21262d; vertical-align: middle; }
  tbody tr { cursor: pointer; }
  tbody tr:hover, tbody tr.sel { background: #1c2330; }
  .scroll { max-height: 230px; overflow: auto; border: 1px solid #30363d; border-radius: 6px; }
  .st { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 700; text-transform: uppercase; }
  .st-pendente { background: #30363d; color: #c9d1d9; }
  .st-testado { background: rgba(210,153,34,.2); color: #e3b341; }
  .st-enviado { background: rgba(35,134,54,.25); color: #3fb950; }
  .st-incerto { background: rgba(219,109,40,.25); color: #f0883e; }
  .st-ignorado { background: rgba(218,54,51,.2); color: #f85149; }
  .st-pulado { background: rgba(110,118,129,.25); color: #adbac7; }
  .why { display: block; color: #f85149; font-size: 10px; }
  input[type=text], input[type=url], select { background: #0c1420; color: #e6edf3; border: 1px solid #30363d; border-radius: 5px; padding: 5px 7px; font-size: 12px; width: 100%; }
  textarea.editor { width: 100%; min-height: 150px; resize: vertical; background: #0c1420; color: #e6edf3; border: 1px solid #30363d; border-radius: 6px; padding: 10px; font: 13px/1.5 system-ui, sans-serif; }
  textarea.editor:disabled { opacity: .6; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; max-height: 96px; overflow: auto; }
  .chip { background: #21262d; color: #c9d1d9; border: 1px solid #30363d; border-radius: 12px; padding: 2px 8px; font-size: 11px; cursor: pointer; }
  .errors { color: #ff7b72; font-size: 12px; white-space: pre-wrap; }
  .target { font-size: 12px; background: #0c1420; border: 1px solid #30363d; border-radius: 6px; padding: 6px 9px; }
  .preview { background: #0c1420; border: 1px solid #30363d; border-radius: 6px; padding: 10px; font-family: ui-monospace, monospace; font-size: 12px; white-space: pre-wrap; color: #7ee787; max-height: 190px; overflow: auto; }
  .colgrid { display: grid; grid-template-columns: 150px 1fr 70px; gap: 6px 8px; align-items: center; }
  .src { font-size: 10px; color: #8b949e; }
  .counters { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; text-align: center; }
  .counters div { background: #0c1420; border: 1px solid #30363d; border-radius: 6px; padding: 6px 2px; }
  .counters b { display: block; font-size: 17px; }
  .counters small { font-size: 10px; color: #8b949e; text-transform: uppercase; }
  .diag { background: #161b22; border-left: 4px solid #58a6ff; padding: 9px 11px; border-radius: 0 6px 6px 0; white-space: pre-wrap; }
  .diag.ok { border-left-color: #3fb950; }
  .diag.warn { border-left-color: #d29922; }
  .diag.err { border-left-color: #f85149; color: #ff7b72; }
  .mode { font-size: 11px; padding: 8px 10px; border-radius: 6px; border: 1px solid #30363d; background: #0c1420; }
</style>
<div class="panel" id="panel">
  <div class="header" id="drag">
    <div><span class="badge">HUGME</span><span class="title">RodBot RA · HugMe</span><span class="ver">v${VERSION}</span></div>
    <div><button class="icon" id="min" title="Minimizar">_</button><button class="icon" id="close" title="Fechar">×</button></div>
  </div>
  <div class="body" id="body">
    <div class="channels" role="tablist" aria-label="Canal de resposta">
      <button class="ch ch-privada" id="chPrivada" role="tab" data-channel="privada">✉️ <b>Resposta privada</b>Chega no e-mail do cliente<span class="on">● CANAL ATIVO</span></button>
      <button class="ch ch-publica" id="chPublica" role="tab" data-channel="publica">🌐 <b>Resposta pública</b>Fica visível no Reclame Aqui<span class="on">● CANAL ATIVO</span></button>
    </div>
    <div class="active-channel" id="activeChannel"></div>

    <div class="tabs">
      <button class="tab active" data-tab="1">1. Planilha</button>
      <button class="tab" data-tab="2">2. Colunas</button>
      <button class="tab" data-tab="3">3. Mensagem</button>
      <button class="tab" data-tab="4">4. Fila</button>
      <button class="tab" data-tab="5">5. Executar</button>
    </div>

    <div class="card" data-view="1">
      <div class="drop" id="drop">
        <input type="file" id="file" accept=".xlsx" hidden>
        <div style="font-size:22px">📄</div>
        <b>Clique ou arraste a planilha (.xlsx)</b>
        <div class="muted">Lida no seu navegador. Nada da planilha sai daqui.</div>
      </div>
      <div class="muted" id="fileInfo"></div>
    </div>

    <div class="card hidden" data-view="2">
      <div class="muted">O <b>ID Origem</b> liga cada linha ao ticket do HugMe. O bot procura pelo <b>nome do cabeçalho</b>; se não achar, usa a <b>letra</b>. A escolha fica salva neste navegador. O nome do cliente serve só para você conferir a fila.</div>
      <div class="colgrid" id="colGrid"></div>
      <div class="row"><button class="btn btn-sec" id="colReset">Voltar ao padrão (C, Q)</button></div>
      <hr style="border:0;border-top:1px solid #30363d;width:100%">
      <label class="muted" for="webhook">Webhook n8n para log (opcional)</label>
      <div class="row"><input type="url" id="webhook" placeholder="https://seu-n8n/webhook/rodbot-hugme-log"><button class="btn btn-sec" id="webhookSave" style="flex:0">Salvar</button></div>
      <div class="muted" id="webhookStatus"></div>
    </div>

    <div class="card hidden" data-view="3">
      <label for="draftPrivada" id="draftLabel"><b></b></label>
      <textarea class="editor" id="draftPrivada" spellcheck="true" placeholder="Escreva ou cole a resposta privada. Ex.: Olá, {A}! O pedido {C} foi concluído."></textarea>
      <textarea class="editor hidden" id="draftPublica" spellcheck="true" placeholder="Escreva ou cole a resposta pública. Ex.: Olá, {A}! O pedido {C} foi concluído."></textarea>
      <div class="muted">Use <b>{A}</b>, <b>{B}</b> … <b>{Z}</b>, <b>{AA}</b>, <b>{AB}</b> para puxar a coluna da <b>mesma linha do ticket</b>. Clique numa coluna para inserir:</div>
      <div class="chips" id="chips"><span class="muted">Carregue a planilha para ver as colunas.</span></div>
      <div class="errors" id="tplErrors"></div>
      <div class="target" id="target"></div>
      <div class="preview" id="preview">Carregue uma planilha.</div>
    </div>

    <div class="card hidden" data-view="4">
      <div class="row" style="justify-content:space-between;align-items:center"><b id="queueTitle">Fila (0)</b><span class="muted">Clique numa linha para ver a mensagem dela</span></div>
      <div class="scroll"><table><thead><tr><th>Linha</th><th>ID Origem</th><th>Cliente</th><th>Status</th></tr></thead><tbody id="tbody"></tbody></table></div>
      <div class="target" id="target2"></div>
      <div class="preview" id="preview2">Carregue uma planilha.</div>
    </div>

    <div class="card hidden" data-view="5">
      <div class="counters">
        <div><b id="cPend">0</b><small>Pendentes</small></div>
        <div><b id="cTest" style="color:#e3b341">0</b><small>Testados</small></div>
        <div><b id="cEnv" style="color:#3fb950">0</b><small>Enviados</small></div>
        <div><b id="cInc" style="color:#f0883e">0</b><small>Conferir</small></div>
        <div><b id="cIgn" style="color:#f85149">0</b><small>Ignorados</small></div>
        <div><b id="cSkip" style="color:#adbac7">0</b><small>Pulados</small></div>
      </div>
      <div class="mode" id="modeText"></div>
      <div class="row">
        <button class="btn btn-test" id="testOne">🧪 Testar linha selecionada</button>
        <button class="btn btn-test" id="testAll">🧪 Testar fila toda</button>
      </div>
      <div class="row">
        <button class="btn btn-send" id="send"><i class="fill" id="sendFill"></i><span id="sendLabel"></span></button>
      </div>
      <div class="row">
        <button class="btn btn-sec" id="pause" disabled>Pausar</button>
        <button class="btn btn-sec" id="stop" disabled>Parar</button>
        <button class="btn btn-sec" id="exportLog">Baixar log (CSV)</button>
      </div>
    </div>

    <div class="diag" id="diag">Pronto. Comece pela planilha.</div>
  </div>
</div>`;

const $ = id => shadow.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const c of children) n.append(c);
  return n;
};
const editorOf = ch => $(ch === 'publica' ? 'draftPublica' : 'draftPrivada');

const ui = {
  showTab(n) {
    shadow.querySelectorAll('[data-view]').forEach(v => v.classList.toggle('hidden', v.dataset.view !== String(n)));
    shadow.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === String(n)));
  },
  diag(text, kind = '') {
    $('diag').className = `diag ${kind}`;
    $('diag').textContent = text;
  },
  diagClass() {
    return $('diag').className;
  },
  fileInfo(file) {
    $('fileInfo').textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB · cabeçalho na linha ${headerIdx + 1} · ${queue.length} linhas`;
  },
  // Canal ativo escrito por extenso (não depende só de cor).
  renderChannel() {
    const ch = C.CHANNELS[channel];
    for (const b of shadow.querySelectorAll('.ch')) b.setAttribute('aria-selected', String(b.dataset.channel === channel));
    const off = channel === 'publica' && !publicReady() ? ' · AINDA DESLIGADO (faltam os caminhos do HugMe)' : '';
    $('activeChannel').className = `active-channel ${channel}`;
    $('activeChannel').textContent = channel === 'publica'
      ? `🌐 CANAL ATIVO: RESPOSTA PÚBLICA — fica visível no Reclame Aqui${off}`
      : '✉️ CANAL ATIVO: RESPOSTA PRIVADA — chega no e-mail do cliente';
    $('draftPrivada').classList.toggle('hidden', channel !== 'privada');
    $('draftPublica').classList.toggle('hidden', channel !== 'publica');
    $('draftLabel').firstElementChild.textContent = `Mensagem da ${ch.label.toLowerCase()} (${ch.destino})`;
    $('draftLabel').htmlFor = editorOf(channel).id;
    $('sendLabel').textContent = `${channel === 'publica' ? '🌐' : '📨'} Segure 2s para ${ch.acao}`;
    $('send').className = `btn btn-send ${channel}`;
    $('modeText').replaceChildren(...(channel === 'publica'
      ? [el('b', { textContent: '🌐 Resposta pública' }), ` — ${publicReady() ? 'Testar preenche e para antes de publicar. Publicar deixa a resposta visível no Reclame Aqui.' : 'desligada até chegarem os caminhos do HugMe (Mapa JS). Você já pode escrever e conferir a prévia.'}`]
      : [el('b', { textContent: '✉️ Resposta privada' }), ' — 🧪 Testar: busca o ticket, abre Resposta privada, aplica "Busca por contato", preenche a mensagem e para antes de "Responder privado". 📨 Enviar: faz o mesmo e clica em "Responder privado"; o cliente recebe por e-mail.']));
  },
  renderColumns() {
    const grid = $('colGrid');
    grid.replaceChildren();
    const headerRow = rows[headerIdx] || [];
    const w = Math.max(headerRow.length, 43);
    for (const [field, def] of Object.entries(C.FIELDS)) {
      const cur = columns ? columns[field] : null;
      const sel = el('select', { title: def.label });
      for (let i = 0; i < w; i++) {
        const letter = C.colIndexToLetter(i);
        const name = String(headerRow[i] ?? '').trim();
        sel.append(el('option', { value: String(i), textContent: name ? `${letter} — ${name}` : letter }));
      }
      if (cur && cur.index >= 0) sel.value = String(cur.index);
      sel.onchange = () => {
        const i = Number(sel.value);
        const name = String(headerRow[i] ?? '').trim();
        savedColumns[field] = { col: C.colIndexToLetter(i), header: name || undefined };
        store.set(KEYS.columns, savedColumns);
        rebuildQueue();
        ui.renderAll();
      };
      grid.append(
        el('label', { textContent: def.label + (def.required ? '' : ' (opcional)') }),
        sel,
        el('span', { className: 'src', textContent: cur ? cur.source : '' })
      );
    }
  },
  renderMessage() {
    const chips = $('chips');
    if (rows.length) {
      const headerRow = rows[headerIdx] || [];
      const sample = rows.slice(headerIdx + 1).find(r => r && r.some(c => String(c ?? '').trim())) || [];
      chips.replaceChildren(...Array.from({ length: width() }, (_, i) => {
        const L = C.colIndexToLetter(i);
        const name = String(headerRow[i] ?? '').trim();
        const ex = String(sample[i] ?? '').trim().slice(0, 18);
        const b = el('button', { className: 'chip', type: 'button', textContent: `{${L}} ${name || '(sem cabeçalho)'}`, title: ex ? `Ex. da 1ª linha: ${ex}` : 'Vazia na 1ª linha' });
        b.onclick = () => insertAtCursor(`{${L}}`);
        return b;
      }));
    }
    const errs = rows.length ? templateErrors() : C.checkTemplate(drafts[channel], 16384).filter(e => !/não existe/.test(e));
    $('tplErrors').textContent = errs.map(e => `⚠️ ${e}`).join('\n');
  },
  renderTarget() {
    const item = queue[selectedIdx];
    const txt = item
      ? `Prévia da linha ${item.rowNumber} · ticket ID Origem ${item.idOrigem || '—'}${item.nomeCliente ? ` · ${item.nomeCliente}` : ''} · ${C.CHANNELS[channel].label}`
      : 'Carregue uma planilha para ver a prévia.';
    const prev = !item ? 'Carregue uma planilha.'
      : C.blockReason(item) ? `⚠️ Esta linha não será enviada: ${C.blockReason(item)}\n\n${item.message}`
      : item.message || '(mensagem vazia)';
    $('target').textContent = $('target2').textContent = txt;
    $('preview').textContent = $('preview2').textContent = prev;
  },
  renderQueue() {
    $('queueTitle').textContent = `Fila (${queue.length}) · ${C.CHANNELS[channel].label}`;
    const tbody = $('tbody');
    tbody.replaceChildren();
    queue.forEach((item, idx) => {
      const st = el('td', {}, el('span', { className: `st st-${item.status}`, textContent: item.status }));
      if (item.status === 'ignorado' || item.status === 'pulado') st.append(el('span', { className: 'why', textContent: item.note }));
      const tr = el('tr', { className: idx === selectedIdx ? 'sel' : '' },
        el('td', { textContent: String(item.rowNumber) }),
        el('td', {}, el('b', { textContent: item.idOrigem || '—' })),
        el('td', { textContent: item.nomeCliente || '—' }),
        st
      );
      tr.onclick = () => { selectedIdx = idx; ui.renderQueue(); ui.renderTarget(); };
      tbody.append(tr);
    });
  },
  renderCounters() {
    const n = s => queue.filter(i => i.status === s).length;
    $('cPend').textContent = n('pendente');
    $('cTest').textContent = n('testado');
    $('cEnv').textContent = n('enviado');
    $('cInc').textContent = n('incerto');
    $('cIgn').textContent = n('ignorado');
    $('cSkip').textContent = n('pulado');
  },
  renderWebhookStatus() {
    $('webhookStatus').textContent = webhookStatus || (webhookUrl ? 'Webhook configurado.' : 'Sem webhook: o log fica só neste navegador.');
  },
  renderAll() {
    ui.renderChannel();
    ui.renderColumns();
    ui.renderMessage();
    ui.renderQueue();
    ui.renderTarget();
    ui.renderCounters();
    ui.renderWebhookStatus();
    ui.renderButtons();
  },
  renderButtons() {
    const blocked = Boolean(run) || (channel === 'publica' && !publicReady());
    $('testOne').disabled = blocked;
    $('testAll').disabled = blocked;
    $('send').disabled = blocked;
  },
  setRunning(on) {
    for (const id of ['chPrivada', 'chPublica', 'draftPrivada', 'draftPublica', 'file']) $(id).disabled = on;
    $('pause').disabled = !on;
    $('stop').disabled = !on;
    $('pause').textContent = 'Pausar';
    ui.renderButtons();
  }
};

// Eventos
shadow.querySelectorAll('.tab').forEach(t => { t.onclick = () => ui.showTab(t.dataset.tab); });

// Troca de canal: cada canal tem o próprio editor e o próprio rascunho; nada é copiado entre eles.
for (const b of shadow.querySelectorAll('.ch')) {
  b.onclick = () => {
    if (run || b.dataset.channel === channel) return;
    channel = b.dataset.channel;
    store.set(KEYS.channel, channel);
    rebuildQueue();
    ui.renderAll();
  };
}

for (const ch of ['privada', 'publica']) {
  const ed = editorOf(ch);
  ed.value = drafts[ch];
  ed.oninput = () => {
    if (run) return;
    drafts[ch] = C.normalizeText(ed.value);
    store.set(draftKey(ch), drafts[ch]);
    if (ch !== channel) return;
    rebuildQueue();
    ui.renderMessage();
    ui.renderQueue();
    ui.renderTarget();
    ui.renderCounters();
  };
}

function insertAtCursor(text) {
  const ed = editorOf(channel);
  if (ed.disabled) return;
  const a = ed.selectionStart ?? ed.value.length;
  const b = ed.selectionEnd ?? ed.value.length;
  ed.value = ed.value.slice(0, a) + text + ed.value.slice(b);
  ed.focus();
  ed.selectionStart = ed.selectionEnd = a + text.length;
  ed.oninput();
}

const drop = $('drop');
drop.onclick = () => $('file').click();
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => {
  e.preventDefault();
  drop.classList.remove('over');
  if (run) return;
  if (e.dataTransfer.files.length) loadFile(e.dataTransfer.files[0]);
};
$('file').onchange = () => { if ($('file').files.length) loadFile($('file').files[0]); };

$('colReset').onclick = () => {
  savedColumns = {};
  store.set(KEYS.columns, savedColumns);
  rebuildQueue();
  ui.renderAll();
};

$('webhook').value = webhookUrl;
$('webhookSave').onclick = () => {
  const v = $('webhook').value.trim();
  if (v && !/^https:\/\//i.test(v) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(v)) {
    ui.diag('O webhook precisa começar com https://', 'warn');
    return;
  }
  webhookUrl = v;
  webhookStatus = '';
  store.set(KEYS.webhook, webhookUrl);
  ui.renderWebhookStatus();
};

$('testOne').onclick = () => startRun('teste', [selectedIdx]);
$('testAll').onclick = () => startRun('teste', eligibleIndexes());

// Envio real: segurar 2s + confirmação com o canal, a contagem e o 1º texto
const HOLD_MS = 2000;
let holdTimer = null;
const resetHold = () => {
  clearTimeout(holdTimer);
  holdTimer = null;
  $('sendFill').style.transition = 'none';
  $('sendFill').style.width = '0';
};
$('send').onpointerdown = () => {
  if (run || $('send').disabled) return;
  const why = canRun(channel);
  if (why) { ui.diag(why, 'warn'); return; }
  $('sendFill').style.transition = `width ${HOLD_MS}ms linear`;
  requestAnimationFrame(() => { $('sendFill').style.width = '100%'; });
  holdTimer = setTimeout(() => {
    resetHold();
    const toSend = queue.filter(i => (i.status === 'pendente' || i.status === 'testado' || i.status === 'pulado') && !histOf(channel, i));
    const ignored = queue.filter(i => i.status === 'ignorado').length;
    if (!toSend.length) { ui.diag('Nada pendente para enviar neste canal.', 'warn'); return; }
    const head = channel === 'publica'
      ? `PUBLICAÇÃO REAL NO RECLAME AQUI: ${toSend.length} resposta(s) ficarão PÚBLICAS.`
      : `ENVIO REAL POR E-MAIL: ${toSend.length} cliente(s) vão receber a resposta privada.`;
    const ign = ignored ? `\n${ignored} linha(s) com problema na planilha serão puladas.` : '';
    const first = toSend[0];
    const sample = `\n\nPrimeiro ticket: ID Origem ${first.idOrigem} (linha ${first.rowNumber})\n---\n${first.message.slice(0, 400)}${first.message.length > 400 ? '…' : ''}\n---`;
    if (!confirm(`${head}${ign}${sample}\n\nContinuar?`)) return;
    startRun('envio', eligibleIndexes());
  }, HOLD_MS);
};
$('send').onpointerup = $('send').onpointerleave = resetHold;

$('pause').onclick = () => {
  if (!run) return;
  run.paused = !run.paused;
  $('pause').textContent = run.paused ? 'Retomar' : 'Pausar';
  ui.diag(run.paused ? 'Pausado. A fila para depois do ticket atual.' : 'Retomado.');
};
$('stop').onclick = () => { if (run) run.abort.abort(); };

$('exportLog').onclick = () => {
  if (!logEntries.length) { ui.diag('O log está vazio.', 'warn'); return; }
  const blob = new Blob(['﻿' + C.logToCsv(logEntries)], { type: 'text/csv;charset=utf-8' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `rodbot-hugme-log-${new Date().toISOString().slice(0, 10)}.csv` });
  shadow.append(a);
  a.click();
  a.remove();
};

// Arrastar / minimizar / fechar
const panel = $('panel');
$('drag').onpointerdown = e => {
  if (e.target.closest('button')) return;
  const r = panel.getBoundingClientRect();
  const dx = e.clientX - r.left;
  const dy = e.clientY - r.top;
  const move = ev => {
    panel.style.left = `${ev.clientX - dx}px`;
    panel.style.top = `${ev.clientY - dy}px`;
    panel.style.right = 'auto';
  };
  const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
};
$('min').onclick = () => $('body').classList.toggle('hidden');
$('close').onclick = () => {
  if (run && !confirm('A fila está rodando. Fechar mesmo assim?')) return;
  if (run) run.abort.abort();
  window.__rodbotHugme = null;
  host.remove();
};

ui.renderAll();

window.__rodbotHugme = {
  version: VERSION,
  focus() { $('body').classList.remove('hidden'); },
  loadFile,
  getQueue: () => queue,
  getLog: () => logEntries.slice(),
  getChannel: () => channel,
  SELECTORS,
  core: C
};
console.log(`[RodBot RA HugMe] v${VERSION} pronto.`);

})();
