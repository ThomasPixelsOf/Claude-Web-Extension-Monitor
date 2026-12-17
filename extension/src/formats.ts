// FORMATS D'EXPORT : Markdown, texte, HTML imprimable (-> PDF), Word (.docx), JSON, Mermaid.
// Tout part du Markdown produit par exporter.ts (sous-ensemble connu : titres, paragraphes, listes, code, citations, tableaux, gras, italique, liens).
import type { ExportMsg, ExportResult } from './exporter';

// ---------------------------------------------------------------- Markdown -> blocs
export type Inline = { t: string; b?: boolean; i?: boolean; code?: boolean; href?: string };
export type Block =
  | { k: 'h'; level: number; ins: Inline[] }
  | { k: 'p'; ins: Inline[] }
  | { k: 'li'; ordered: boolean; n: number; depth: number; ins: Inline[] }
  | { k: 'code'; lang: string; text: string }
  | { k: 'quote'; ins: Inline[] }
  | { k: 'table'; rows: Inline[][][] }
  | { k: 'hr' };

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [], re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]*\]\([^)\s]+\))/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) });
    const x = m[0];
    if (m[1]) out.push({ t: x.slice(1, -1), code: true });
    else if (m[2]) out.push({ t: x.slice(2, -2), b: true });
    else if (m[3]) out.push({ t: x.slice(1, -1), i: true });
    else { const l = x.match(/^\[([^\]]*)\]\(([^)\s]+)\)$/)!; out.push({ t: l[1] || l[2]!, href: l[2]! }); }
    last = m.index + x.length;
  }
  if (last < s.length) out.push({ t: s.slice(last) });
  return out.length ? out : [{ t: '' }];
}

export function parseMd(md: string): Block[] {
  const L = md.replace(/\r/g, '').split('\n'), out: Block[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) { out.push({ k: 'p', ins: parseInline(para.join(' ')) }); para = []; } };
  for (let i = 0; i < L.length; i++) {
    const line = L[i]!;
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^```\s*([\w+-]*)\s*$/))) {
      flush(); const lang = m[1] || '', body: string[] = [];
      while (++i < L.length && !/^```\s*$/.test(L[i]!)) body.push(L[i]!);
      out.push({ k: 'code', lang, text: body.join('\n') }); continue;
    }
    if (!line.trim()) { flush(); continue; }
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) { flush(); out.push({ k: 'h', level: m[1]!.length, ins: parseInline(m[2]!) }); continue; }
    if (/^\s*---+\s*$/.test(line)) { flush(); out.push({ k: 'hr' }); continue; }
    if (/^\|.*\|\s*$/.test(line)) {
      flush(); const rows: Inline[][][] = [];
      for (; i < L.length && /^\|.*\|\s*$/.test(L[i]!); i++) {
        if (/^\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(L[i]!)) continue;
        rows.push(L[i]!.trim().slice(1, -1).split(/(?<!\\)\|/).map(c => parseInline(c.trim().replace(/\\\|/g, '|'))));
      }
      i--; out.push({ k: 'table', rows }); continue;
    }
    if ((m = line.match(/^>\s?(.*)$/))) { flush(); out.push({ k: 'quote', ins: parseInline(m[1]!) }); continue; }
    if ((m = line.match(/^(\s*)([-*]|(\d+)\.)\s+(.*)$/))) { flush(); out.push({ k: 'li', ordered: !!m[3], n: m[3] ? +m[3] : 0, depth: Math.floor(m[1]!.length / 2), ins: parseInline(m[4]!) }); continue; }
    para.push(line.trim());
  }
  flush();
  return out;
}

// ---------------------------------------------------------------- en-tete commun
const who = (r: ExportResult, m: ExportMsg) => m.role === 'user' ? 'Toi' : r.site;
const stamp = () => new Date().toLocaleString('en-GB');
const sections = (r: ExportResult) => r.msgs.map(m => ({ title: r.generic ? '' : who(r, m), blocks: parseMd(m.md) }));

// ---------------------------------------------------------------- HTML imprimable (PDF via la fenetre d'impression du navigateur)
const he = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const safeHref = (h: string) => /^(https?:|mailto:)/i.test(h) ? h : '';
const insHtml = (ins: Inline[]) => ins.map(x => {
  let s = he(x.t);
  if (x.code) s = '<code>' + s + '</code>';
  if (x.b) s = '<strong>' + s + '</strong>';
  if (x.i) s = '<em>' + s + '</em>';
  if (x.href && safeHref(x.href)) s = '<a href="' + he(x.href) + '">' + s + '</a>';
  return s;
}).join('');
function blocksHtml(B: Block[]): string {
  let h = '', open: string[] = [];
  const close = (to: number) => { while (open.length > to) h += '</' + open.pop() + '>'; };
  for (const b of B) {
    if (b.k !== 'li') close(0);
    if (b.k === 'h') h += '<h' + Math.min(6, b.level + 1) + '>' + insHtml(b.ins) + '</h' + Math.min(6, b.level + 1) + '>';
    else if (b.k === 'p') h += '<p>' + insHtml(b.ins) + '</p>';
    else if (b.k === 'quote') h += '<blockquote>' + insHtml(b.ins) + '</blockquote>';
    else if (b.k === 'hr') h += '<hr>';
    else if (b.k === 'code') h += '<pre><code>' + he(b.text) + '</code></pre>';
    else if (b.k === 'table') h += '<table>' + b.rows.map((r, i) => '<tr>' + r.map(c => (i ? '<td>' : '<th>') + insHtml(c) + (i ? '</td>' : '</th>')).join('') + '</tr>').join('') + '</table>';
    else { const tag = b.ordered ? 'ol' : 'ul'; close(b.depth + 1); if (open.length === b.depth + 1 && open[b.depth] !== tag) close(b.depth); while (open.length < b.depth + 1) { h += '<' + tag + '>'; open.push(tag); } h += '<li>' + insHtml(b.ins) + '</li>'; }      // puces puis numeros au meme niveau : nouvelle liste
  }
  close(0);
  return h;
}
export function toHtml(r: ExportResult): string {
  const css = `@page{size:A4;margin:18mm 16mm}*{box-sizing:border-box}body{font:11pt/1.5 "Segoe UI",system-ui,sans-serif;color:#1b1b1f;max-width:178mm;margin:0 auto;padding:12px;overflow-wrap:anywhere;word-break:break-word}
h1{font-size:18pt;margin:0 0 4px}.meta{color:#666;font-size:9pt;margin-bottom:14px}section{margin:0 0 14px}section>h2.who{font-size:10pt;text-transform:uppercase;letter-spacing:.06em;color:#4c6edb;border-bottom:1px solid #dde;padding-bottom:3px;margin:16px 0 6px}
h2,h3,h4,h5,h6{break-after:avoid;margin:12px 0 4px}p,li{orphans:3;widows:3}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f5f8;border:1px solid #e3e5ea;border-radius:6px;padding:8px 10px;font:9pt/1.45 Consolas,"Courier New",monospace;break-inside:avoid}
code{font-family:Consolas,"Courier New",monospace;font-size:.92em;background:#f0f1f4;padding:0 3px;border-radius:3px}pre code{background:none;padding:0}blockquote{margin:8px 0;padding:4px 12px;border-left:3px solid #c9cde0;color:#444}
table{width:100%;border-collapse:collapse;table-layout:fixed;margin:8px 0;font-size:10pt;break-inside:auto}th,td{border:1px solid #d6d9e0;padding:4px 6px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eef0f5}tr{break-inside:avoid}
a{color:#2a55c9}hr{border:0;border-top:1px solid #dde;margin:12px 0}img{max-width:100%}`;
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + he(r.title) + '</title><style>' + css + '</style></head><body><h1>' + he(r.title) + '</h1><div class="meta">' + he(r.site + (r.model ? ' · ' + r.model : '')) + ' · exported on ' + he(stamp()) + '</div>'
    + sections(r).map(s => '<section>' + (s.title ? '<h2 class="who">' + he(s.title) + '</h2>' : '') + blocksHtml(s.blocks) + '</section>').join('') + '</body></html>';
}

// ---------------------------------------------------------------- JSON
export function toJson(r: ExportResult): string {
  return JSON.stringify({ title: r.title, site: r.site, url: r.url, exported: new Date().toISOString(), messages: r.msgs.map(m => ({ role: m.role, markdown: m.md, text: m.text })) }, null, 2) + '\n';
}

// ---------------------------------------------------------------- Mermaid (diagramme de sequence : toi <-> l'IA, debut de chaque message)
export function toMermaid(r: ExportResult): string {
  const ai = r.site.replace(/[^\w ]/g, '') || 'IA', short = (s: string) => s.replace(/\s+/g, ' ').replace(/[;#:]/g, ' ').trim().slice(0, 90) + (s.length > 90 ? '…' : '');
  return 'sequenceDiagram\n  title ' + short(r.title) + '\n  participant U as Toi\n  participant A as ' + ai + '\n' + r.msgs.map(m => m.role === 'user' ? '  U->>A: ' + short(m.text) : '  A-->>U: ' + short(m.text)).join('\n') + '\n';
}

// ---------------------------------------------------------------- Word (.docx) : OOXML minimal ecrit a la main, zip sans compression
const xe = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
function docxRuns(ins: Inline[], links: string[], base: { mono?: boolean } = {}): string {
  return ins.map(x => {
    const rp = (x.b ? '<w:b/>' : '') + (x.i ? '<w:i/>' : '') + (x.code || base.mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/>' + (x.code ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF0F4"/>' : '') : '') + (x.href ? '<w:rStyle w:val="Hyperlink"/>' : '');
    const run = '<w:r>' + (rp ? '<w:rPr>' + rp + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + xe(x.t) + '</w:t></w:r>';
    if (x.href && safeHref(x.href)) { links.push(x.href); return '<w:hyperlink r:id="rLink' + links.length + '">' + run + '</w:hyperlink>'; }
    return run;
  }).join('');
}
function docxBody(r: ExportResult, links: string[]): string {
  const P = (inner: string, ppr = '') => '<w:p>' + (ppr ? '<w:pPr>' + ppr + '</w:pPr>' : '') + inner + '</w:p>';
  let x = P(docxRuns([{ t: r.title }], links), '<w:pStyle w:val="Title"/>') + P(docxRuns([{ t: r.site + (r.model ? ' · ' + r.model : '') + ' · exported on ' + stamp(), i: true }], links), '<w:spacing w:after="240"/>');
  for (const s of sections(r)) {
    if (s.title) x += P(docxRuns([{ t: s.title, b: true }], links), '<w:pStyle w:val="Who"/>');
    for (const b of s.blocks) {
      if (b.k === 'h') x += P(docxRuns(b.ins, links), '<w:pStyle w:val="Heading' + Math.min(3, b.level) + '"/>');
      else if (b.k === 'p') x += P(docxRuns(b.ins, links));
      else if (b.k === 'quote') x += P(docxRuns(b.ins, links), '<w:pStyle w:val="Quote"/>');
      else if (b.k === 'hr') x += P('', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CCCCDD"/></w:pBdr>');
      else if (b.k === 'li') x += P(docxRuns([{ t: (b.ordered ? b.n + '.' : '•') + '\t' }, ...b.ins], links), '<w:pStyle w:val="ListPara"/><w:ind w:left="' + (360 + b.depth * 360) + '" w:hanging="360"/>');
      else if (b.k === 'code') x += b.text.split('\n').map((line, i, a) => P(docxRuns([{ t: line }], links, { mono: true }), '<w:pStyle w:val="Code"/><w:keepLines/><w:spacing w:before="' + (i === 0 ? 60 : 0) + '" w:after="' + (i === a.length - 1 ? 160 : 0) + '"/>')).join('');
      else if (b.k === 'table') {
        const cols = Math.max(...b.rows.map(rw => rw.length)), w = Math.floor(9638 / cols);      // largeur utile A4 (marges 2 cm) : jamais plus large que la page
        x += '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(e => '<w:' + e + ' w:val="single" w:sz="4" w:color="D6D9E0"/>').join('') + '</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' + '<w:gridCol w:w="' + w + '"/>'.repeat(cols) + '</w:tblGrid>'
          + b.rows.map((rw, ri) => '<w:tr>' + (ri === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : '') + Array.from({ length: cols }, (_, ci) => '<w:tc><w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/>' + (ri === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF0F5"/>' : '') + '</w:tcPr>' + P(docxRuns((rw[ci] || [{ t: '' }]).map(c => ri === 0 ? { ...c, b: true } : c), links), '<w:spacing w:after="0"/>') + '</w:tc>').join('') + '</w:tr>').join('') + '</w:tbl>' + P('');
      }
    }
  }
  return x;
}
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="fr-CH"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="160"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Who"><w:name w:val="Message"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="C9D3F5"/></w:pBdr><w:spacing w:before="280"/></w:pPr><w:rPr><w:caps/><w:color w:val="4C6EDB"/><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="C9CDE0"/></w:pBdr><w:ind w:left="300"/></w:pPr><w:rPr><w:color w:val="444444"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListPara"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40"/><w:tabs><w:tab w:val="left" w:pos="360"/></w:tabs></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F4F5F8"/><w:spacing w:after="120" w:line="240" w:lineRule="auto"/><w:ind w:left="120" w:right="120"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="2A55C9"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array): number { let c = 0xFFFFFFFF; for (const x of b) c = CRC[(c ^ x) & 0xFF]! ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
/** Archive zip SANS compression (methode « store ») : suffisante et valide pour Word, LibreOffice et Google Docs. */
export function zipStore(files: [string, string][]): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const [name, text] of files) {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), nb, data); central.push(new Uint8Array(c.buffer), nb);
    off += 30 + nb.length + data.length;
  }
  const csize = central.reduce((n, p) => n + p.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
export function toDocx(r: ExportResult): Uint8Array {
  const links: string[] = [], body = docxBody(r, links);
  const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>' + body
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + links.map((h, i) => '<Relationship Id="rLink' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="' + xe(h) + '" TargetMode="External"/>').join('') + '</Relationships>';
  return zipStore([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/_rels/document.xml.rels', rels],
    ['word/document.xml', doc],
    ['word/styles.xml', STYLES],
  ]);
}
