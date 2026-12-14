// exporter.js — ekspor hasil terjemahan sebagai BUKU yang rapi dan mudah
// dibaca: halaman judul, daftar isi, paragraf rata kiri-kanan, huruf awal
// besar (drop cap), kutipan, daftar, pemisah adegan, dan gambar — sesuai
// tata letak buku aslinya. Format: EPUB, PDF, DOCX, HTML, TXT.
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, PageBreak, SimpleField,
} from 'docx';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';
import { buildBookView } from './bookview.js';
import { readAsset } from './storage.js';

const chTitle = (ch) => ch.titleIndo || ch.title || `Bagian ${ch.index + 1}`;
const bookTitle = (view) => view.titleIndo || view.title || 'Buku';

/** Teks utama sebuah blok: terjemahan bila ada, teks asli bila belum selesai. */
function mainText(b) {
  return (b.trans && b.trans.trim()) ? b.trans : (b.text || '');
}

function splitParas(s) {
  return String(s || '').split(/\n\s*\n/).map((t) => t.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
}

/** Muat seluruh aset gambar buku (buffer) ke cache. */
async function loadAssetCache(view) {
  const names = new Set();
  for (const ch of view.chapters) {
    for (const b of ch.blocks) {
      if (b.tag === 'img' && b.asset) names.add(b.asset);
    }
  }
  if (view.cover) {
    try { names.add(decodeURIComponent(view.cover.split('/').pop() || '')); } catch { /* abaikan */ }
  }
  const cache = new Map();
  for (const n of names) {
    if (!n) continue;
    try { cache.set(n, await readAsset(view.id, n)); } catch { /* aset hilang: lewati */ }
  }
  return cache;
}

function sanitizeFileName(name) {
  const s = String(name || 'buku').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s || 'buku';
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function epubEsc(s) {
  return esc(s).replace(/'/g, '&apos;');
}

// =====================================================================
// EPUB — buku digital dengan tata letak lengkap + gambar
// =====================================================================

function epubBlockHtml(b, { bilingual, firstPara }) {
  const parts = [];
  const orig = (bilingual && b.text) ? `<p class="orig">${epubEsc(b.text)}</p>\n` : '';
  switch (b.tag) {
    case 'hr':
      return '<hr class="sep"/>';
    case 'img': {
      if (!b.src || !b.asset) return ''; // URL luar tidak bisa disematkan
      return `<figure><img src="images/${epubEsc(b.asset)}" alt="${epubEsc(b.alt || '')}"/></figure>`;
    }
    case 'figcaption':
      return `<figcaption>${epubEsc(mainText(b))}</figcaption>`;
    case 'quote':
      parts.push(`${orig}<blockquote>${epubEsc(mainText(b))}</blockquote>`);
      return parts.join('\n');
    case 'li': {
      const cls = b.emph === 'italic' ? ' class="i"' : '';
      return `${orig}<li${cls}>${epubEsc(mainText(b))}</li>`;
    }
    default: {
      if (/^h[1-6]$/.test(b.tag)) {
        return `${orig}<${b.tag}>${epubEsc(mainText(b))}</${b.tag}>`;
      }
      if (b.mono) return `${orig}<pre>${epubEsc(mainText(b))}</pre>`;
      const pending = !b.trans;
      let cls = '';
      if (firstPara) cls = 'first';
      if (b.emph === 'italic') cls = cls ? `${cls} i` : 'i';
      if (pending) cls = cls ? `${cls} orig` : 'orig';
      return `${orig}<p${cls ? ` class="${cls}"` : ''}>${epubEsc(mainText(b))}</p>`;
    }
  }
}

function chapterToXhtml(ch, { bilingual }) {
  const out = [];
  let listOpen = null;      // 'ul' | 'ol'
  let figureOpen = false;
  let firstPara = true;
  const closeList = () => { if (listOpen) { out.push(listOpen === 'ol' ? '</ol>' : '</ul>'); listOpen = null; } };
  const closeFigure = () => { if (figureOpen) { out.push('</figure>'); figureOpen = false; } };

  for (const b of ch.blocks) {
    if (b.tag === 'li') {
      const want = b.list === 'ol' ? 'ol' : 'ul';
      if (listOpen !== want) {
        closeList();
        listOpen = want;
        const start = want === 'ol' && Number.isInteger(b.olStart) && b.olStart > 1 ? ` start="${b.olStart}"` : '';
        out.push(`<${want}${start}>`);
      }
      out.push(epubBlockHtml(b, { bilingual, firstPara: false }));
      firstPara = false;
      continue;
    }
    closeList();
    if (b.tag === 'img') {
      closeFigure();
      const html = epubBlockHtml(b, { bilingual, firstPara: false });
      if (html) { out.push(html.replace('</figure>', '')); figureOpen = true; }
      continue;
    }
    if (b.tag === 'figcaption') {
      if (figureOpen) { out.push(epubBlockHtml(b, { bilingual, firstPara: false })); closeFigure(); }
      else out.push(`<p class="caption">${epubEsc(mainText(b))}</p>`);
      continue;
    }
    closeFigure();
    out.push(epubBlockHtml(b, { bilingual, firstPara }));
    if (b.tag === 'p') firstPara = false;
  }
  closeList();
  closeFigure();
  return out.filter(Boolean).join('\n');
}

const EPUB_CSS = `
body { font-family: Georgia, "Times New Roman", serif; line-height: 1.55; margin: 5% 6%; color: #241f18; }
h1.book { font-size: 1.8em; text-align: center; margin: 2.2em 0 0.3em; }
p.author { text-align: center; font-style: italic; color: #6f6558; margin: 0 0 0.4em; }
p.stamp { text-align: center; color: #a3988a; font-size: 0.82em; letter-spacing: 0.08em; text-transform: uppercase; }
img.cover { display: block; margin: 0 auto 1.6em; max-width: 62%; }
h2.chapter { font-size: 1.45em; text-align: center; margin: 2.4em 0 1.5em; color: #6b3b10; page-break-after: avoid; }
h3, h4, h5, h6 { color: #4a3a28; page-break-after: avoid; margin: 1.4em 0 0.5em; }
p { margin: 0 0 0.15em; text-indent: 1.25em; text-align: justify; }
p.first { text-indent: 0; }
p.first::first-letter { font-size: 2.7em; float: left; line-height: 0.82; padding: 0.02em 0.08em 0 0; font-weight: bold; color: #93430a; }
p.i { font-style: italic; }
p.orig { color: #8b8175; font-style: italic; font-size: 0.88em; text-indent: 0; margin: 0 0 0.5em; }
p.caption { text-align: center; font-style: italic; font-size: 0.85em; color: #77705f; text-indent: 0; }
blockquote { margin: 1em 1.5em; font-style: italic; color: #5a5248; }
blockquote p { text-indent: 0; }
ul, ol { margin: 0.6em 0 0.6em 1.6em; padding: 0; }
li { margin: 0.25em 0; text-align: justify; }
li.i { font-style: italic; }
hr.sep { border: 0; margin: 1.4em 0; text-align: center; }
hr.sep::after { content: "\\2042  \\2042  \\2042"; letter-spacing: 0.5em; color: #a3988a; }
figure { margin: 1.5em 0; text-align: center; page-break-inside: avoid; }
figure img { max-width: 100%; }
figcaption { font-size: 0.85em; font-style: italic; color: #77705f; margin-top: 0.5em; text-indent: 0; }
pre { font-family: "Courier New", monospace; font-size: 0.85em; background: #f4efe6; padding: 0.8em; }
`;

export async function exportEpub(job, chunks, { bilingual = false } = {}) {
  const view = buildBookView(job, chunks);
  const assets = await loadAssetCache(view);
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);

  const uid = `urn:uuid:${job.id}-terjemahbuku`;
  const files = [];
  const spineRefs = [];
  const T = bookTitle(view);

  const coverImg = view.cover
    ? (() => { const n = decodeURIComponent(view.cover.split('/').pop() || ''); return assets.has(n) ? n : null; })()
    : null;

  const titlePage = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="id">
<head><meta charset="utf-8"/><title>${epubEsc(T)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
  <div class="titlepage">
    ${coverImg ? `<img class="cover" src="images/${epubEsc(coverImg)}" alt="Sampul"/>` : ''}
    <h1 class="book">${epubEsc(T)}</h1>
    ${view.author ? `<p class="author">oleh ${epubEsc(view.author)}</p>` : ''}
    <p class="stamp">Terjemahan Bahasa Indonesia</p>
  </div>
</body>
</html>`;
  zip.file('OEBPS/titlepage.xhtml', titlePage);
  files.push({ id: 'titlepage', href: 'titlepage.xhtml' });
  spineRefs.push('titlepage');

  view.chapters.forEach((ch, i) => {
    const id = `chap${i + 1}`;
    const href = `chap${i + 1}.xhtml`;
    const xhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="id">
<head><meta charset="utf-8"/><title>${epubEsc(chTitle(ch))}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
  <h2 class="chapter">${epubEsc(chTitle(ch))}</h2>
${chapterToXhtml(ch, { bilingual })}
</body>
</html>`;
    zip.file(`OEBPS/${href}`, xhtml);
    files.push({ id, href });
    spineRefs.push(id);
  });

  zip.file('OEBPS/style.css', EPUB_CSS);

  for (const [name, buf] of assets) {
    zip.file(`OEBPS/images/${name}`, buf);
  }

  const imageItems = [...assets.keys()].map((n) => `    <item id="img-${n.replace(/[^a-z0-9]/gi, '')}" href="images/${n}" media-type="${mediaTypeOf(n)}"/>`).join('\n');
  const manifest = files.map((f) => `    <item id="${f.id}" href="${f.href}" media-type="application/xhtml+xml"/>`).join('\n');
  const spine = spineRefs.map((id) => `    <itemref idref="${id}"/>`).join('\n');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">${uid}</dc:identifier>
    <dc:title>${epubEsc(T)}</dc:title>
    <dc:language>id</dc:language>
    ${view.author ? `<dc:creator>${epubEsc(view.author)}</dc:creator>` : ''}
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
  </metadata>
  <manifest>
${manifest}
${imageItems}
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`;
  zip.file('OEBPS/content.opf', opf);

  const navLis = spineRefs.map((id, k) => {
    const f = files[k];
    const label = k === 0 ? 'Halaman Judul' : chTitle(view.chapters[k - 1]);
    return `      <li><a href="${f.href}">${epubEsc(label)}</a></li>`;
  }).join('\n');
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="id">
<head><meta charset="utf-8"/><title>Daftar Isi</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h2>Daftar Isi</h2>
    <ol>
${navLis}
    </ol>
  </nav>
</body>
</html>`);

  const navPoints = spineRefs.map((id, k) => {
    const f = files[k];
    const label = k === 0 ? 'Halaman Judul' : chTitle(view.chapters[k - 1]);
    return `    <navPoint id="np${k + 1}" playOrder="${k + 1}">
      <navLabel><text>${epubEsc(label)}</text></navLabel>
      <content src="${f.href}"/>
    </navPoint>`;
  }).join('\n');
  zip.file('OEBPS/toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${uid}"/>
    <meta name="dtb:depth" content="1"/>
  </head>
  <docTitle><text>${epubEsc(view.title)}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>`);

  const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { data, ext: 'epub', mime: 'application/epub+zip' };
}

function mediaTypeOf(name) {
  const e = (/\.([a-z0-9]+)$/i.exec(String(name || '')) || [])[1]?.toLowerCase();
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' }[e] || 'application/octet-stream';
}

// =====================================================================
// PDF — buku siap cetak 6"×9" dengan daftar isi bernomor halaman
// =====================================================================

function pdfToBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (d) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

const PW = 432, PH = 648; // 6" × 9"
const MARGIN = { top: 58, bottom: 62, left: 64, right: 64 };

async function renderPdfPass(view, { bilingual, chapterPageNums, assets }) {
  const doc = new PDFDocument({
    size: [PW, PH],
    margins: MARGIN,
    bufferPages: true,
    info: { Title: bookTitle(view), Author: view.author || 'TerjemahBuku', Creator: 'TerjemahBuku' },
  });
  const bufferPromise = pdfToBuffer(doc);
  const W = PW - MARGIN.left - MARGIN.right;
  const INK = '#241f18';
  const MUTED = '#7a7264';
  const HEAD = '#6b3b10';
  const nums = new Map();

  // ---------- halaman judul ----------
  doc.font('Helvetica-Bold').fontSize(24).fillColor(INK);
  doc.text(bookTitle(view), MARGIN.left, 170, { width: W, align: 'center', lineGap: 6 });
  doc.moveDown(0.6);
  if (view.author) {
    doc.font('Helvetica-Oblique').fontSize(13).fillColor(MUTED);
    doc.text(`oleh ${view.author}`, { width: W, align: 'center' });
  }
  doc.moveDown(1.4);
  doc.font('Helvetica').fontSize(9).fillColor(MUTED);
  doc.text('TERJEMAHAN BAHASA INDONESIA', { width: W, align: 'center', characterSpacing: 2 });
  if (view.chapters.length > 1) {
    doc.moveDown(1.2);
    doc.font('Helvetica').fontSize(9.5).fillColor(MUTED);
    doc.text(`${view.chapters.length} bagian`, { width: W, align: 'center' });
  }

  // ---------- daftar isi ----------
  if (view.chapters.length > 1) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(14).fillColor(HEAD);
    doc.text('Daftar Isi', { width: W, align: 'center' });
    doc.moveDown(0.9);
    const startY = doc.y;
    let y = startY;
    const lineH = 16.5;
    for (const ch of view.chapters) {
      if (y > PH - MARGIN.bottom - lineH) { doc.addPage(); y = MARGIN.top; }
      const no = chapterPageNums.get(ch.index);
      const label = chTitle(ch).length > 58 ? chTitle(ch).slice(0, 57) + '\u2026' : chTitle(ch);
      doc.font('Helvetica').fontSize(9.5).fillColor(INK);
      doc.text(label, MARGIN.left, y, { width: W - 40, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(HEAD);
      doc.text(no != null ? String(no) : '\u2013', PW - MARGIN.right - 40, y, { width: 40, align: 'right', lineBreak: false });
      y += lineH;
    }
    doc.y = y;
  }

  // ---------- isi bab ----------
  let firstChapterPage = null;
  const isImage = (n) => /\.(png|jpe?g)$/i.test(n || '');

  for (const ch of view.chapters) {
    doc.addPage();
    firstChapterPage = firstChapterPage ?? doc.bufferedPageRange().count - 1;
    nums.set(ch.index, doc.bufferedPageRange().count);

    // judul bab
    doc.font('Helvetica-Bold').fontSize(17).fillColor(INK);
    doc.text(chTitle(ch), MARGIN.left, doc.page.margins.top + 26, { width: W, align: 'center', lineGap: 4 });
    doc.moveDown(0.5);
    const ruleY = doc.y + 4;
    doc.moveTo(PW / 2 - 34, ruleY).lineTo(PW / 2 + 34, ruleY).lineWidth(1.2).strokeColor(HEAD).stroke();
    doc.y = ruleY + 18;

    let firstPara = true;
    const para = (text, { italic = false, color = INK, size = 10.5, indentFirst = false } = {}) => {
      for (const t of splitParas(text)) {
        if (firstPara) {
          // huruf awal besar + paragraf pertama tanpa indent
          const m = /^(\S)([\s\S]*)$/.exec(t);
          if (m && /\p{L}|\p{N}/u.test(m[1])) {
            doc.font('Helvetica-Bold').fontSize(16).fillColor(HEAD);
            doc.text(m[1], { continued: true, lineGap: 4.4 });
            doc.font(italic ? 'Helvetica-Oblique' : 'Helvetica').fontSize(size).fillColor(color);
            doc.text(m[2], { width: W, align: 'left', lineGap: 4.4 });
            firstPara = false;
            doc.moveDown(0.35);
            continue;
          }
        }
        doc.font(italic ? 'Helvetica-Oblique' : 'Helvetica').fontSize(size).fillColor(color);
        doc.text(t, {
          width: W, align: 'justify', lineGap: 4.4,
          indent: indentFirst ? 18 : 0,
        });
        doc.moveDown(0.32);
        firstPara = false;
      }
    };

    let listCounter = 0;
    let listType = null;
    const closeList = () => { listType = null; listCounter = 0; };

    for (const b of ch.blocks) {
      if (bilingual && b.text && (b.tag === 'p' || b.tag === 'quote' || b.tag === 'li' || /^h[1-6]$/.test(b.tag))) {
        doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(MUTED);
        doc.text(b.text, { width: W - 24, align: 'left', indent: 12, lineGap: 3 });
        doc.moveDown(0.18);
      }
      switch (b.tag) {
        case 'hr':
          doc.font('Helvetica').fontSize(10).fillColor(MUTED);
          doc.text('*   *   *', { width: W, align: 'center' });
          doc.moveDown(0.4);
          break;
        case 'img': {
          const buf = b.asset ? assets.get(b.asset) : null;
          if (buf && isImage(b.asset)) {
            try {
              doc.moveDown(0.3);
              doc.image(buf, MARGIN.left, doc.y, { fit: [Math.min(W, 260), 340], align: 'center', width: W });
              doc.y += 350;
              doc.moveDown(0.3);
            } catch { /* gambar rusak → lewati, jangan gagalkan buku */ }
          }
          break;
        }
        case 'figcaption':
          doc.font('Helvetica-Oblique').fontSize(9).fillColor(MUTED);
          doc.text(mainText(b), { width: W, align: 'center' });
          doc.moveDown(0.4);
          break;
        case 'quote':
          doc.font('Helvetica-Oblique').fontSize(10).fillColor('#4f4738');
          doc.text(mainText(b), { width: W - 44, indent: 22, align: 'justify', lineGap: 4 });
          doc.moveDown(0.45);
          firstPara = false;
          break;
        case 'li': {
          const want = b.list === 'ol' ? 'ol' : 'ul';
          if (listType !== want) { closeList(); listType = want; if (want === 'ol' && Number.isInteger(b.olStart) && b.olStart > 1) listCounter = b.olStart - 1; }
          listCounter++;
          const marker = want === 'ol' ? `${listCounter}.` : '\u2013';
          doc.font('Helvetica').fontSize(10.5).fillColor(INK);
          doc.text(`${marker}  ${mainText(b)}`, { width: W - 16, indent: 16, align: 'justify', lineGap: 4 });
          doc.moveDown(0.22);
          firstPara = false;
          break;
        }
        default: {
          if (/^h[1-6]$/.test(b.tag)) {
            const size = { h3: 13, h4: 12, h5: 11, h6: 10.5 }[b.tag] || 12;
            doc.font('Helvetica-Bold').fontSize(size).fillColor('#3d3021');
            doc.moveDown(0.5);
            doc.text(mainText(b), { width: W, align: 'left' });
            doc.moveDown(0.3);
            firstPara = false;
            break;
          }
          if (b.mono) {
            doc.font('Courier').fontSize(9).fillColor(INK);
            doc.text(mainText(b), { width: W });
            doc.moveDown(0.4);
            firstPara = false;
            break;
          }
          const pending = !b.trans;
          para(mainText(b), {
            italic: b.emph === 'italic' || pending,
            color: pending ? MUTED : INK,
            indentFirst: !firstPara,
          });
          break;
        }
      }
    }
  }

  // ---------- nomor halaman + kepala berjalan ----------
  const range = doc.bufferedPageRange();
  const shortTitle = bookTitle(view).length > 46 ? bookTitle(view).slice(0, 45) + '\u2026' : bookTitle(view);
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    if (i === 0) continue; // halaman judul polos
    // pdfkit menolak teks melewati maxY (tinggi - margin bawah) →
    // kecilkan margin bawah sejenak agar nomor halaman boleh ditulis
    doc.page.margins.bottom = 20;
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED);
    doc.text(String(i + 1), 0, PH - 40, { align: 'center', width: PW });
    if (firstChapterPage != null && i >= firstChapterPage) {
      doc.font('Helvetica-Oblique').fontSize(8).fillColor(MUTED);
      doc.text(shortTitle, 0, 36, { align: 'center', width: PW });
    }
    doc.page.margins.bottom = MARGIN.bottom;
  }

  doc.end();
  const data = await bufferPromise;
  return { data, nums };
}

export async function exportPdf(job, chunks, { bilingual = false } = {}) {
  const view = buildBookView(job, chunks);
  const assets = await loadAssetCache(view);
  let nums = new Map();
  let data = null;
  // render 2–3 kali hingga nomor halaman daftar isi stabil
  for (let pass = 0; pass < 4; pass++) {
    const r = await renderPdfPass(view, { bilingual, chapterPageNums: nums, assets });
    const stable = [...r.nums.entries()].every(([k, v]) => nums.get(k) === v);
    nums = r.nums;
    data = r.data;
    if (stable) break;
  }
  return { data, ext: 'pdf', mime: 'application/pdf' };
}

// =====================================================================
// DOCX — dokumen Word dengan gaya buku
// =====================================================================

export async function exportDocx(job, chunks, { bilingual = false } = {}) {
  const view = buildBookView(job, chunks);
  const children = [];

  // halaman judul
  children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 2600, after: 120 }, children: [new TextRun({ text: bookTitle(view), bold: true, size: 52 })] }));
  if (view.author) children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 300 }, children: [new TextRun({ text: `oleh ${view.author}`, italics: true, size: 28, color: '6F6558' })] }));
  children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'TERJEMAHAN BAHASA INDONESIA', size: 18, color: 'A3988A', characterSpacing: 30 })] }));
  children.push(new Paragraph({ children: [new PageBreak()] }));

  // daftar isi (diperbarui otomatis oleh Word: klik kanan → Update Field)
  children.push(new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: 'Daftar Isi', bold: true, size: 30, color: '6B3B10' })] }));
  children.push(new Paragraph({ children: [new SimpleField('TOC \\o "1-1" \\h \\z \\u')] }));
  children.push(new Paragraph({ spacing: { before: 60, after: 200 }, children: [new TextRun({ text: 'Catatan: bila daftar isi belum terisi, klik kanan pada bidang di atas lalu pilih "Update Field".', italics: true, size: 17, color: 'A3988A' })] }));
  children.push(new Paragraph({ children: [new PageBreak()] }));

  const headingMap = { h3: HeadingLevel.HEADING_2, h4: HeadingLevel.HEADING_3, h5: HeadingLevel.HEADING_4, h6: HeadingLevel.HEADING_4 };

  for (const ch of view.chapters) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 360, after: 220 }, children: [new TextRun({ text: chTitle(ch), bold: true, size: 34, color: '6B3B10' })] }));
    let firstPara = true;
    let listCounter = 0;
    let listType = null;

    for (const b of ch.blocks) {
      if (bilingual && b.text && (b.tag === 'p' || b.tag === 'quote' || b.tag === 'li' || /^h[1-6]$/.test(b.tag))) {
        children.push(new Paragraph({ spacing: { after: 100 }, indent: { left: 340 }, children: [new TextRun({ text: b.text, italics: true, color: '8B8175', size: 19 })] }));
      }
      if (b.tag === 'hr') {
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 200, after: 240 }, children: [new TextRun({ text: '*   *   *', color: 'A3988A' })] }));
        continue;
      }
      if (b.tag === 'figcaption') {
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 220 }, children: [new TextRun({ text: mainText(b), italics: true, size: 19, color: '77705F' })] }));
        continue;
      }
      if (b.tag === 'img') continue; // gambar tidak disematkan di DOCX
      if (b.tag === 'quote') {
        for (const t of splitParas(mainText(b))) {
          children.push(new Paragraph({
            indent: { left: 720, right: 480 }, spacing: { after: 140 },
            children: [new TextRun({ text: t, italics: true, color: '4F4738', size: 22 })],
          }));
        }
        firstPara = false;
        continue;
      }
      if (b.tag === 'li') {
        const want = b.list === 'ol' ? 'ol' : 'ul';
        if (listType !== want) { listType = want; listCounter = (want === 'ol' && Number.isInteger(b.olStart) && b.olStart > 1) ? b.olStart - 1 : 0; }
        listCounter++;
        const marker = want === 'ol' ? `${listCounter}. ` : '\u2022  ';
        children.push(new Paragraph({
          indent: { left: 620 }, spacing: { after: 90 },
          children: [new TextRun({ text: marker + mainText(b), size: 24, italics: b.emph === 'italic' })],
        }));
        firstPara = false;
        continue;
      }
      if (/^h[1-6]$/.test(b.tag) && b.tag !== 'h1' && b.tag !== 'h2') {
        children.push(new Paragraph({ heading: headingMap[b.tag] || HeadingLevel.HEADING_3, spacing: { before: 280, after: 140 }, children: [new TextRun({ text: mainText(b), bold: true, color: '3D3021' })] }));
        firstPara = false;
        continue;
      }
      if (b.mono) {
        children.push(new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: mainText(b), font: 'Courier New', size: 20 })] }));
        firstPara = false;
        continue;
      }
      // paragraf
      for (const t of splitParas(mainText(b))) {
        const pending = !b.trans;
        children.push(new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { after: 150 },
          indent: firstPara ? undefined : { firstLine: 420 },
          children: [new TextRun({ text: t, size: 24, italics: b.emph === 'italic' || pending, color: pending ? '8B8175' : undefined })],
        }));
        firstPara = false;
      }
    }
  }

  const doc = new Document({
    creator: 'TerjemahBuku',
    title: bookTitle(view),
    description: 'Hasil terjemahan buku ke Bahasa Indonesia',
    sections: [{ properties: {}, children }],
  });
  const buffer = await Packer.toBuffer(doc);
  return { data: Buffer.from(buffer), ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
}

// =====================================================================
// HTML — satu berkas buku yang cantik & siap cetak
// =====================================================================

function htmlBlock(b, { bilingual, firstPara }) {
  const orig = (bilingual && b.text) ? `<p class="orig">${esc(b.text)}</p>\n` : '';
  switch (b.tag) {
    case 'hr': return '<div class="sep" aria-hidden="true">\u2042</div>';
    case 'img':
      return b.src ? `<figure><img src="${esc(b.src)}" alt="${esc(b.alt || '')}" loading="lazy"/></figure>` : '';
    case 'figcaption': return `<figcaption>${esc(mainText(b))}</figcaption>`;
    case 'quote': return `${orig}<blockquote>${esc(mainText(b))}</blockquote>`;
    case 'li': {
      const cls = b.emph === 'italic' ? ' class="i"' : '';
      return `${orig}<li${cls}>${esc(mainText(b))}</li>`;
    }
    default: {
      if (/^h[1-6]$/.test(b.tag)) return `${orig}<${b.tag}>${esc(mainText(b))}</${b.tag}>`;
      if (b.mono) return `${orig}<pre>${esc(mainText(b))}</pre>`;
      const pending = !b.trans;
      let cls = [];
      if (firstPara) cls.push('first');
      if (b.emph === 'italic') cls.push('i');
      if (pending) cls.push('orig');
      return `${orig}<p${cls.length ? ` class="${cls.join(' ')}"` : ''}>${esc(mainText(b))}</p>`;
    }
  }
}

function chapterToHtml(ch, { bilingual }) {
  const out = [];
  let listOpen = null;
  let figureOpen = false;
  let firstPara = true;
  const closeList = () => { if (listOpen) { out.push(listOpen === 'ol' ? '</ol>' : '</ul>'); listOpen = null; } };
  const closeFigure = () => { if (figureOpen) { out.push('</figure>'); figureOpen = false; } };

  for (const b of ch.blocks) {
    if (b.tag === 'li') {
      const want = b.list === 'ol' ? 'ol' : 'ul';
      if (listOpen !== want) {
        closeList();
        listOpen = want;
        const start = want === 'ol' && Number.isInteger(b.olStart) && b.olStart > 1 ? ` start="${b.olStart}"` : '';
        out.push(`<${want}${start}>`);
      }
      out.push(htmlBlock(b, { bilingual, firstPara: false }));
      firstPara = false;
      continue;
    }
    closeList();
    if (b.tag === 'img') {
      closeFigure();
      const html = htmlBlock(b, { bilingual, firstPara: false });
      if (html) { out.push(html.replace('</figure>', '')); figureOpen = true; }
      continue;
    }
    if (b.tag === 'figcaption') {
      if (figureOpen) { out.push(htmlBlock(b, { bilingual, firstPara: false })); closeFigure(); }
      else out.push(`<p class="caption">${esc(mainText(b))}</p>`);
      continue;
    }
    closeFigure();
    out.push(htmlBlock(b, { bilingual, firstPara }));
    if (b.tag === 'p') firstPara = false;
  }
  closeList();
  closeFigure();
  return out.filter(Boolean).join('\n');
}

export async function exportHtml(job, chunks, { bilingual = false } = {}) {
  const view = buildBookView(job, chunks);
  const toc = view.chapters.map((ch, i) => `<li><a href="#bab-${i + 1}">${esc(chTitle(ch))}</a></li>`).join('\n');
  const sections = view.chapters.map((ch, i) => `<section class="chapter" id="bab-${i + 1}">
<h2>${esc(chTitle(ch))}</h2>
${chapterToHtml(ch, { bilingual })}
</section>`).join('\n');
  const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(bookTitle(view))}</title>
<style>
:root { --ink:#241f18; --muted:#7a7264; --head:#6b3b10; --accent:#93430a; --paper:#faf6ef; --rule:#e8dfd0; }
* { box-sizing: border-box; }
body { margin:0; background:var(--paper); color:var(--ink); font-family: Georgia, "Noto Serif", "Times New Roman", serif; line-height:1.68; }
.page { max-width: 720px; margin: 0 auto; padding: 56px 26px 90px; }
.titlepage { text-align:center; padding: 70px 0 40px; }
.titlepage img.cover { max-width: 58%; border-radius: 4px; box-shadow: 0 10px 34px rgba(60,45,20,.18); margin-bottom: 34px; }
h1.book { font-size: 2.1em; margin: 0 0 6px; letter-spacing: -0.01em; }
p.author { font-style: italic; color: var(--muted); margin: 0 0 14px; }
p.stamp { color: #a3988a; font-size: .78em; letter-spacing: .22em; text-transform: uppercase; }
nav.toc { border: 1px solid var(--rule); border-radius: 12px; background: #fffdf8; padding: 22px 28px; margin: 26px 0 50px; }
nav.toc h2 { margin: 0 0 10px; font-size: 1.1em; color: var(--head); }
nav.toc ol { margin: 0; padding-left: 1.3em; }
nav.toc a { color: var(--ink); text-decoration: none; }
nav.toc a:hover { color: var(--accent); }
section.chapter { margin-top: 64px; }
h2.ch { text-align:center; font-size: 1.5em; color: var(--head); margin: 0 0 8px; }
.ch-rule { width: 64px; height: 2px; background: var(--head); opacity: .55; margin: 0 auto 34px; border-radius: 2px; }
p { margin: 0 0 .38em; text-indent: 1.35em; text-align: justify; hyphens: auto; }
p.first { text-indent: 0; }
p.first::first-letter { font-size: 2.9em; float: left; line-height: .8; padding: .04em .09em 0 0; font-weight: bold; color: var(--accent); }
p.i, li.i { font-style: italic; }
p.orig { color:#8b8175; font-style: italic; font-size: .88em; text-indent: 0; margin-bottom: .55em; }
p.caption { text-align:center; font-style:italic; color:#77705f; font-size:.86em; text-indent:0; }
blockquote { margin: 1em 1.6em; font-style: italic; color:#5a5248; }
blockquote p { text-indent: 0; }
ul, ol { margin: .6em 0 .6em 1.7em; padding: 0; }
li { margin: .3em 0; text-align: justify; }
.sep { text-align:center; color:#a3988a; letter-spacing:.5em; margin: 1.5em 0; user-select: none; }
figure { margin: 1.8em 0; text-align: center; }
figure img { max-width: 100%; border-radius: 4px; box-shadow: 0 8px 26px rgba(60,45,20,.14); }
figcaption { font-size:.85em; font-style:italic; color:#77705f; margin-top:.6em; }
pre { background:#f2ecdf; padding: .9em 1.1em; border-radius: 8px; overflow-x:auto; font-size:.86em; }
@media print {
  body { background:#fff; }
  .page { max-width: none; padding: 0; }
  nav.toc { border: none; background: none; }
  section.chapter { page-break-before: always; margin-top: 0; }
  .titlepage { page-break-after: always; padding-top: 30vh; }
}
</style>
</head>
<body>
<div class="page">
  <div class="titlepage">
    ${view.cover ? `<img class="cover" src="${esc(view.cover)}" alt="Sampul"/>` : ''}
    <h1 class="book">${esc(bookTitle(view))}</h1>
    ${view.author ? `<p class="author">oleh ${esc(view.author)}</p>` : ''}
    <p class="stamp">Terjemahan Bahasa Indonesia</p>
  </div>
  ${view.chapters.length > 1 ? `<nav class="toc"><h2>Daftar Isi</h2><ol>${toc}</ol></nav>` : ''}
  ${sections}
</div>
</body>
</html>`;
  return { data: Buffer.from(html, 'utf8'), ext: 'html', mime: 'text/html; charset=utf-8' };
}

// =====================================================================
// TXT — teks polos yang tetap rapi
// =====================================================================

export async function exportTxt(job, chunks, { bilingual = false } = {}) {
  const view = buildBookView(job, chunks);
  const lines = [];
  lines.push(bookTitle(view).toUpperCase());
  if (view.author) lines.push(`oleh ${view.author}`);
  lines.push('='.repeat(60), '');
  if (view.chapters.length > 1) {
    lines.push('DAFTAR ISI');
    view.chapters.forEach((ch, i) => lines.push(`${i + 1}. ${chTitle(ch)}`));
    lines.push('');
  }
  for (const ch of view.chapters) {
    lines.push('', '## ' + chTitle(ch), '');
    for (const b of ch.blocks) {
      if (b.tag === 'hr') { lines.push('', '* * *', ''); continue; }
      if (b.tag === 'img') { if (b.alt) lines.push(`[gambar: ${b.alt}]`, ''); continue; }
      const text = mainText(b);
      if (!text) continue;
      if (bilingual && b.text) {
        for (const t of splitParas(b.text)) lines.push(`[asli] ${t}`);
        lines.push('');
      }
      if (b.tag === 'quote') { for (const t of splitParas(text)) lines.push(`> ${t}`); lines.push(''); continue; }
      if (b.tag === 'li') { lines.push(`${b.list === 'ol' ? '\u2022' : '\u2013'} ${text}`, ''); continue; }
      for (const t of splitParas(text)) { lines.push(t, ''); }
    }
  }
  return { data: Buffer.from(lines.join('\n'), 'utf8'), ext: 'txt', mime: 'text/plain; charset=utf-8' };
}

// ---------- registry ----------

export const EXPORTERS = {
  txt: exportTxt,
  docx: exportDocx,
  pdf: exportPdf,
  html: exportHtml,
  epub: exportEpub,
};

export function exportFileName(job, ext, bilingual) {
  const base = sanitizeFileName(job.titleIndo || job.title || 'buku');
  return bilingual ? `${base} (dwibahasa).${ext}` : `${base} (terjemahan Indonesia).${ext}`;
}
