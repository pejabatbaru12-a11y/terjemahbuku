// engine.js — TerjemahBuku versi statis: ekstraksi dokumen, terjemahan multi-jalur,
// mesin pekerjaan, dan ekspor — semuanya berjalan di peramban, tanpa server.
'use strict';

/* ============================ UTIL ============================ */

const fmtNum = new Intl.NumberFormat('id-ID');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escXml = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ============================ EKSTRAKSI DOKUMEN ============================ */
// Model keluaran: { title, format, chapters: [{ title, blocks: [{type:'h'|'p'|'q', text}] }] }
// type 'h' = judul, 'p' = paragraf, 'q' = kutipan.

const HEADING_LINE = /^(BAB|Bab|Chapter|CHAPTER|CHAPITRE|KAPITEL)\s+([IVXLCDM]+|\d+|[a-z]+)\b.{0,80}$/;
const MD_HEADING = /^#{1,4}\s+(.{1,90})$/;
const NUM_TITLE = /^(\d{1,3}|[IVXLCDM]{1,6})\.\s+[A-Z\u00C0-\u017F].{2,80}$/;

function parasToBlocks(text, { md = false } = {}) {
  const out = [];
  for (const para of String(text || '').split(/\n\s*\n/)) {
    const t = para.replace(/\s*\n\s*/g, ' ').trim();
    if (!t) continue;
    if (md) {
      const m = MD_HEADING.exec(t);
      if (m) { out.push({ type: 'h', text: m[1].replace(/[#*_`]/g, '').trim() }); continue; }
    }
    if (HEADING_LINE.test(t) || NUM_TITLE.test(t)) { out.push({ type: 'h', text: t }); continue; }
    if (/^>\s/.test(t)) { out.push({ type: 'q', text: t.replace(/^>\s?/gm, '').trim() }); continue; }
    if (/^[*_]{2,}|^[-–—*]{3,}$|^\*{3,}$/.test(t)) continue; // pemisah adegan → lewati
    out.push({ type: 'p', text: t });
  }
  return out;
}

function blocksToChapters(title, blocks, maxChars = 6000) {
  const chapters = [];
  let cur = { title: null, blocks: [] };
  let size = 0;
  const push = () => { if (cur.blocks.length) chapters.push(cur); cur = { title: null, blocks: [] }; size = 0; };
  for (const b of blocks) {
    if (b.type === 'h') {
      if (cur.blocks.length) push();
      cur.title = b.text;
      continue;
    }
    cur.blocks.push(b);
    size += b.text.length;
    if (size >= maxChars) push();
  }
  push();
  if (!chapters.length) chapters.push({ title: title, blocks: [] });
  for (let i = 0; i < chapters.length; i++) {
    if (!chapters[i].title) chapters[i].title = i === 0 ? (title || 'Bagian 1') : `Bagian ${i + 1}`;
  }
  return chapters;
}

// ---------- TXT / MD ----------
function extractTxtOrMd(name, text) {
  const md = /\.(md|markdown)$/i.test(name);
  const title = guessTitle(name, text);
  const blocks = parasToBlocks(text, { md });
  if (!blocks.length) throw new Error('Berkas teks kosong atau tidak terbaca.');
  return { title, format: md ? 'md' : 'txt', chapters: blocksToChapters(title, blocks) };
}

function guessTitle(name, text) {
  const first = String(text || '').split(/\n/).map((l) => l.trim()).find(Boolean);
  if (first && first.length <= 90 && !/[.!?]$/.test(first)) return first.replace(/^#{1,4}\s*/, '');
  return name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Buku';
}

// ---------- HTML ----------
function extractHtml(name, html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,noscript,nav,footer,header,svg').forEach((n) => n.remove());
  const title = (doc.querySelector('title')?.textContent || guessTitle(name, doc.body?.textContent)).trim().slice(0, 120);
  const blocks = [];
  const walk = (node) => {
    for (const child of node.children || []) {
      const tag = child.tagName.toLowerCase();
      if (/^(h1|h2|h3|h4|h5|h6)$/.test(tag)) {
        const t = child.textContent.replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ type: 'h', text: t.slice(0, 120) });
      } else if (tag === 'p' || tag === 'blockquote' || tag === 'li' || tag === 'dd') {
        const t = child.textContent.replace(/\s+/g, ' ').trim();
        if (t && t.length > 1) blocks.push({ type: tag === 'blockquote' ? 'q' : 'p', text: t });
      } else if (tag === 'hr') {
        continue;
      } else {
        walk(child);
      }
    }
  };
  walk(doc.body || doc.documentElement);
  if (!blocks.length) {
    return extractTxtOrMd(name, doc.body?.textContent || html);
  }
  return { title, format: 'html', chapters: blocksToChapters(title, blocks) };
}

// ---------- FB2 ----------
function extractFb2(name, xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('FB2 tidak valid (XML rusak).');
  const title = (doc.querySelector('book-title')?.textContent || guessTitle(name, '')).trim().slice(0, 120);
  const chapters = [];
  const bodies = [...doc.querySelectorAll('body')];
  for (const body of bodies) {
    for (const sec of body.querySelectorAll(':scope > section')) {
      const secTitle = sec.querySelector(':scope > title')?.textContent.replace(/\s+/g, ' ').trim() || null;
      const blocks = [];
      for (const p of sec.querySelectorAll('p')) {
        const t = p.textContent.replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ type: 'p', text: t });
      }
      if (blocks.length) chapters.push({ title: secTitle || `Bagian ${chapters.length + 1}`, blocks });
    }
    if (!sec_n(body)) {
      const blocks = [];
      for (const p of body.querySelectorAll('p')) {
        const t = p.textContent.replace(/\s+/g, ' ').trim();
        if (t) blocks.push({ type: 'p', text: t });
      }
      if (blocks.length) chapters.push({ title: title, blocks });
    }
    function sec_n(b) { return b.querySelectorAll(':scope > section').length > 0; }
  }
  if (!chapters.length) throw new Error('FB2 tidak memiliki isi teks.');
  return { title, format: 'fb2', chapters };
}

// ---------- EPUB ----------
async function extractEpub(name, buf) {
  const zip = await JSZip.loadAsync(buf);
  const containerXml = await zip.file('META-INF/container.xml')?.async('string');
  if (!containerXml) throw new Error('EPUB tidak valid (container.xml hilang).');
  const container = new DOMParser().parseFromString(containerXml, 'application/xml');
  const opfPath = container.querySelector('rootfile')?.getAttribute('full-path');
  if (!opfPath) throw new Error('EPUB tidak valid (rootfile hilang).');
  const opfDir = opfPath.includes('/') ? opfPath.replace(/\/[^/]+$/, '/') : '';
  const opf = new DOMParser().parseFromString(await zip.file(opfPath).async('string'), 'application/xml');
  const title = (opf.querySelector('title')?.textContent || guessTitle(name, '')).trim().slice(0, 120);

  const manifest = new Map();
  for (const item of opf.querySelectorAll('manifest > item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href') || '';
    manifest.set(id, {
      href: opfDir + href,
      mediaType: item.getAttribute('media-type') || '',
      properties: item.getAttribute('properties') || '',
    });
  }
  const spineIds = [...opf.querySelectorAll('spine > itemref')].map((r) => r.getAttribute('idref')).filter(Boolean);
  const docs = [];
  const seen = new Set();
  for (const id of spineIds) {
    const it = manifest.get(id);
    if (!it || !/x?html/.test(it.mediaType) || !/\.x?html?$/i.test(it.href)) continue;
    if (seen.has(it.href)) continue;
    seen.add(it.href);
    const f = zip.file(it.href);
    if (!f) continue;
    docs.push(f);
  }
  if (!docs.length) {
    for (const f of Object.keys(zip.files)) {
      if (/\.x?html?$/i.test(f) && !/^META-INF/i.test(f)) docs.push(zip.file(f));
    }
  }
  if (!docs.length) throw new Error('EPUB tidak berisi dokumen isi.');

  const chapters = [];
  for (const f of docs) {
    const raw = await f.async('string');
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    doc.querySelectorAll('script,style,nav[epub\\:type],svg').forEach((n) => n.remove());
    let blocks = [];
    let docTitle = null;
    const walk = (node) => {
      for (const child of node.children || []) {
        const tag = child.tagName.toLowerCase();
        if (/^h[1-6]$/.test(tag)) {
          const t = child.textContent.replace(/\s+/g, ' ').trim();
          if (t) { docTitle = docTitle || t; blocks.push({ type: 'h', text: t.slice(0, 120) }); }
        } else if (tag === 'p' || tag === 'blockquote' || tag === 'li') {
          const t = child.textContent.replace(/\s+/g, ' ').trim();
          if (t && t.length > 1) blocks.push({ type: tag === 'blockquote' ? 'q' : 'p', text: t });
        } else if (tag !== 'hr' && !/^(table|figure|img|aside)$/.test(tag)) {
          walk(child);
        }
      }
    };
    walk(doc.body || doc.documentElement);
    // buang blok 'p' yang menumpuk di dalam li (sudah terbaca sebagai li)
    if (!blocks.length) continue;
    for (const ch of blocksToChapters(docTitle || f.name.split('/').pop().replace(/\.x?html?$/i, ''), blocks)) {
      chapters.push(ch);
    }
  }
  if (!chapters.length) throw new Error('EPUB terbaca tetapi tidak memiliki teks.');
  return { title, format: 'epub', chapters };
}

// ---------- DOCX ----------
async function extractDocx(name, buf) {
  const zip = await JSZip.loadAsync(buf);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('DOCX tidak valid (document.xml hilang).');
  const xml = await docFile.async('string');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const title = guessTitle(name, '');
  const blocks = [];
  const paragraphs = doc.getElementsByTagName('w:p');
  for (const p of paragraphs) {
    const style = p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') || '';
    const text = [...p.getElementsByTagName('w:t')].map((t) => t.textContent).join('');
    const t = text.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (/^[Hh]eading/i.test(style) || /^(Heading\d|Judul\d)$/i.test(style) || /^T\u00edtulo\d$/i.test(style)) {
      blocks.push({ type: 'h', text: t.slice(0, 120) });
    } else if (style === 'Quote' || style === 'Kutipan') {
      blocks.push({ type: 'q', text: t });
    } else {
      blocks.push({ type: 'p', text: t });
    }
  }
  if (!blocks.length) throw new Error('DOCX terbaca tetapi tidak memiliki teks.');
  return { title, format: 'docx', chapters: blocksToChapters(title, blocks) };
}

// ---------- PDF ----------
async function extractPdf(name, buf) {
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const pages = pdf.numPages;
  if (!pages) throw new Error('PDF tidak memiliki halaman.');
  const blocks = [];
  let pageHeads = [];
  for (let p = 1; p <= pages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    // kelompokkan item per baris berdasar posisi-y
    const lines = [];
    for (const item of tc.items) {
      if (!item.str || !item.str.trim()) continue;
      const y = Math.round(item.transform[5]);
      const line = lines.find((l) => Math.abs(l.y - y) <= 2);
      if (line) { line.parts.push(item.str); line.w = Math.max(line.w, item.height || 10); }
      else lines.push({ y, parts: [item.str], w: item.height || 10 });
    }
    lines.sort((a, b) => b.y - a.y);
    // gabungkan baris berjarak rapat menjadi satu paragraf
    let para = [];
    let prevY = null;
    const flush = () => { const t = para.join(' ').replace(/\s+/g, ' ').trim(); if (t) blocks.push({ type: 'p', text: t }); para = []; };
    for (const l of lines) {
      if (prevY != null && Math.abs(prevY - l.y) > l.w * 2.2) flush();
      para.push(l.parts.join(''));
      prevY = l.y;
    }
    flush();
    if (p % 16 === 0) await new Promise((r) => setTimeout(r, 0)); // beri napas UI
  }
  if (!blocks.length) throw new Error('PDF terbaca tetapi tidak mengandung teks (kemungkinan hasil pindai/gambar).');
  // bab = kelompok halaman; sebar blok secara proporsional terhadap jumlahnya
  const title = guessTitle(name, '');
  const targetChapCount = Math.min(24, Math.max(1, Math.ceil(pages / 12)));
  const perChapter = Math.ceil(blocks.length / targetChapCount);
  const chapters = [];
  for (let i = 0; i < blocks.length; i += perChapter) {
    const group = blocks.slice(i, i + perChapter);
    chapters.push({ title: `Bagian ${chapters.length + 1}`, blocks: group });
  }
  return { title, format: 'pdf', chapters, pages };
}

/** Ekstraksi utama dari File → model dokumen. */
async function extractDocument(file) {
  const name = file.name;
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'txt') return extractTxtOrMd(name, await file.text());
  if (ext === 'md' || ext === 'markdown') return extractTxtOrMd(name, await file.text());
  if (ext === 'html' || ext === 'htm' || ext === 'xhtml') return extractHtml(name, await file.text());
  if (ext === 'fb2' || ext === 'xml') return extractFb2(name, await file.text());
  if (ext === 'epub') return extractEpub(name, await file.arrayBuffer());
  if (ext === 'docx') return extractDocx(name, await file.arrayBuffer());
  if (ext === 'pdf') return extractPdf(name, await file.arrayBuffer());
  throw new Error(`Format .${ext} belum didukung. Gunakan: epub, docx, pdf, txt, md, html, fb2.`);
}

/* ============================ CHUNKER ============================ */

function splitLongParagraph(text, max) {
  const sentences = text.split(/(?<=[.!?…]["”’)]?)\s+/);
  const parts = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length > max && cur) { parts.push(cur.trim()); cur = s; }
    else cur = cur ? cur + ' ' + s : s;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.filter(Boolean);
}

function buildChunks(chapters, chunkChars) {
  const chunks = [];
  for (let c = 0; c < chapters.length; c++) {
    const ch = chapters[c];
    let group = [];
    let size = 0;
    const push = () => {
      if (!group.length) return;
      chunks.push({
        i: chunks.length, chapterIdx: c, chapterTitle: ch.title,
        blocks: group, orig: group.map((b) => b.text).join('\n\n'),
        trans: null, status: 'pending',
      });
      group = []; size = 0;
    };
    for (const b of ch.blocks) {
      if (size + b.text.length + 2 > chunkChars && group.length) push();
      if (b.text.length > chunkChars) {
        for (const part of splitLongParagraph(b.text, chunkChars)) {
          group.push({ type: b.type, text: part });
          if (group.map((x) => x.text.length).reduce((a, x) => a + x, 0) >= chunkChars) push();
        }
        continue;
      }
      group.push(b);
      size += b.text.length + 2;
    }
    push();
  }
  return chunks;
}

/* ============================ TERJEMAHAN (4 JALUR, TANPA KUNCI) ============================ */

const splitParas = (s) => String(s || '').split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const hasLetters = (s) => /\p{L}/u.test(String(s || ''));

function parseSingle(d) {
  if (!Array.isArray(d?.[0])) throw new Error('format respons tidak dikenal');
  const out = d[0].map((s) => (Array.isArray(s) && typeof s[0] === 'string' ? s[0] : '')).join('');
  if (!out.trim()) throw new Error('respons kosong');
  return out;
}
function parseDictT(d) {
  if (!Array.isArray(d) || !d.length) throw new Error('format respons tidak dikenal');
  let parts = null;
  if (typeof d[0] === 'string') parts = d;
  else if (Array.isArray(d[0])) parts = d.map((x) => (Array.isArray(x[0]) ? x[0][0] : x[0]));
  if (!parts || !parts.every((p) => typeof p === 'string' && p)) throw new Error('format respons tidak dikenal');
  const out = parts.join('');
  if (!out.trim()) throw new Error('respons kosong');
  return out;
}

class RateLimitError extends Error {}
async function httpFetch(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(25000) });
  if (res.status === 429 || res.status === 403) throw new RateLimitError(`HTTP ${res.status}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

const ROUTES = [
  {
    id: 'gtx', label: 'Google · jalur utama', maxWhole: 4500,
    async translate(text) {
      const body = new URLSearchParams({ q: text, sl: 'auto', tl: 'id', client: 'gtx', dt: 't' });
      const res = await httpFetch('https://translate.googleapis.com/translate_a/single', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
      });
      return parseSingle(await res.json());
    },
  },
  {
    id: 'gtxget', label: 'Google · jalur cadangan', maxWhole: 1200,
    async translate(text) {
      const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=id&dt=t&q=' + encodeURIComponent(text);
      const res = await httpFetch(u);
      return parseSingle(await res.json());
    },
  },
  {
    id: 'c5single', label: 'Google · cadangan 1', maxWhole: 1200,
    async translate(text) {
      const u = 'https://clients5.google.com/translate_a/single?client=gtx&sl=auto&tl=id&dt=t&q=' + encodeURIComponent(text);
      const res = await httpFetch(u);
      return parseSingle(await res.json());
    },
  },
  {
    id: 'dict', label: 'Google · cadangan 2', maxWhole: 1200,
    async translate(text) {
      const u = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=id&q=' + encodeURIComponent(text);
      const res = await httpFetch(u);
      return parseDictT(await res.json());
    },
  },
];

const routeStates = new Map(ROUTES.map((r) => [r.id, { ok: null, latencyMs: null, lastError: null, cooldownUntil: 0, consecFail: 0, checkedAt: 0 }]));

const GLOBAL_MIN_MS = 250;
let globalFactor = 1;
let globalSlowUntil = 0;
let lastStart = 0;
let gate = Promise.resolve();
async function acquire() {
  const prev = gate;
  let release;
  gate = new Promise((r) => { release = r; });
  await prev;
  const wait = lastStart + GLOBAL_MIN_MS * globalFactor - Date.now();
  if (wait > 0) await sleep(wait);
  lastStart = Date.now();
  release();
}

function recordFailure(id, e) {
  const st = routeStates.get(id);
  st.consecFail++; st.ok = false; st.lastError = String(e.message || e).slice(0, 140); st.checkedAt = Date.now();
  if (e instanceof RateLimitError) {
    st.cooldownUntil = Date.now() + Math.min(5 * 60_000, 30_000 * 2 ** Math.min(4, st.consecFail - 1));
    globalFactor = Math.min(4, globalFactor * 1.5);
    globalSlowUntil = Date.now() + 60_000;
  } else {
    st.cooldownUntil = Date.now() + Math.min(60_000, 10_000 * st.consecFail);
  }
}
function recordSuccess(id, latencyMs) {
  const st = routeStates.get(id);
  st.ok = true; st.consecFail = 0; st.cooldownUntil = 0; st.lastError = null; st.latencyMs = latencyMs; st.checkedAt = Date.now();
}
function orderedRoutes() {
  const now = Date.now();
  return ROUTES.map((ep, idx) => {
    const st = routeStates.get(ep.id);
    const cooling = st.cooldownUntil > now;
    const rank = st.ok === true && !cooling ? 0 : (st.ok === null && !cooling ? 1 : (cooling ? 3 : 2));
    return { ep, idx, rank };
  }).sort((a, b) => a.rank - b.rank || a.idx - b.idx).map((s) => s.ep);
}

function groupParas(text, max) {
  const paras = splitParas(text);
  const groups = [];
  let cur = '';
  for (const p of paras) {
    if (p.length > max) {
      if (cur) { groups.push(cur); cur = ''; }
      for (const part of splitLongParagraph(p, max)) groups.push(part);
    } else if (!cur) cur = p;
    else if ((cur + '\n\n' + p).length <= max) cur += '\n\n' + p;
    else { groups.push(cur); cur = p; }
  }
  if (cur) groups.push(cur);
  return groups.length ? groups : [text];
}

async function routeTranslateWhole(route, text) {
  if (text.length <= route.maxWhole) return route.translate(text);
  const groups = groupParas(text, route.maxWhole);
  const out = [];
  for (const g of groups) out.push(await route.translate(g));
  return out.join('\n\n');
}

async function routeTranslateVerified(route, text) {
  const inParas = splitParas(text);
  const direct = await routeTranslateWhole(route, text);
  const outParas = splitParas(direct);
  if (inParas.length > 1 && outParas.length !== inParas.length) {
    const fixed = [];
    for (const p of inParas) fixed.push(await routeTranslateWhole(route, p));
    return fixed.join('\n\n');
  }
  if (outParas.length === inParas.length) {
    for (let i = 0; i < inParas.length; i++) {
      if (norm(outParas[i]) === norm(inParas[i]) && hasLetters(inParas[i])) {
        try { outParas[i] = (await routeTranslateWhole(route, inParas[i])).trim(); } catch { /* pertahankan */ }
      }
    }
    return outParas.join('\n\n');
  }
  return direct;
}

/** Terjemahkan satu potongan teks — berpindah jalur otomatis bila satu jalur gagal. */
async function webTranslate(text) {
  const src = String(text || '').trim();
  if (!src) return src;
  const errors = [];
  for (let round = 0; round < 3; round++) {
    for (const route of orderedRoutes()) {
      const st = routeStates.get(route.id);
      if (round < 2 && st.cooldownUntil > Date.now()) continue;
      const t0 = Date.now();
      try {
        await acquire();
        const out = await routeTranslateVerified(route, src);
        recordSuccess(route.id, Date.now() - t0);
        return out.trim();
      } catch (e) {
        recordFailure(route.id, e);
        errors.push(`${route.id}: ${String(e.message || e).slice(0, 60)}`);
      }
    }
    if (round < 2) await sleep(800 * (round + 1));
  }
  throw new Error(`Semua jalur gagal. ${errors.slice(0, 3).join(' | ')}`);
}

/** Uji semua jalur dengan teks kecil (dipakai indikator status). */
async function probeRoutes() {
  for (const route of ROUTES) {
    const t0 = Date.now();
    try {
      await acquire();
      const out = await route.translate('tes');
      if (!out || !out.trim()) throw new Error('respons kosong');
      recordSuccess(route.id, Date.now() - t0);
    } catch (e) {
      recordFailure(route.id, e);
    }
  }
  return ROUTES.map((r) => ({ id: r.id, label: r.label, ...pick(routeStates.get(r.id), ['ok', 'latencyMs', 'lastError']), cooling: routeStates.get(r.id).cooldownUntil > Date.now() }));
}
setInterval(() => { if (Date.now() > globalSlowUntil) globalFactor = Math.max(1, globalFactor / 1.5); }, 30_000);
function pick(o, keys) { const out = {}; for (const k of keys) out[k] = o[k]; return out; }

/* ============================ GLOSARIUM ============================ */

function compileGlossary(raw) {
  const rules = [];
  for (const line of String(raw || '').split(/\n+/)) {
    const t = line.trim();
    if (!t) continue;
    const arrow = /^(.+?)\s*(?:→|->|=)\s*(.+)$/.exec(t);
    if (arrow && arrow[1].trim() && arrow[2].trim()) {
      rules.push({ from: arrow[1].trim().replace(/^['"]|['"]$/g, ''), to: arrow[2].trim().replace(/^['"]|['"]$/g, '') });
      continue;
    }
    const keep = /^nama\s+['"]?([^'"]+)['"]?\s+(?:jangan|tidak)\s+diterjemahkan/i.exec(t);
    if (keep) rules.push({ from: keep[1].trim(), to: keep[1].trim() });
  }
  return rules;
}
function applyGlossary(text, rules) {
  let out = text;
  for (const r of rules) {
    if (!r.from || !r.to) continue;
    try { out = out.replace(new RegExp(`\\b${r.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), r.to); } catch { /* pola rusak → lewati */ }
  }
  return out;
}

/* ============================ PENYIMPANAN (IndexedDB) ============================ */

const DB_NAME = 'terjemahbuku-static';
const STORE = 'jobs';

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function dbPut(job) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(job); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function dbAll() { const db = await idb(); return new Promise((res, rej) => { const req = db.transaction(STORE).objectStore(STORE).getAll(); req.onsuccess = () => res(req.result || []); req.onerror = () => rej(req.error); }); }
async function dbGet(id) { const db = await idb(); return new Promise((res, rej) => { const req = db.transaction(STORE).objectStore(STORE).get(id); req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); }); }
async function dbDel(id) { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(id); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }

/* ============================ EKSPOR ============================ */

function doneBlocks(chunk) {
  // terjemahan per blok: cocokkan jumlah paragraf, selain itu pakai teks datar
  const origParas = splitParas(chunk.orig);
  const transParas = chunk.trans ? splitParas(chunk.trans) : [];
  const useTrans = chunk.trans && transParas.length === origParas.length;
  return chunk.blocks.map((b, i) => ({
    type: b.type,
    orig: b.text,
    trans: useTrans ? transParas[i] : (i === 0 ? chunk.trans : b.text),
  }));
}

function exportTxt(job, bilingual) {
  const lines = [job.titleIndo || job.title, '', ''];
  for (const c of job.chunks) {
    if (c.status !== 'done') continue;
    const chTitle = chapTitle(job, c.chapterIdx);
    if (chTitle) lines.push(chTitle.toUpperCase(), '');
    for (const b of doneBlocks(c)) {
      lines.push(b.type === 'h' ? b.trans.toUpperCase() : b.trans, '');
      if (bilingual) lines.push(b.orig, '');
    }
    lines.push('');
  }
  return { data: new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }), ext: 'txt' };
}

function exportHtml(job, bilingual) {
  const parts = [`<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>${escHtml(job.titleIndo || job.title)}</title>`,
    `<style>body{font-family:Georgia,serif;max-width:720px;margin:40px auto;padding:0 20px;line-height:1.75;color:#2b2118}h1{text-align:center;color:#b4530a}h2{margin-top:2.2em;color:#8a5316}blockquote{border-left:3px solid #e0cfae;margin:1em 0;padding:.2em 1em;color:#6b5a48}.orig{color:#9b8b78;font-size:.92em;margin:.2em 0 1em}</style>`,
    `</head><body><h1>${escHtml(job.titleIndo || job.title)}</h1>`];
  for (const c of job.chunks) {
    if (c.status !== 'done') continue;
    const chTitle = chapTitle(job, c.chapterIdx);
    if (chTitle) parts.push(`<h2>${escHtml(chTitle)}</h2>`);
    for (const b of doneBlocks(c)) {
      const tag = b.type === 'h' ? '<h3>' : b.type === 'q' ? '<blockquote>' : '<p>';
      const close = b.type === 'h' ? '</h3>' : b.type === 'q' ? '</blockquote>' : '</p>';
      parts.push(`${tag}${escHtml(b.trans)}${close}`);
      if (bilingual) parts.push(`<p class="orig">${escHtml(b.orig)}</p>`);
    }
  }
  parts.push('</body></html>');
  return { data: new Blob([parts.join('\n')], { type: 'text/html;charset=utf-8' }), ext: 'html' };
}

async function exportEpub(job, bilingual) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
  const title = job.titleIndo || job.title;
  const chapters = job.chunks.filter((c) => c.status === 'done');
  const xhtmlFiles = [];
  chapters.forEach((c, n) => {
    const ch = job.chapters[c.chapterIdx];
    const body = [];
    if (n === 0 || chapters[n - 1]?.chapterIdx !== c.chapterIdx) body.push(`<h1>${escXml(ch.titleIndo || ch.title)}</h1>`);
    for (const b of doneBlocks(c)) {
      const cls = b.type === 'h' ? ' class="h"' : '';
      const tag = b.type === 'q' ? 'blockquote' : 'p';
      body.push(`<${tag}${cls}>${escXml(b.trans)}</${tag}>`);
      if (bilingual) body.push(`<p class="orig">${escXml(b.orig)}</p>`);
    }
    const file = `ch${n}.xhtml`;
    xhtmlFiles.push(file);
    zip.file('OEBPS/' + file, `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escXml(title)} — ${escXml(ch.titleIndo || ch.title)}</title><link rel="stylesheet" href="style.css" type="text/css"/></head><body>${body.join('\n')}</body></html>`);
  });
  zip.file('OEBPS/style.css', `body{font-family:Georgia,serif;line-height:1.7;color:#2b2118;margin:1em}h1{color:#8a5316;font-size:1.5em;text-align:center}p.h,h1{page-break-before:always}.orig{color:#9b8b78;font-size:.9em}blockquote{border-left:3px solid #e0cfae;margin:1em;padding-left:1em;color:#6b5a48}`);
  const manifest = xhtmlFiles.map((f) => `<item id="${f.replace(/\..+/, '')}" href="${f}" media-type="application/xhtml+xml"/>`).join('');
  const spine = xhtmlFiles.map((f) => `<itemref idref="${f.replace(/\..+/, '')}"/>`).join('');
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escXml(title)}</dc:title><dc:language>id</dc:language><dc:identifier id="bookid">urn:uuid:${job.id}</dc:identifier><dc:creator>TerjemahBuku</dc:creator></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/>${manifest}</manifest><spine>${spine}</spine></package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Daftar Isi</title></head><body><nav epub:type="toc"><h1>Daftar Isi</h1><ol>${chapters.filter((c, n, a) => n === 0 || a[n - 1].chapterIdx !== c.chapterIdx).map((c) => `<li><a href="ch${chapters.indexOf(c)}.xhtml">${escXml(chapTitle(job, c.chapterIdx))}</a></li>`).join('')}</ol></nav></body></html>`);
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE' });
  return { data: blob, ext: 'epub' };
}

async function exportDocx(job, bilingual) {
  const zip = new JSZip();
  const title = job.titleIndo || job.title;
  const p = (text, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${escXml(text)}</w:t></w:r></w:p>`;
  let body = `<w:body>${p(title, 'Title')}`;
  const chapters = job.chunks.filter((c) => c.status === 'done');
  chapters.forEach((c, n) => {
    if (n === 0 || chapters[n - 1]?.chapterIdx !== c.chapterIdx) body += p(chapTitle(job, c.chapterIdx), 'Heading1');
    for (const b of doneBlocks(c)) {
      body += p(b.trans, b.type === 'q' ? 'Quote' : b.type === 'h' ? 'Heading2' : null);
      if (bilingual) body += p(b.orig, 'Orig');
    }
  });
  body += `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body>`;
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:jc w:val="Center"/><w:spacing w:after="400"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/><w:color w:val="B4530A"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:keepNext/><w:spacing w:before="360" w:after="160"/><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="8A5316"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="8A5316"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:ind w:left="567"/><w:rPr><w:i/><w:color w:val="6B5A48"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Orig"><w:name w:val="Orig"/><w:rPr><w:color w:val="9B8B78"/><w:sz w:val="19"/></w:rPr></w:style></w:styles>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${body}</w:document>`);
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  return { data: blob, ext: 'docx' };
}

async function exportPdf(job, bilingual) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 25;
  const maxW = W - M * 2;
  let y = 0;
  const title = job.titleIndo || job.title;
  const done = job.chunks.filter((c) => c.status === 'done');
  const chapters = job.chapters;
  const chapterList = [];
  for (let i = 0; i < chapters.length; i++) if (done.some((c) => c.chapterIdx === i)) chapterList.push(i);

  const newPage = () => { doc.addPage(); y = M; };
  const write = (text, { size = 11, style = 'normal', color = [43, 33, 24], gap = 2.2, indent = 0 } = {}) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, maxW - indent);
    const lh = size * 0.52;
    for (const line of lines) {
      if (y + lh > H - 20) newPage();
      doc.text(line, M + indent, y);
      y += lh;
    }
    y += gap;
  };
  // halaman judul
  y = 90;
  write(title, { size: 24, style: 'bold', color: [180, 83, 10], gap: 4 });
  y += 6;
  write('Terjemahan Bahasa Indonesia', { size: 13, style: 'italic', color: [139, 90, 22], gap: 2 });
  write(`Diterjemahkan dengan TerjemahBuku — ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`, { size: 9, color: [155, 139, 120], gap: 2 });
  // daftar isi
  newPage();
  write('Daftar Isi', { size: 17, style: 'bold', color: [138, 83, 22], gap: 5 });
  for (const ci of chapterList) write(chapters[ci].titleIndo || chapters[ci].title, { size: 10.5, gap: 1.6, indent: 3 });
  // isi
  newPage();
  let lastChap = -1;
  for (const c of done) {
    if (c.chapterIdx !== lastChap) {
      if (lastChap !== -1) newPage();
      write(chapTitle(job, c.chapterIdx), { size: 15, style: 'bold', color: [138, 83, 22], gap: 4 });
      lastChap = c.chapterIdx;
    }
    for (const b of doneBlocks(c)) {
      write(b.trans, b.type === 'h' ? { size: 12.5, style: 'bold', color: [110, 66, 15], gap: 2.4 }
        : b.type === 'q' ? { size: 10.5, style: 'italic', color: [107, 90, 72], indent: 6, gap: 2.4 }
        : { size: 11, gap: 2.6 });
      if (bilingual) write(b.orig, { size: 9, color: [155, 139, 120], gap: 2.6 });
    }
  }
  // nomor halaman
  const total = doc.getNumberOfPages();
  for (let p = 2; p <= total; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(155, 139, 120);
    doc.text(String(p), W / 2, H - 12, { align: 'center' });
  }
  const blob = doc.output('blob');
  return { data: blob, ext: 'pdf' };
}

function chapTitle(job, idx) {
  const ch = job.chapters?.[idx];
  return (ch && (ch.titleIndo || ch.title)) || '';
}
const EXPORTERS = { txt: exportTxt, html: exportHtml, epub: exportEpub, docx: exportDocx, pdf: exportPdf };

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
