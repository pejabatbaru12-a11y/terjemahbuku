// extract.js — ekstraksi teks & STRUKTUR BUKU dari berbagai format
// Setiap bab dipecah menjadi "blok" (judul, paragraf, kutipan, butir daftar,
// pemisah adegan, gambar) supaya hasil terjemahan bisa disusun kembali
// mengikuti tata letak buku aslinya.
import path from 'node:path';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import './pdfdom.js'; // polyfill DOMMatrix/ImageData/Path2D — WAJIB sebelum pdf-parse
import { PDFParse } from 'pdf-parse';

export const SUPPORTED_FORMATS = [
  { ext: 'epub', label: 'EPUB', desc: 'Buku digital (e-book)' },
  { ext: 'docx', label: 'DOCX', desc: 'Microsoft Word' },
  { ext: 'pdf', label: 'PDF', desc: 'Dokumen portabel' },
  { ext: 'txt', label: 'TXT', desc: 'Teks biasa' },
  { ext: 'md', label: 'MD', desc: 'Markdown' },
  { ext: 'html', label: 'HTML', desc: 'Halaman web' },
  { ext: 'fb2', label: 'FB2', desc: 'FictionBook' },
];

export class UnsupportedFormatError extends Error {
  constructor(msg) { super(msg); this.name = 'UnsupportedFormatError'; }
}

// ---------- util ----------

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0', semi: ';',
  hellip: '\u2026', mdash: '\u2014', ndash: '\u2013', lsquo: '\u2018', rsquo: '\u2019',
  ldquo: '\u201C', rdquo: '\u201D', laquo: '\u00AB', raquo: '\u00BB', bull: '\u2022',
  dagger: '\u2020', permil: '\u2030', lsaquo: '\u2039', rsaquo: '\u203A', euro: '\u20AC',
  pound: '\u00A3', yen: '\u00A5', cent: '\u00A2', copy: '\u00A9', reg: '\u00AE',
  trade: '\u2122', deg: '\u00B0', plusmn: '\u00B1', times: '\u00D7', divide: '\u00F7',
  frac12: '\u00BD', frac14: '\u00BC', sup2: '\u00B2', sup3: '\u00B3', micro: '\u00B5',
  middot: '\u00B7', iexcl: '\u00A1', iquest: '\u00BF', sect: '\u00A7', para: '\u00B6',
};

export function decodeEntities(s) {
  if (!s) return s;
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, g) => {
    if (g[0] === '#') {
      const code = g[1] === 'x' || g[1] === 'X' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    const v = ENTITIES[g.toLowerCase()];
    return v !== undefined ? v : m;
  });
}

export function stripTags(html) {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|li|blockquote|tr|section|article|figcaption|pre|table|ul|ol|dl|dt|dd)>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
  ).replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').trim();
}

function cleanTitle(s, max = 90) {
  if (!s) return null;
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? t.slice(0, max - 1) + '\u2026' : t;
}

function extOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

export function fileNameToTitle(name) {
  const base = path.basename(name || '', path.extname(name || ''));
  const cleaned = base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || 'Buku Tanpa Judul';
}

function decodeTextBuffer(buffer) {
  let text = buffer.toString('utf8');
  const bad = (text.match(/\uFFFD/g) || []).length;
  if (bad > 0 && bad / Math.max(1, text.length) > 0.001) {
    text = buffer.toString('latin1');
  }
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

// ---------- parser blok HTML/XHTML (peka tata letak) ----------

const TAG_RE = /<(\/?)([a-zA-Z0-9]+)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
const TEXTUAL = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'figcaption', 'pre', 'td', 'dd', 'dt']);

function attrOf(attrs, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = re.exec(attrs || '');
  if (!m) return null;
  return decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
}

/** Ambil isi tag hingga penutup yang cocok (non-greedy, toleran tanpa penutup). */
function takeInner(src, from, tag) {
  const rest = src.slice(from);
  const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
  const cm = closeRe.exec(rest);
  if (!cm) return { inner: rest.slice(0, 20000), end: src.length };
  return { inner: rest.slice(0, cm.index), end: from + cm.index + cm[0].length };
}

/** Deteksi penekanan blok penuh (miring) — mis. epigraf, dedikasi, kutipan surat. */
function detectEmph(inner) {
  const total = stripTags(inner).length;
  if (!total) return null;
  let emLen = 0;
  const re = /<(i|em)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(inner))) emLen += stripTags(m[2]).length;
  if (emLen / total >= 0.85) return 'italic';
  let bLen = 0;
  const reB = /<(b|strong)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  while ((m = reB.exec(inner))) bLen += stripTags(m[2]).length;
  return bLen / total >= 0.9 ? 'bold' : null;
}

/** Teks blok: <br> menjadi pemenggalan baris (puisi), tag lain dibuang. */
function innerToText(inner) {
  let t = inner
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  t = decodeEntities(t);
  // rapikan spasi per baris, pertahankan \n tunggal (baris puisi)
  t = t.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n');
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

/** Ekstrak <img> yang menempel di dalam sebuah blok teks. */
function inlineImgs(inner) {
  const out = [];
  const re = /<img\b[^>]*>/gi;
  let m;
  while ((m = re.exec(inner))) {
    const src = attrOf(m[0], 'src') || attrOf(m[0], 'data-src');
    if (src) out.push({ src, alt: attrOf(m[0], 'alt') });
  }
  return out;
}

/**
 * Parse HTML/XHTML menjadi daftar blok terstruktur.
 * tag: h1..h6 | p | quote | li | hr | img | figcaption
 */
export function parseBlocks(html) {
  let src = String(html || '');
  src = src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|svg|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, c) => c);

  const blocks = [];
  const listStack = []; // {type:'ul'|'ol', start}
  let quoteDepth = 0;
  const re = new RegExp(TAG_RE.source, 'g');
  let m;

  const pushTextBlock = (tag, inner, extra = {}) => {
    const text = innerToText(inner);
    if (!text) {
      for (const im of inlineImgs(inner)) blocks.push({ tag: 'img', src: im.src, alt: im.alt, emph: null });
      return;
    }
    const imgs = inlineImgs(inner);
    // gambar yang muncul sebelum mayoritas teks → letakkan di depan
    const firstTextAt = inner.search(/\S/);
    const firstImgAt = inner.search(/<img\b/i);
    const imgsFirst = firstImgAt !== -1 && firstImgAt < Math.max(0, firstTextAt);
    const emitImgs = (pos) => {
      for (const im of imgs) blocks.push({ tag: 'img', src: im.src, alt: im.alt, emph: null, ...pos });
    };
    if (imgsFirst) emitImgs({});
    const base = { tag, text, emph: detectEmph(inner), ...extra };
    blocks.push(base);
    if (!imgsFirst) emitImgs({});
  };

  while ((m = re.exec(src))) {
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = m[3] || '';

    if (tag === 'ul' || tag === 'ol') {
      if (closing) listStack.pop();
      else {
        const startRaw = attrOf(attrs, 'start');
        listStack.push({ type: tag, start: startRaw ? parseInt(startRaw, 10) : null });
      }
      continue;
    }
    if (tag === 'blockquote' || tag === 'epigraph' || tag === 'cite') {
      quoteDepth += closing ? -1 : 1;
      if (quoteDepth < 0) quoteDepth = 0;
      continue;
    }
    if (closing) continue;
    if (tag === 'hr') { blocks.push({ tag: 'hr' }); continue; }
    if (tag === 'img') {
      const s = attrOf(attrs, 'src') || attrOf(attrs, 'data-src');
      if (s) blocks.push({ tag: 'img', src: s, alt: attrOf(attrs, 'alt'), emph: null });
      continue;
    }
    if (!TEXTUAL.has(tag)) continue;

    const { inner, end } = takeInner(src, re.lastIndex, tag);
    re.lastIndex = end;

    if (tag === 'li') {
      const ctx = listStack[listStack.length - 1] || { type: 'ul', start: null };
      pushTextBlock('li', inner, { list: ctx.type, olStart: ctx.type === 'ol' ? (ctx.start ?? null) : null });
    } else if (tag === 'figcaption') {
      pushTextBlock('figcaption', inner);
    } else if (tag === 'pre') {
      // blok pra-format: pertahankan pemenggalan baris
      const text = decodeEntities(inner.replace(/<[^>]+>/g, '')).replace(/[ \t]+$/gm, '').trim();
      if (text) blocks.push({ tag: 'p', text, emph: null, mono: true });
    } else if (/^h[1-6]$/.test(tag)) {
      pushTextBlock(tag, inner);
    } else {
      // p / td / dd / dt → paragraf; di dalam blockquote → kutipan
      pushTextBlock(quoteDepth > 0 ? 'quote' : 'p', inner);
    }
  }

  // blok kutipan yang hanya berisi <p> kosong tetap tertangkap di atas
  return blocks.filter(Boolean);
}

/** Gabungkan blok teks menjadi teks bab (paragraf dipisah baris kosong). */
export function blocksToText(blocks) {
  return blocks
    .map((b) => (b && b.text ? b.text : ''))
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Susun bab dari daftar blok: judul = heading pertama (dibuang dari isi),
 * sisanya menjadi blok isi. Mengembalikan { title, blocks, text }.
 */
function chapterize(blocks, { fallbackTitle = null, firstHeadingRange = 'h1-6' } = {}) {
  const cleaned = [];
  for (const b of blocks) {
    if (!b) continue;
    if (b.text !== undefined) {
      if (!String(b.text).trim()) continue;
      if (b.tag === 'img' || b.tag === 'hr') { cleaned.push({ ...b, text: undefined }); continue; }
    }
    cleaned.push(b);
  }
  const headingRe = firstHeadingRange === 'h1-3' ? /^h[1-3]$/ : /^h[1-6]$/;
  let title = null;
  let bodyStart = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const b = cleaned[i];
    if (b.tag === 'hr' || b.tag === 'img') continue; // lewati hiasan sebelum judul
    if (headingRe.test(b.tag)) {
      title = cleanTitle(b.text);
      bodyStart = i + 1;
      break;
    }
    break; // teks sebelum heading apa pun → langsung isi
  }
  const body = cleaned.slice(bodyStart);
  const text = blocksToText(body);
  return { title: title || fallbackTitle, blocks: body, text };
}

// ---------- kompatibilitas: htmlToBlocks lama ----------

export function htmlToBlocks(html) {
  return parseBlocks(html)
    .filter((b) => b.text)
    .map((b) => ({ tag: b.tag === 'quote' ? 'blockquote' : b.tag, text: b.text }));
}

// ---------- manajemen aset gambar ----------

const IMG_EXT_OK = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp']);

class AssetBag {
  constructor() { this.map = new Map(); this.counter = 0; }
  /** Daftarkan berkas gambar → mengembalikan nama aset ('asset:img-001.png'). */
  add(buffer, ext, mediaType) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) return null;
    const e = String(ext || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!IMG_EXT_OK.has(e)) return null;
    this.counter++;
    const name = `img-${String(this.counter).padStart(3, '0')}.${e}`;
    this.map.set(name, { name, buffer, mediaType: mediaType || null });
    return `asset:${name}`;
  }
  /** Daftarkan data URI → nama aset. */
  addDataUri(uri) {
    const m = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/is.exec(String(uri || '').trim());
    if (!m) return null;
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/webp': 'webp', 'image/bmp': 'bmp' })[m[1].toLowerCase()] || null;
    if (!ext) return null;
    try {
      const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
      if (!buf.length) return null;
      return this.add(buf, ext, m[1].toLowerCase());
    } catch { return null; }
  }
  list() { return [...this.map.values()]; }
}

/** Ubah src blok img menjadi nama aset ('asset:...') bila memungkinkan. */
function resolveImgAssets(blocks, resolver, bag) {
  for (const b of blocks) {
    if (b?.tag !== 'img' || !b.src) continue;
    if (/^asset:/.test(b.src)) continue;
    if (/^data:/i.test(b.src)) {
      const a = bag.addDataUri(b.src);
      if (a) b.src = a;
      continue;
    }
    if (/^https?:\/\//i.test(b.src)) continue; // URL luar: biarkan apa adanya
    const got = resolver ? resolver(b.src) : null;
    if (got) b.src = got; // 'asset:...' atau null (biarkan)
  }
}

// ---------- EPUB ----------

function attr(tagStr, name) {
  const m = new RegExp(`${name}\\s*=\\s*"([^"]*)"`).exec(tagStr) || new RegExp(`${name}\\s*=\\s*'([^']*)'`).exec(tagStr);
  return m ? m[1] : null;
}

function resolveZipPath(baseDir, src) {
  if (/^(https?:)?\/\//i.test(src) || /^data:/i.test(src)) return null;
  let p = String(src).split('#')[0].split('?')[0];
  try { p = decodeURIComponent(p); } catch { /* biarkan */ }
  const full = path.posix.normalize(path.posix.join(baseDir || '', p));
  return full.replace(/^\.\//, '');
}

async function extractEpub(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const readFileStr = async (p) => {
    const candidates = [p, decodeURIComponent(p), encodeURI(p)];
    for (const c of candidates) {
      const f = zip.file(c);
      if (f) return f.async('string');
    }
    return null;
  };
  const readBin = async (p) => {
    const candidates = [p, decodeURIComponent(p), encodeURI(p)];
    for (const c of candidates) {
      const f = zip.file(c);
      if (f) return f.async('nodebuffer');
    }
    return null;
  };

  const container = await readFileStr('META-INF/container.xml');
  if (!container) throw new Error('EPUB tidak valid: META-INF/container.xml tidak ditemukan.');
  let opfPath = null;
  const rootM = /<rootfile\b[^>]*>/i.exec(container);
  if (rootM) opfPath = attr(rootM[0], 'full-path');
  if (!opfPath) throw new Error('EPUB tidak valid: rootfile tidak ditemukan.');

  const opf = await readFileStr(opfPath);
  if (!opf) throw new Error('EPUB tidak valid: berkas OPF tidak dapat dibaca.');
  const opfDir = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath) + '/';

  let title = null, author = null;
  const tm = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf);
  if (tm) title = cleanTitle(decodeEntities(tm[1].replace(/<[^>]+>/g, '')));
  const am = /<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opf);
  if (am) author = cleanTitle(decodeEntities(am[1].replace(/<[^>]+>/g, '')));

  const manifest = new Map();
  const itemRe = /<item\b[^>]*>/gi;
  let im;
  while ((im = itemRe.exec(opf))) {
    const id = attr(im[0], 'id');
    const href = attr(im[0], 'href');
    const type = (attr(im[0], 'media-type') || '').toLowerCase();
    const props = attr(im[0], 'properties') || '';
    if (id && href) manifest.set(id, { href, type, props });
  }
  const spine = [];
  const spineRe = /<itemref\b[^>]*>/gi;
  let sm;
  while ((sm = spineRe.exec(opf))) {
    const idref = attr(sm[0], 'idref');
    if (idref && manifest.has(idref)) spine.push({ ...manifest.get(idref), id: idref });
  }
  if (spine.length === 0) {
    for (const [id, item] of manifest) if (/xhtml|html/.test(item.type)) spine.push({ ...item, id });
  }

  const bag = new AssetBag();

  // sampul buku (cover-image) — untuk halaman judul pembaca & ekspor
  let cover = null;
  let coverHref = null;
  const byProps = [...manifest.values()].find((it) => /cover-image/i.test(it.props || ''));
  if (byProps) coverHref = byProps.href;
  if (!coverHref) {
    const cm = /<meta\b[^>]*name\s*=\s*["']cover["'][^>]*>/i.exec(opf);
    if (cm) {
      const cid = attr(cm[0], 'content');
      if (cid && manifest.has(cid)) coverHref = manifest.get(cid).href;
    }
  }
  if (coverHref) {
    const buf = await readBin(resolveZipPath(opfDir, coverHref));
    if (buf) {
      const ext = extOf(coverHref) || 'jpg';
      const a = bag.add(buf, ext);
      if (a) cover = a.slice('asset:'.length);
    }
  }

  const chapters = [];
  let partNo = 0;
  for (const item of spine) {
    if (item.type && !/xhtml|html/.test(item.type)) continue;
    const filePath = opfDir + item.href;
    const raw = await readFileStr(filePath);
    if (!raw) continue;
    const fileDir = path.posix.dirname(filePath) === '.' ? '' : path.posix.dirname(filePath) + '/';
    const blocks = parseBlocks(raw);

    // gambar dalam berkas → aset dari zip (data URI langsung didekode)
    for (const b of blocks) {
      if (b.tag !== 'img' || !b.src) continue;
      if (/^asset:/.test(b.src)) continue;
      if (/^data:/i.test(b.src)) {
        const a = bag.addDataUri(b.src);
        if (a) b.src = a; else b.src = null;
        continue;
      }
      if (/^https?:\/\//i.test(b.src)) continue; // URL luar: biarkan apa adanya
      const zp = resolveZipPath(fileDir, b.src);
      let done = false;
      if (zp) {
        const buf = await readBin(zp);
        if (buf) {
          const a = bag.add(buf, extOf(zp) || 'jpg');
          if (a) { b.src = a; done = true; }
        }
      }
      if (!done) b.src = null;
    }
    for (const b of blocks) {
      if (b.tag === 'img' && !b.src) b.tag = 'skip';
    }

    const hasText = blocks.some((b) => b.text && b.text.trim().length >= 3);
    const ch = chapterize(blocks.filter((b) => b.tag !== 'skip'), { fallbackTitle: null });
    if (!hasText) continue; // halaman sampul / berkas tanpa teks
    partNo++;
    chapters.push({
      title: ch.title || `Bagian ${partNo}`,
      blocks: ch.blocks,
      text: ch.text,
    });
  }
  if (chapters.length === 0) throw new Error('EPUB tidak berisi teks yang dapat dibaca.');
  return { format: 'epub', title, author, chapters, assets: bag.list(), cover };
}

// ---------- DOCX ----------

async function extractDocx(buffer) {
  const { value: html } = await mammoth.convertToHtml({ buffer });
  const bag = new AssetBag();
  const blocks = parseBlocks(html);
  resolveImgAssets(blocks, null, bag); // mammoth menghasilkan data URI

  // pisah bab berdasarkan judul (h1–h3 dari gaya Heading 1–3)
  const chapters = [];
  let cur = { title: null, blocks: [] };
  let anyHeading = false;
  for (const b of blocks) {
    if (/^h[1-3]$/.test(b.tag)) {
      if (cur.blocks.length || cur.title) chapters.push(cur);
      anyHeading = true;
      cur = { title: cleanTitle(b.text), blocks: [] };
    } else {
      cur.blocks.push(b);
    }
  }
  if (cur.blocks.length) chapters.push(cur);
  if (chapters.length === 0) {
    const text = blocksToText(blocks);
    if (!text) throw new Error('DOCX tidak berisi teks yang dapat dibaca.');
    return { format: 'docx', title: null, author: null, chapters: [{ title: null, blocks, text }], assets: bag.list(), cover: null };
  }
  let n = 0;
  const out = chapters
    .map((c) => {
      n++;
      const text = blocksToText(c.blocks);
      if (!text && c.blocks.every((b) => b.tag === 'img' || b.tag === 'hr')) return null;
      return { title: c.title || `Bagian ${n}`, blocks: c.blocks, text };
    })
    .filter(Boolean);
  if (out.length === 0) throw new Error('DOCX tidak berisi teks yang dapat dibaca.');
  return { format: 'docx', title: null, author: null, chapters: out, assets: bag.list(), cover: null, hadHeadings: anyHeading };
}

// ---------- PDF ----------

function pdfLinesToParagraphs(raw) {
  const lines = raw.split('\n').map((l) => l.replace(/\s+/g, ' ').trim());
  const nonEmpty = lines.filter(Boolean);
  if (nonEmpty.length === 0) return [];
  // estimasi lebar baris penuh (persentil-90 panjang baris)
  const sortedLens = nonEmpty.map((l) => l.length).sort((a, b) => a - b);
  const p90 = sortedLens[Math.floor(sortedLens.length * 0.9)] || 80;
  const fullW = Math.max(40, p90);
  const isShort = (l) => l.length < fullW * 0.85;
  const isVeryShort = (l) => l.length < fullW * 0.7;
  const endsSentence = (l) => /[.!?:;]["\u201D\u2019')]?$/.test(l);
  const startsCapital = (l) => /^[A-Z0-9"'(\u201C\u2018\u2014-]/.test(l);

  const paras = [];
  let cur = [];
  const flush = () => { if (cur.length) { paras.push(cur.join(' ')); cur = []; } };

  for (const line of lines) {
    if (!line) { flush(); continue; }
    // kemungkinan judul/heading: baris sangat pendek, tanpa tanda akhir kalimat
    const headingLike = (!endsSentence(line) && isVeryShort(line) && startsCapital(line))
      || (CHAPTER_RE.test(line) && line.length <= 90);
    if (headingLike) {
      if (cur.length) {
        const prev = cur[cur.length - 1];
        if (endsSentence(prev) && isShort(prev)) { flush(); paras.push(line); continue; }
        cur.push(line); // lanjutkan paragraf (judul di tengah kalimat jarang)
        flush();
        continue;
      }
      paras.push(line);
      continue;
    }
    cur.push(line);
    if (endsSentence(line) && isShort(line)) flush();
  }
  flush();
  return paras.filter(Boolean);
}

const SEPARATOR_RE = /^[\s*\u2014\u2013\u2500-\u257F_=~.\u00B7-]{3,}$/;

function paragraphsToChapters(paras) {
  const chapters = [];
  let cur = { title: null, blocks: [] };
  let leadTitle = null;
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    if (SEPARATOR_RE.test(p) && !/[A-Za-z]/.test(p)) {
      cur.blocks.push({ tag: 'hr' });
      continue;
    }
    const isChapterLine = p.length <= 90 && CHAPTER_RE.test(p);
    if (isChapterLine) {
      if (cur.blocks.length) chapters.push(cur);
      cur = { title: cleanTitle(p), blocks: [] };
    } else if (i === 0 && chapters.length === 0 && cur.blocks.length === 0
      && p.length <= 60 && !/[.!?]$/.test(p) && paras.length > 1) {
      leadTitle = cleanTitle(p); // kemungkinan judul buku
    } else {
      cur.blocks.push({ tag: 'p', text: p, emph: null });
    }
  }
  if (cur.blocks.length) chapters.push(cur);
  const out = chapters.map((c, i) => ({ title: c.title || (chapters.length === 1 ? null : `Bagian ${i + 1}`), blocks: c.blocks, text: blocksToText(c.blocks) }));
  return { leadTitle, chapters: out };
}

async function extractPdf(buffer) {
  const parser = new PDFParse({ data: buffer });
  let text = '', totalPages = 0;
  try {
    const result = await parser.getText({ pageJoiner: false });
    text = result.text || '';
    totalPages = result.total || result.pages?.length || 0;
  } finally {
    try { await parser.destroy(); } catch { /* abaikan */ }
  }
  if (!text || !text.replace(/\s/g, '')) {
    throw new Error('PDF tidak berisi lapisan teks (kemungkinan hasil pindaian/gambar). PDF hasil scan belum didukung.');
  }
  const paras = pdfLinesToParagraphs(text);
  const r = paragraphsToChapters(paras);
  return { format: 'pdf', title: r.leadTitle, author: null, chapters: r.chapters, pageCount: totalPages || undefined };
}

const CHAPTER_RE = /^\s*(bab|bagian|chapter|part|prolog|epilog|epilogue|prologue|pendahuluan|penutup)\b[\s\d.::-]*.{0,80}$/i;

// ---------- TXT ----------

function extractTxt(buffer) {
  const text = decodeTextBuffer(buffer);
  if (!text.trim()) throw new Error('Berkas teks kosong.');
  const blocks0 = text.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  const chapters = [];
  let cur = { title: null, blocks: [] };
  let bookTitle = null;
  for (let bi = 0; bi < blocks0.length; bi++) {
    const b = blocks0[bi];
    const single = !b.includes('\n');
    // blok pembuka pendek (≤3 baris pendek) → judul buku
    if (bi === 0 && b.length <= 90 && b.split('\n').every((l) => l.trim().length <= 60) && !CHAPTER_RE.test(b) && blocks0.length > 1) {
      bookTitle = cleanTitle(b.split('\n')[0]);
      continue;
    }
    if (single && SEPARATOR_RE.test(b)) {
      cur.blocks.push({ tag: 'hr' });
      continue;
    }
    if (single && CHAPTER_RE.test(b) && b.length <= 90) {
      if (cur.blocks.length) chapters.push(cur);
      cur = { title: cleanTitle(b), blocks: [] };
    } else {
      cur.blocks.push({ tag: 'p', text: b.replace(/\n/g, ' ').replace(/\s{2,}/g, ' ').trim() || b, emph: null });
    }
  }
  if (cur.blocks.length) chapters.push(cur);
  if (chapters.length === 0) throw new Error('Berkas teks kosong.');
  let n = 0;
  const out = chapters.map((c) => {
    n++;
    return {
      title: c.title || (n === 1 && chapters.length === 1 ? null : `Bagian ${n}`),
      blocks: c.blocks,
      text: blocksToText(c.blocks),
    };
  });
  return { format: 'txt', title: bookTitle, author: null, chapters: out };
}

// ---------- Markdown ----------

function stripInlineMd(s) {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*\*(.+?)\*\*\*/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/`{1,3}([^`]*)`{1,3}/g, '$1')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '');
}

function extractMd(buffer) {
  const text = decodeTextBuffer(buffer);
  if (!text.trim()) throw new Error('Berkas Markdown kosong.');
  const lines = text.split('\n');
  const chapters = [];
  let cur = { title: null, buf: [] };
  let bookTitle = null;
  const flushCur = () => {
    if (cur.buf.length) chapters.push(cur);
  };
  for (const line of lines) {
    const hm = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      if (level === 1 && !bookTitle && !cur.buf.length && chapters.length === 0) {
        bookTitle = cleanTitle(hm[2]);
        continue;
      }
      if (level <= 3) {
        flushCur();
        cur = { title: cleanTitle(hm[2]), buf: [] };
        continue;
      }
      // heading kecil di dalam bab → blok judul
      cur.buf.push({ kind: 'h', level, text: cleanTitle(hm[2]) || hm[2] });
      continue;
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) { // --- pemisah adegan
      cur.buf.push({ kind: 'hr' });
      continue;
    }
    cur.buf.push({ kind: 'line', text: line });
  }
  flushCur();

  let n = 0;
  const out = chapters
    .map((c) => {
      n++;
      const blocks = [];
      let para = [];
      let paraQuote = false;
      const flushPara = () => {
        if (!para.length) return;
        const joined = para.join('\n').replace(/\n{3,}/g, '\n\n').trim();
        if (joined) {
          blocks.push({ tag: paraQuote ? 'quote' : 'p', text: stripInlineMd(joined), emph: null });
        }
        para = [];
        paraQuote = false;
      };
      for (const item of c.buf) {
        if (item.kind === 'h') { flushPara(); blocks.push({ tag: `h${Math.min(6, item.level)}`, text: item.text, emph: null }); continue; }
        if (item.kind === 'hr') { flushPara(); blocks.push({ tag: 'hr' }); continue; }
        const line = item.text;
        if (!line.trim()) { flushPara(); continue; }
        const isQuote = /^\s*>\s?/.test(line);
        if (isQuote !== paraQuote && para.length) flushPara();
        paraQuote = isQuote;
        para.push(line);
      }
      flushPara();
      const body = blocks.filter((b) => b.text);
      if (body.length === 0 && !blocks.some((b) => b.tag === 'hr')) return null;
      return { title: c.title || `Bagian ${n}`, blocks, text: blocksToText(blocks) };
    })
    .filter(Boolean);
  if (out.length === 0) throw new Error('Berkas Markdown kosong.');
  return { format: 'md', title: bookTitle, author: null, chapters: out };
}

// ---------- HTML ----------

function extractHtml(buffer) {
  const text = decodeTextBuffer(buffer);
  if (!text.trim()) throw new Error('Berkas HTML kosong.');
  let title = null;
  const tm = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(text);
  if (tm) title = cleanTitle(stripTags(tm[1]));
  const bodyM = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(text);
  const body = bodyM ? bodyM[1] : text;
  const bag = new AssetBag();
  const blocks = parseBlocks(body);
  resolveImgAssets(blocks, null, bag);

  const chapters = [];
  let cur = { title: null, blocks: [] };
  for (const b of blocks) {
    if (/^h[1-2]$/.test(b.tag)) {
      if (cur.blocks.length) chapters.push(cur);
      cur = { title: cleanTitle(b.text), blocks: [] };
    } else {
      cur.blocks.push(b);
    }
  }
  if (cur.blocks.length) chapters.push(cur);
  if (chapters.length === 0) throw new Error('HTML tidak berisi teks yang dapat dibaca.');
  let n = 0;
  const out = chapters
    .map((c) => {
      n++;
      const body2 = c.blocks.filter((b) => b.text || b.tag === 'img' || b.tag === 'hr');
      if (!body2.length) return null;
      return { title: c.title || `Bagian ${n}`, blocks: body2, text: blocksToText(body2) };
    })
    .filter(Boolean);
  if (out.length === 0) throw new Error('HTML tidak berisi teks yang dapat dibaca.');
  return { format: 'html', title, author: null, chapters: out, assets: bag.list(), cover: null };
}

// ---------- FB2 ----------

function extractFb2(buffer) {
  const text = decodeTextBuffer(buffer);
  if (!/<body/i.test(text)) throw new Error('Berkas FB2 tidak valid.');
  let title = null, author = null;
  const bt = /<book-title\b[^>]*>([\s\S]*?)<\/book-title>/i.exec(text);
  if (bt) title = cleanTitle(stripTags(bt[1]));
  const fn = /<first-name\b[^>]*>([\s\S]*?)<\/first-name>/i.exec(text);
  const ln = /<last-name\b[^>]*>([\s\S]*?)<\/last-name>/i.exec(text);
  if (fn || ln) author = cleanTitle(`${fn ? stripTags(fn[1]) : ''} ${ln ? stripTags(ln[1]) : ''}`.trim());

  const bodyM = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(text);
  const body = bodyM ? bodyM[1] : text;
  const secRe = /<section\b[^>]*>([\s\S]*?)(?=<section\b|<\/body>|$)/gi;
  const sections = [];
  let sm;
  while ((sm = secRe.exec(body))) sections.push(sm[1]);
  if (sections.length === 0) sections.push(body);

  const chapters = [];
  let n = 0;
  for (const sec of sections) {
    const tm = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(sec);
    const chTitle = cleanTitle(tm ? stripTags(tm[1]) : null);
    let content = sec.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '');

    // tandai zona epigraf/kutipan agar paragrafnya menjadi 'quote'
    content = content
      .replace(/<(epigraph|cite)\b[^>]*>([\s\S]*?)<\/\1>/gi, (m0, tag2, inner) =>
        inner.replace(/<(p|v)\b([^>]*)>/gi, `<p data-quote="1" data-was="$2">`))
      .replace(/<(v)\b[^>]*>([\s\S]*?)<\/\1>/gi, (m0, tag2, inner) => `<p>${inner}</p>`)
      .replace(/<empty-line\s*\/?>/gi, '\n\n')
      .replace(/<text-author\b[^>]*>([\s\S]*?)<\/text-author>/gi, (m0, inner) => `<p data-emph="italic">${inner}</p>`)
      .replace(/<emphasis\b[^>]*>([\s\S]*?)<\/emphasis>/gi, '<i>$1</i>');

    const blocks = parseBlocks(content).map((b) => {
      // paragraf bertanda data-quote → kutipan
      if (b.tag === 'p' && b._attrQuote) return { ...b, tag: 'quote' };
      return b;
    });
    // parseBlocks tidak menyimpan atribut kustom → deteksi ulang secara ringan
    const blocks2 = [];
    const pq = /<p\b([^>]*)data-quote="1"([^>]*)>([\s\S]*?)<\/p>/gi;
    const quoteTexts = new Set();
    let qm;
    while ((qm = pq.exec(content))) quoteTexts.add(innerToText(qm[3]));
    for (const b of blocks) {
      if (b.tag === 'p' && quoteTexts.has(b.text)) blocks2.push({ ...b, tag: 'quote' });
      else blocks2.push(b);
    }

    const txt = blocksToText(blocks2);
    if (!txt) continue;
    n++;
    chapters.push({ title: chTitle || `Bagian ${n}`, blocks: blocks2, text: txt });
  }
  if (chapters.length === 0) throw new Error('FB2 tidak berisi teks yang dapat dibaca.');
  return { format: 'fb2', title, author, chapters };
}

// ---------- deteksi & entry point ----------

export function getSupportedExts() {
  return SUPPORTED_FORMATS.map((f) => f.ext);
}

export async function extractDocument(fileName, buffer) {
  const ext = extOf(fileName);
  const isZip = buffer.length > 3 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isPdf = buffer.length > 4 && buffer.slice(0, 5).toString('latin1') === '%PDF-';

  let result;
  if (ext === 'epub' || (ext === 'zip' && isZip)) result = await extractEpub(buffer);
  else if (ext === 'docx') {
    if (!isZip) throw new Error('Berkas DOCX tidak valid.');
    result = await extractDocx(buffer);
  } else if (ext === 'pdf' || isPdf) result = await extractPdf(buffer);
  else if (ext === 'md' || ext === 'markdown') result = extractMd(buffer);
  else if (ext === 'html' || ext === 'htm' || ext === 'xhtml') result = extractHtml(buffer);
  else if (ext === 'fb2' || ext === 'xml') result = extractFb2(buffer);
  else if (ext === 'txt' || ext === 'text' || ext === '') result = extractTxt(buffer);
  else {
    throw new UnsupportedFormatError(
      `Format ".${ext}" belum didukung. Gunakan: ${SUPPORTED_FORMATS.map((f) => f.ext.toUpperCase()).join(', ')}.`
    );
  }

  // susun hasil standar
  const totalChars = result.chapters.reduce((a, c) => a + (c.text?.length || 0), 0);
  const fallbackTitle = fileNameToTitle(fileName);
  const title = result.title || fallbackTitle;
  const chapters = result.chapters.map((c, idx) => ({
    index: idx,
    title: c.title || (result.chapters.length === 1 ? title : `Bagian ${idx + 1}`),
    text: c.text,
    blocks: Array.isArray(c.blocks) ? c.blocks : null,
  }));
  const pageCount = result.pageCount || Math.max(1, Math.round(totalChars / 1800));
  return {
    format: result.format,
    title, author: result.author || null,
    chapters, totalChars, pageCount,
    assets: result.assets || [],
    cover: result.cover || null,
  };
}
