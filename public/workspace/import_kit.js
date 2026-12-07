/* Shared pro import UX kit: pure-JS OOXML .xlsx generator, smart column auto-matching,
 * school mapping memory, and bespoke staged processing loader (ST-07 & ST-10). */
var ImportKit = (function () {
  'use strict';

  const escHtml = (v) =>
    String(v == null ? '' : v).replace(/[&<>"']/g, (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );

  const escXml = (v) =>
    String(v == null ? '' : v).replace(/[&<>"']/g, (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch])
    );

  const normalizeToken = (v) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const normalizeKey = (v) => normalizeToken(v).replace(/\s+/g, '_');

  // --- CRC-32 + pure-JS OOXML .xlsx builder (ZIP method 0, zero macros, zero deps) ---
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function colLetter(idx) {
    let n = idx + 1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  function safeExportCell(value) {
    const s = String(value == null ? '' : value);
    if (/^\+51[ -]*9(?:[ -]*[0-9]){8}$/.test(s.trim())) return s;
    if (/^[\s\u0000-\u001F\uFEFF]*[=+\-@|%]/.test(s)) return `'${s}`;
    return s;
  }

  function encodeUtf8(text) {
    return new TextEncoder().encode(text);
  }

  function buildStoredZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encodeUtf8(entry.name);
      const dataBytes = entry.bytes;
      const crc = crc32(dataBytes);

      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true); // stored
      lv.setUint32(14, crc, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      local.set(nameBytes, 30);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      central.set(nameBytes, 46);

      localParts.push(local, dataBytes);
      centralParts.push(central);
      offset += local.length + dataBytes.length;
    }

    let centralSize = 0;
    for (const p of centralParts) centralSize += p.length;
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of localParts) { out.set(p, pos); pos += p.length; }
    for (const p of centralParts) { out.set(p, pos); pos += p.length; }
    out.set(eocd, pos);
    return out;
  }

  function buildXlsxBytes(sheetName, headers, rows) {
    const shared = [];
    const idxMap = new Map();
    const sIdx = (str) => {
      const existing = idxMap.get(str);
      if (existing !== undefined) return existing;
      const next = shared.length;
      shared.push(str);
      idxMap.set(str, next);
      return next;
    };

    const allRows = [headers, ...rows];
    const rowXml = [];
    for (let r = 0; r < allRows.length; r++) {
      const cells = [];
      const row = allRows[r] || [];
      for (let c = 0; c < headers.length; c++) {
        const val = r === 0 ? String(row[c] ?? '') : safeExportCell(row[c]);
        if (!val) continue;
        cells.push(`<c r="${colLetter(c)}${r + 1}" t="s"><v>${sIdx(val)}</v></c>`);
      }
      rowXml.push(`<row r="${r + 1}">${cells.join('')}</row>`);
    }

    const sstXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">` +
      shared.map((s) => `<si><t xml:space="preserve">${escXml(s)}</t></si>`).join('') +
      `</sst>`;

    const sheetXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml.join('')}</sheetData></worksheet>`;

    const wbXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets><sheet name="${escXml(sheetName || 'Datos')}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

    const wbRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
      `</Relationships>`;

    const rootRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`;

    const typesXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
      `</Types>`;

    return buildStoredZip([
      { name: '[Content_Types].xml', bytes: encodeUtf8(typesXml) },
      { name: '_rels/.rels', bytes: encodeUtf8(rootRels) },
      { name: 'xl/workbook.xml', bytes: encodeUtf8(wbXml) },
      { name: 'xl/_rels/workbook.xml.rels', bytes: encodeUtf8(wbRels) },
      { name: 'xl/sharedStrings.xml', bytes: encodeUtf8(sstXml) },
      { name: 'xl/worksheets/sheet1.xml', bytes: encodeUtf8(sheetXml) },
    ]);
  }

  function downloadXlsx(doc, fileName, sheetName, headers, rows) {
    const bytes = buildXlsxBytes(sheetName, headers, rows);
    const blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = url;
    a.download = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  // --- School-scoped mapping memory (localStorage, fail-safe) ---
  function loadSavedMapping(storageKey, availableHeaders) {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return {};
      const valid = new Set(availableHeaders || []);
      const clean = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && valid.has(v)) clean[k] = v;
      }
      return clean;
    } catch {
      return {};
    }
  }

  function saveMapping(storageKey, mapping) {
    try {
      if (!mapping || typeof mapping !== 'object') return;
      window.localStorage.setItem(storageKey, JSON.stringify(mapping));
    } catch {
      // Ignore storage quota or private mode errors
    }
  }

  // --- Smart header auto-matching (saved -> exact alias -> fuzzy keyword rules) ---
  function autoMatchHeaders(headers, fieldSpecs, savedMapping) {
    const list = Array.isArray(headers) ? headers : [];
    const prepared = list.map((raw) => ({
      raw,
      key: normalizeKey(raw),
      tokens: normalizeToken(raw),
    }));
    const used = new Set();
    const mapping = {};
    const sources = {};

    // Pass 1: saved mapping for this school (only if column still exists in file)
    if (savedMapping && typeof savedMapping === 'object') {
      for (const spec of fieldSpecs) {
        const savedCol = savedMapping[spec.key];
        if (savedCol && list.includes(savedCol) && !used.has(savedCol)) {
          mapping[spec.key] = savedCol;
          sources[spec.key] = 'saved';
          used.add(savedCol);
        }
      }
    }

    // Pass 2: exact normalized aliases
    for (const spec of fieldSpecs) {
      if (mapping[spec.key]) continue;
      const aliases = (spec.aliases || []).map(normalizeKey);
      const hit = prepared.find((h) => !used.has(h.raw) && aliases.includes(h.key));
      if (hit) {
        mapping[spec.key] = hit.raw;
        sources[spec.key] = 'auto';
        used.add(hit.raw);
      }
    }

    // Pass 3: smart keyword/pattern rules (Peruvian school / SIAGIE headers)
    for (const spec of fieldSpecs) {
      if (mapping[spec.key] || typeof spec.smartMatch !== 'function') continue;
      const hit = prepared.find((h) => !used.has(h.raw) && spec.smartMatch(h.tokens, h.key));
      if (hit) {
        mapping[spec.key] = hit.raw;
        sources[spec.key] = 'auto';
        used.add(hit.raw);
      }
    }

    return { mapping, sources };
  }

  function formatSampleHint(samplesByHeader, header) {
    if (!header || !samplesByHeader || !Array.isArray(samplesByHeader[header])) return '';
    const vals = samplesByHeader[header].filter(Boolean).slice(0, 2);
    if (!vals.length) return '';
    return `Ej. en tu archivo: ${vals.join(' · ')}`;
  }

  function createLoader(container, opts) {
    const meta = [opts.fileName, opts.rowCount ? `${opts.rowCount} filas` : ''].filter(Boolean).join(' · ');
    container.innerHTML = `<div class="ik-loader" role="status">
      <strong class="ik-loader-title">${escHtml(opts.title || 'Procesando archivo…')}</strong>
      ${meta ? `<p class="ik-loader-meta">${escHtml(meta)}</p>` : ''}
      <div class="app-loading-track" aria-hidden="true"></div>
    </div>`;
    return { stop() { container.replaceChildren(); } };
  }

  return {
    downloadXlsx,
    loadSavedMapping,
    saveMapping,
    autoMatchHeaders,
    formatSampleHint,
    createLoader,
  };
})();
