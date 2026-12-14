// baca.js — pembaca buku TerjemahBuku: tata letak rapi & nyaman,
// mengikuti struktur buku asli (judul, paragraf, kutipan, daftar, gambar).
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ---------- parameter URL ----------
const params = new URLSearchParams(location.search);
const jobId = (params.get('id') || '').replace(/[^a-f0-9]/gi, '');
if (!jobId) {
  $('#book').innerHTML = '<div class="rerror"><b>Buku tidak ditemukan</b>Buka halaman ini lewat panel terjemahan.</div>';
  $('#loading')?.remove();
}

$('#btnBack').href = jobId ? `/#/job/${jobId}` : '/';

// ---------- preferensi ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('baca:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('baca:' + k, JSON.stringify(v)); } catch { /* penuh */ } },
};
let mode = store.get('mode', 'trans');
let theme = store.get('theme', 'paper');
let fontSize = store.get('fontSize', 18);
document.body.dataset.mode = mode;
document.body.className = 'theme-' + theme;
document.documentElement.style.setProperty('--book-size', fontSize + 'px');

// ---------- util ----------
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v != null) node.setAttribute(k, v);
  }
  for (const c of children) {
    if (c == null) continue;
    node.append(c instanceof Node ? c : document.createTextNode(c));
  }
  return node;
}

async function api(path) {
  const res = await fetch(path, { headers: { 'Cache-Control': 'no-cache' } });
  let data = null;
  try { data = await res.json(); } catch { /* body non-JSON */ }
  if (!res.ok) throw new Error(data?.error || `Kesalahan HTTP ${res.status}`);
  return data;
}

const mainText = (b) => (b.trans && b.trans.trim()) ? b.trans : (b.text || '');
const chTitle = (ch) => ch.titleIndo || ch.title || `Bagian ${ch.index + 1}`;
const bookTitleOf = (v) => v.titleIndo || v.title || 'Buku';

// ---------- state ----------
let view = null;
let pollTimer = null;
let renderToken = 0;

// ---------- render ----------

function blockNodes(b, { firstPara }) {
  const out = [];
  const pending = !b.trans;
  const textOf = mode === 'orig' ? (b.text || '') : mainText(b);

  if (b.tag === 'hr') { out.push(el('div', { class: 'sep', 'aria-hidden': 'true' })); return out; }
  if (b.tag === 'img') {
    if (!b.src) return out;
    out.push(el('figure', {}, el('img', { src: b.src, alt: b.alt || '', loading: 'lazy' })));
    return out;
  }
  if (b.tag === 'figcaption') {
    out.push(el('figcaption', {}, textOf));
    return out;
  }

  // blok teks
  if (mode === 'bi' && b.text && b.tag !== 'hr') {
    out.push(el('p', { class: 'pair-orig' }, b.text));
  }

  if (b.tag === 'quote') {
    out.push(el('blockquote', {}, textOf));
    return out;
  }
  if (b.tag === 'li') {
    const cls = b.emph === 'italic' ? 'i' : (pending && mode !== 'orig' ? 'orig' : null);
    out.push(el('li', { class: cls }, textOf));
    return out;
  }
  if (/^h[1-6]$/.test(b.tag)) {
    out.push(el(b.tag, {}, textOf));
    return out;
  }
  if (b.mono) {
    out.push(el('pre', {}, textOf));
    return out;
  }
  // paragraf
  const cls = [];
  if (firstPara && mode !== 'orig') cls.push('first');
  if (b.emph === 'italic') cls.push('i');
  if ((pending || mode === 'orig') && mode !== 'bi') cls.push('orig');
  out.push(el('p', { class: cls.join(' ') || null }, textOf));
  return out;
}

function renderChapter(ch) {
  const sec = el('section', { class: 'chapter', id: `bab-${ch.index + 1}` });
  sec.append(el('h2', { class: 'ch' }, chTitle(ch)));
  if (ch.titleIndo && ch.title && ch.titleIndo !== ch.title) {
    sec.append(el('p', { class: 'ch-sub' }, ch.title));
  }
  sec.append(el('div', { class: 'ch-rule' }));

  const body = [];
  let listWrap = null;   // {type, node, counter}
  let figureOpen = false;
  let firstPara = true;

  const closeList = () => { listWrap = null; };
  const closeFigure = () => { figureOpen = false; };

  for (const b of ch.blocks) {
    if (b.tag === 'li') {
      const want = b.list === 'ol' ? 'ol' : 'ul';
      if (!listWrap || listWrap.type !== want) {
        closeList();
        const node = el(want, want === 'ol' && Number.isInteger(b.olStart) && b.olStart > 1 ? { start: String(b.olStart) } : {});
        body.push(node);
        listWrap = { type: want, node };
      }
      for (const n of blockNodes(b, { firstPara: false })) listWrap.node.append(n);
      firstPara = false;
      continue;
    }
    closeList();
    if (b.tag === 'img' && b.src) {
      closeFigure();
      const fig = el('figure', {}, el('img', { src: b.src, alt: b.alt || '', loading: 'lazy' }));
      body.push(fig);
      figureOpen = true;
      continue;
    }
    if (b.tag === 'figcaption') {
      if (figureOpen) {
        const lastFig = body[body.length - 1];
        if (lastFig && lastFig.tagName === 'FIGURE') lastFig.append(el('figcaption', {}, mode === 'orig' ? (b.text || '') : mainText(b)));
        closeFigure();
      } else {
        body.push(el('p', { class: 'caption' }, mode === 'orig' ? (b.text || '') : mainText(b)));
      }
      continue;
    }
    closeFigure();
    for (const n of blockNodes(b, { firstPara })) body.push(n);
    if (b.tag === 'p' && b.trans) firstPara = false;
    else if (b.tag === 'p') firstPara = false;
  }

  const hasPending = ch.blocks.some((b) => b.text && !b.trans);
  for (const n of body) sec.append(n);
  if (hasPending && mode !== 'orig') {
    const label = view.status === 'translating'
      ? 'Bagian ini masih diterjemahkan — teks yang belum selesai ditampilkan miring.'
      : 'Bagian ini belum selesai diterjemahkan — teks asli ditampilkan miring.';
    sec.append(el('p', { class: 'pending-note' }, label));
  }
  return sec;
}

function renderToc() {
  const list = $('#tocList');
  list.innerHTML = '';
  const total = view.chapters.length;
  let done = 0;
  view.chapters.forEach((ch) => {
    if (ch.complete) done++;
    const badge = ch.complete
      ? el('span', { class: 'done', title: 'Selesai diterjemahkan' }, '\u2713')
      : (ch.doneChunks > 0 ? el('span', { class: 'half', title: `${ch.doneChunks}/${ch.totalChunks} potongan selesai` }, `${Math.round((ch.doneChunks / Math.max(1, ch.totalChunks)) * 100)}%`) : null);
    list.append(el('li', {},
      el('a', { href: `#bab-${ch.index + 1}`, onclick: () => { document.body.classList.remove('toc-open'); $('#tocBackdrop').hidden = true; } },
        chTitle(ch), badge)));
  });
  $('#tocProg').textContent = total ? `${done}/${total} bab` : '';
}

function renderTitlePage() {
  const tp = el('div', { class: 'titlepage' });
  if (view.cover) tp.append(el('img', { class: 'cover', src: view.cover, alt: 'Sampul buku' }));
  tp.append(el('h1', {}, bookTitleOf(view)));
  if (view.author) tp.append(el('p', { class: 'author' }, 'oleh ' + view.author));
  tp.append(el('p', { class: 'stamp' }, 'Terjemahan Bahasa Indonesia'));
  if (view.titleIndo && view.titleIndo !== view.title) tp.append(el('p', { class: 'orig-title' }, view.title));
  return tp;
}

function render() {
  const token = ++renderToken;
  const book = $('#book');
  book.innerHTML = '';
  book.append(renderTitlePage());
  for (const ch of view.chapters) book.append(renderChapter(ch));
  if (token !== renderToken) return;

  document.title = `${bookTitleOf(view)} — TerjemahBuku`;
  $('#barTitle').textContent = bookTitleOf(view);
  const pct = view.progress ? view.progress.percent : 0;
  $('#barSub').textContent = view.status === 'completed'
    ? `Terjemahan lengkap · ${view.chapters.length} bagian`
    : `Diterjemahkan ${String(pct).replace('.', ',')}% · ${view.chapters.length} bagian`;

  renderToc();
  renderChapNav();
  restoreScroll();
}

function renderChapNav() {
  const nav = $('#chapNav');
  nav.innerHTML = '';
  const n = view.chapters.length;
  const prev = el('button', { onclick: () => gotoChapter(0) }, n > 0 ? `\u2039 ${shorten(chTitle(view.chapters[0]))}` : '\u2039 Awal');
  const next = n > 1
    ? el('button', { onclick: () => gotoChapter(1) }, `${shorten(chTitle(view.chapters[1]))} \u203A`)
    : null;
  nav.append(prev);
  if (next) nav.append(next);
  $('#rFoot').textContent = `Diterjemahkan dengan TerjemahBuku · ${view.chapters.length} bagian · sumber ${view.format.toUpperCase()}`;
}

function shorten(s, max = 34) {
  return s.length > max ? s.slice(0, max - 1) + '\u2026' : s;
}

function gotoChapter(idx) {
  const sec = document.getElementById(`bab-${idx + 1}`);
  if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- progres baca & posisi ----------
let scrollRatio = 0;
function onScroll() {
  const doc = document.documentElement;
  const max = Math.max(1, doc.scrollHeight - window.innerHeight);
  scrollRatio = Math.min(1, window.scrollY / max);
  $('#readFill').style.width = (scrollRatio * 100).toFixed(2) + '%';
  store.set('pos:' + jobId, scrollRatio);
  markActiveChapter();
}
function markActiveChapter() {
  const secs = $$('section.chapter');
  let active = null;
  for (const s of secs) {
    if (s.getBoundingClientRect().top < window.innerHeight * 0.4) active = s;
    else break;
  }
  $$('#tocList a').forEach((a) => a.classList.toggle('active', active != null && a.getAttribute('href') === `#${active.id}`));
  // perbarui navigasi bawah sesuai bab aktif
  const idx = active ? parseInt(active.id.replace('bab-', ''), 10) - 1 : 0;
  updateChapNav(idx);
}
function updateChapNav(idx) {
  const nav = $('#chapNav');
  if (!view || !nav || nav.dataset.idx === String(idx)) return;
  nav.dataset.idx = String(idx);
  nav.innerHTML = '';
  const prevB = idx > 0 ? el('button', { onclick: () => gotoChapter(idx - 1) }, `\u2039 ${shorten(chTitle(view.chapters[idx - 1]))}`) : el('button', { disabled: 'disabled' }, 'Awal buku');
  const nextB = idx < view.chapters.length - 1 ? el('button', { onclick: () => gotoChapter(idx + 1) }, `${shorten(chTitle(view.chapters[idx + 1]))} \u203A`) : el('button', { disabled: 'disabled' }, 'Akhir buku');
  nav.append(prevB, nextB);
}
function restoreScroll() {
  const saved = store.get('pos:' + jobId, null);
  if (typeof saved === 'number' && saved > 0.002) {
    requestAnimationFrame(() => {
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      window.scrollTo(0, saved * max);
      markActiveChapter();
    });
  } else {
    markActiveChapter();
  }
}

// ---------- pemuatan & polling ----------
async function loadBook() {
  if (!jobId) return;
  try {
    view = await api(`/api/jobs/${jobId}/book`);
  } catch (e) {
    $('#book').innerHTML = `<div class="rerror"><b>Tidak dapat membuka buku</b>${e.message}</div>`;
    return;
  }
  render();

  // muat ulang otomatis selama penerjemahan berjalan
  clearInterval(pollTimer);
  if (view.status === 'translating' || view.status === 'ready') {
    pollTimer = setInterval(async () => {
      try {
        const v = await api(`/api/jobs/${jobId}/book`);
        if (v.status !== 'translating' && v.status !== 'ready') clearInterval(pollTimer);
        const prevDone = view.progress?.doneChunks || 0;
        view = v;
        if ((v.progress?.doneChunks || 0) !== prevDone) {
          const doc = document.documentElement;
          const max = Math.max(1, doc.scrollHeight - window.innerHeight);
          const ratio = Math.min(1, window.scrollY / max);
          render();
          requestAnimationFrame(() => window.scrollTo(0, ratio * max));
        }
      } catch { /* coba lagi nanti */ }
    }, 12000);
  }
}

// ---------- interaksi ----------
$$('#modeSwitch button').forEach((btn) => {
  btn.classList.toggle('active', btn.dataset.mode === mode);
  btn.addEventListener('click', () => {
    mode = btn.dataset.mode;
    store.set('mode', mode);
    document.body.dataset.mode = mode;
    $$('#modeSwitch button').forEach((b) => b.classList.toggle('active', b === btn));
    render();
  });
});

$$('.theme-dot').forEach((d) => {
  d.addEventListener('click', () => {
    theme = d.dataset.theme;
    store.set('theme', theme);
    document.body.className = (document.body.classList.contains('toc-open') ? 'toc-open ' : '') + 'theme-' + theme;
    $$('.theme-dot').forEach((x) => x.style.borderColor = x === d ? 'var(--accent)' : '');
  });
});

$('#fontMinus').addEventListener('click', () => {
  fontSize = Math.max(14, fontSize - 1);
  store.set('fontSize', fontSize);
  document.documentElement.style.setProperty('--book-size', fontSize + 'px');
});
$('#fontPlus').addEventListener('click', () => {
  fontSize = Math.min(28, fontSize + 1);
  store.set('fontSize', fontSize);
  document.documentElement.style.setProperty('--book-size', fontSize + 'px');
});

$('#btnToc').addEventListener('click', () => {
  const open = document.body.classList.toggle('toc-open');
  $('#tocBackdrop').hidden = !open;
});
$('#tocBackdrop').addEventListener('click', () => {
  document.body.classList.remove('toc-open');
  $('#tocBackdrop').hidden = true;
});

$('#btnPrint').addEventListener('click', () => window.print());

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') {
    const active = $$('#tocList a').findIndex((a) => a.classList.contains('active'));
    const idx = active < 0 ? 0 : active;
    if (idx < view.chapters.length - 1) { e.preventDefault(); gotoChapter(idx + 1); }
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    const active = $$('#tocList a').findIndex((a) => a.classList.contains('active'));
    const idx = active < 0 ? 0 : active;
    if (idx > 0) { e.preventDefault(); gotoChapter(idx - 1); }
  } else if (e.key === 'd' || e.key === 'D') {
    $('#btnToc').click();
  }
});

let scrollTicking = false;
window.addEventListener('scroll', () => {
  if (scrollTicking) return;
  scrollTicking = true;
  requestAnimationFrame(() => { onScroll(); scrollTicking = false; });
}, { passive: true });

loadBook();
