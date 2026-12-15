// app.js — antarmuka TerjemahBuku versi statis (semua di peramban, tanpa server)
'use strict';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'html') node.innerHTML = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) {
    if (c == null) continue;
    node.append(c instanceof Node ? c : document.createTextNode(c));
  }
  return node;
}

function toast(msg, type = '') {
  const t = el('div', { class: `toast ${type}` }, msg);
  $('#toasts').append(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 320); }, 4200);
}

function fmtBytes(n) {
  if (n > 1024 * 1024) return (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
  if (n > 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}
function fmtDur(sec) {
  if (sec == null || !isFinite(sec)) return '—';
  sec = Math.round(sec);
  if (sec < 60) return sec + ' detik';
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  if (h > 0) return `${h} jam ${m} mnt`;
  return `${Math.floor(sec / 60)} mnt`;
}
function fmtWhen(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}
function slug(s) {
  return String(s || 'buku').toLowerCase().replace(/[^\w\d]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'buku';
}

/* ============================ FORMAT & STATUS ============================ */

const FORMATS = [
  { ext: 'epub', label: 'EPUB', desc: 'Buku digital (e-book)' },
  { ext: 'docx', label: 'DOCX', desc: 'Microsoft Word' },
  { ext: 'pdf', label: 'PDF', desc: 'Dokumen portabel' },
  { ext: 'txt', label: 'TXT', desc: 'Teks biasa' },
  { ext: 'md', label: 'MD', desc: 'Markdown' },
  { ext: 'html', label: 'HTML', desc: 'Halaman web' },
  { ext: 'fb2', label: 'FB2', desc: 'FictionBook' },
];

const STATUS_LABEL = {
  ready: 'Siap dimulai',
  translating: 'Sedang menerjemahkan',
  paused: 'Dijeda',
  completed: 'Selesai',
  canceled: 'Dibatalkan',
  error: 'Gagal',
};

function initFormats() {
  const box = $('#formatBadges');
  box.innerHTML = '';
  for (const f of FORMATS) box.append(el('span', { class: 'format-badge', title: f.desc }, f.label));
}

/* ============================ INDIKATOR JALUR ============================ */

async function refreshRouteIndicator(force = false) {
  const anyOk = ROUTES.some((r) => routeStates.get(r.id).ok);
  const eps = ROUTES.map((r) => ({ ...pick(routeStates.get(r.id), ['ok', 'latencyMs', 'lastError']), id: r.id, label: r.label }));
  const chipsRow = () => {
    const row = el('div', { class: 'gw-ep-row' });
    for (const ep of eps) {
      row.append(el('span', {
        class: `gw-ep ${ep.ok ? 'ok' : 'off'}`,
        title: ep.ok ? `${ep.label} — sehat (${ep.latencyMs ?? '?'} ms)` : (ep.lastError || 'tidak merespons'),
      }, `${ep.label}${ep.ok && ep.latencyMs != null ? ` · ${ep.latencyMs}ms` : ''}`));
    }
    return row;
  };

  const btn = $('#gwStatusBtn');
  btn.title = anyOk ? 'Jalur terjemahan: Aktif — gratis — arahkan kursor untuk rincian' : 'Jalur terjemahan: Terputus — klik untuk periksa';
  btn.classList.toggle('on', anyOk);
  btn.classList.toggle('off', !anyOk);
  $('#configBanner').hidden = anyOk;

  const tag = $('#gwPopTag');
  tag.textContent = anyOk ? 'Aktif — gratis' : 'Terputus';
  tag.classList.toggle('ok', anyOk);
  tag.classList.toggle('off', !anyOk);

  const popEngines = $('#gwPopEngines');
  popEngines.innerHTML = '';
  const pill = (ok, name) => el('span', { class: `gw-pop-eng ${ok ? 'ok' : 'off'}` }, el('span', { class: 'dot' }), name);
  popEngines.append(pill(anyOk, 'Web Gratis (multi-jalur)'));

  const popChips = $('#gwPopChips');
  popChips.innerHTML = '';
  popChips.append(chipsRow());

  const list = $('#gwEngines');
  list.innerHTML = '';
  list.append(el('div', { class: `gw-engine ${anyOk ? 'ok' : 'off'}` },
    el('span', { class: 'dot' }),
    el('div', {}, el('b', {}, 'Web Gratis (multi-jalur)'),
      el('div', { class: 'gw-sub' }, anyOk ? 'aktif — gratis, tanpa kunci, 4 jalur otomatis' : 'sedang menghubungi ulang jalur-jalur web…'))));
  const routes = $('#gwRoutesBody');
  routes.innerHTML = '';
  routes.append(chipsRow());
  $('#aiStatusLine').textContent = anyOk
    ? 'Mode otomatis memakai jalur-jalur web Google dan berpindah otomatis bila salah satu terganggu — buku selalu bisa selesai.'
    : 'Semua jalur sedang tidak dapat dihubungi. Periksa koneksi internet lalu coba lagi.';

  if (force && !anyOk) {
    probeRoutes().then(() => refreshRouteIndicator(false));
  }
}

function openGatewaySettings() { $('#aiModal').hidden = false; }
function closeGatewaySettings() { $('#aiModal').hidden = true; }
$('#aiModal')?.addEventListener('click', (e) => { if (e.target === $('#aiModal')) closeGatewaySettings(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#aiModal').hidden) closeGatewaySettings(); });

/* ============================ ROUTER ============================ */

let currentJob = null;
let currentChunk = 0;
let readerMode = 'side';
let fontSize = 17;

function route() {
  const m = /^#\/job\/([a-z0-9]+)/i.exec(location.hash);
  if (m) showJob(m[1]);
  else showHome();
}
window.addEventListener('hashchange', route);

function showHome() {
  currentJob = null;
  $('#view-job').hidden = true;
  $('#view-home').hidden = false;
  refreshJobs();
}

function scrollToJobs(e) {
  e?.preventDefault();
  $('#jobsSection')?.scrollIntoView({ behavior: 'smooth' });
}

/* ============================ UNGGAH ============================ */

const dz = $('#dropzone');
const fileInput = $('#fileInput');
let selectedFile = null;

function setSelectedFile(f) {
  selectedFile = f;
  const box = $('#dzFile');
  if (!f) { box.hidden = true; box.textContent = ''; $('#uploadBtn').disabled = true; return; }
  box.hidden = false;
  box.textContent = `${f.name} — ${fmtBytes(f.size)}`;
  $('#uploadBtn').disabled = false;
}

dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
dz.addEventListener('drop', (e) => {
  e.preventDefault(); dz.classList.remove('dragover');
  const f = e.dataTransfer.files?.[0];
  if (f) setSelectedFile(f);
});
fileInput.addEventListener('change', () => setSelectedFile(fileInput.files?.[0] || null));

$('#uploadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!selectedFile) return;
  if (selectedFile.size > 200 * 1024 * 1024) { toast('Ukuran berkas melebihi 200 MB.', 'err'); return; }
  const btn = $('#uploadBtn');
  btn.disabled = true;
  btn.textContent = 'Membongkar dokumen…';
  try {
    const doc = await extractDocument(selectedFile);
    btn.textContent = 'Menyusun potongan…';
    const chunkChars = parseInt($('#optChunk').value, 10) || 3000;
    const chunks = buildChunks(doc.chapters, chunkChars);
    if (!chunks.length) throw new Error('Dokumen tidak memiliki teks yang bisa diterjemahkan.');
    const job = {
      id: uid(),
      title: doc.title,
      titleIndo: null,
      format: doc.format,
      pageCount: doc.pages || null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      status: 'ready',
      opts: {
        style: $('#optStyle').value,
        chunkChars,
        concurrency: Math.min(8, Math.max(1, parseInt($('#optConcurrency').value, 10) || 4)),
        glossary: $('#optGlossary').value.slice(0, 3000),
      },
      chapters: doc.chapters.map((c) => ({ title: c.title })),
      chunks: chunks.map(({ i, chapterIdx, chapterTitle, blocks, orig }) => ({ i, chapterIdx, blocks, orig, trans: null, status: 'pending' })),
    };
    await dbPut(job);
    toast(`Dokumen siap: ${fmtNum.format(job.chunks.reduce((a, c) => a + c.orig.length, 0))} karakter, ${fmtNum.format(job.chunks.length)} potongan.`, 'ok');
    location.hash = `#/job/${job.id}`;
  } catch (err) {
    toast(err.message || String(err), 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Siapkan Terjemahan';
  }
});

/* ============================ DAFTAR PEKERJAAN ============================ */

async function refreshJobs() {
  let jobs = [];
  try { jobs = (await dbAll()).sort((a, b) => b.createdAt - a.createdAt); } catch { /* IDB belum siap */ }
  const sec = $('#jobsSection');
  const list = $('#jobsList');
  list.innerHTML = '';
  if (!jobs.length) { sec.hidden = true; return; }
  sec.hidden = false;
  for (const j of jobs) {
    const done = j.chunks.filter((c) => c.status === 'done').length;
    const pct = j.chunks.length ? Math.round((done / j.chunks.length) * 100) : 0;
    const item = el('div', { class: 'job-item' },
      el('div', { class: 'ji-main', onclick: () => { location.hash = `#/job/${j.id}`; } },
        el('div', { class: 'ji-title' }, j.titleIndo || j.title),
        el('div', { class: 'ji-sub' },
          `${(j.format || '').toUpperCase()} · ${fmtNum.format(j.chunks.length)} potongan · ${STATUS_LABEL[j.status] || j.status} · ${fmtWhen(j.createdAt)}`),
        el('div', { class: 'ji-bar' }, el('div', { style: `width:${pct}%` }))
      ),
      el('div', { class: 'ji-actions' },
        el('a', { class: 'btn btn-sm', href: `#/job/${j.id}` }, j.status === 'ready' ? 'Mulai' : 'Buka'),
        el('button', {
          class: 'ji-del', title: 'Hapus dari riwayat',
          onclick: async (ev) => {
            ev.stopPropagation();
            if (!confirm(`Hapus "${j.titleIndo || j.title}" dari riwayat? Hasil terjemahannya juga terhapus dari peramban ini.`)) return;
            await dbDel(j.id);
            if (runners.get(j.id)) cancelJob(j);
            refreshJobs();
          },
        }, '✕')
      )
    );
    list.append(item);
  }
}

/* ============================ MESIN PENERJEMAHAN ============================ */

const runners = new Map(); // id -> { paused, cancel, job }

function jobStats(job) {
  const total = job.chunks.length;
  const done = job.chunks.filter((c) => c.status === 'done').length;
  const failed = job.chunks.filter((c) => c.status === 'failed').length;
  const pending = total - done - failed;
  return {
    total, done, failed, pending,
    percent: total ? Math.round((done / total) * 100) : 0,
    chars: job.chunks.reduce((a, c) => a + c.orig.length, 0),
    doneChars: job.chunks.filter((c) => c.status === 'done').reduce((a, c) => a + (c.trans || '').length, 0),
  };
}

async function persistJob(job) {
  job.updatedAt = Date.now();
  try { await dbPut(job); } catch (e) { console.warn('gagal simpan', e); }
}

async function startJob(job) {
  if (runners.get(job.id)) return;
  const state = { paused: false, cancel: false, job };
  runners.set(job.id, state);
  job.status = 'translating';
  renderJob(job);
  await persistJob(job);

  const rules = compileGlossary(job.opts.glossary);
  const saveEvery = 4;
  let sinceSave = 0;

  // terjemahkan judul buku sekali (kecil, cepat)
  if (!job.titleIndo && job.title && job.title.length < 200) {
    try { job.titleIndo = applyGlossary(await webTranslate(job.title), rules); } catch { /* biarkan */ }
    renderJob(job);
  }

  // terjemahkan judul judul bab dalam beberapa batch hemat (1-2 panggilan)
  const titles = job.chapters.map((c) => c.title).filter(Boolean);
  if (titles.length) {
    const batches = [];
    let cur = [];
    for (const t of titles) {
      if (t.length > 1100) { batches.push([t]); continue; }
      if (cur.length && cur.join('\n\n').length + t.length > 1100) { batches.push(cur); cur = [t]; }
      else cur.push(t);
    }
    if (cur.length) batches.push(cur);
    let bi = 0;
    const translated = [];
    for (const b of batches) {
      try {
        const out = await webTranslate(b.join('\n\n'));
        const paras = splitParas(out);
        for (let i = 0; i < b.length; i++) translated.push(paras[i] || b[i]);
      } catch {
        for (const t of b) translated.push(t);
      }
      if (++bi >= 4) break; // pengaman: jangan habiskan kuota untuk buku ratusan bab
    }
    job.chapters.forEach((ch, i) => { ch.titleIndo = translated[i] || ch.title; });
    renderJob(job);
  }

  const workers = Math.max(1, Math.min(8, job.opts.concurrency || 4));
  let next = 0;
  const feed = $('#feedList');
  const startedAt = Date.now();

  const worker = async () => {
    while (!state.cancel) {
      if (state.paused) return;
      const i = next++;
      if (i >= job.chunks.length) return;
      const chunk = job.chunks[i];
      if (chunk.status === 'done') continue;
      chunk.status = 'running';
      scheduleRender();
      try {
        chunk.trans = applyGlossary(await webTranslate(chunk.orig), rules);
        chunk.status = 'done';
        // umpan langsung (maks 4 baris)
        if (feed) {
          const row = el('div', { class: 'feed-item' },
            el('div', { class: 'fi-trans' }, chunk.trans.replace(/\s+/g, ' ').slice(0, 160) + '…'),
            el('div', { class: 'fi-orig' }, chunk.orig.replace(/\s+/g, ' ').slice(0, 160)));
          feed.prepend(row);
          while (feed.children.length > 4) feed.lastChild.remove();
          $('#liveFeed').hidden = false;
        }
      } catch (e) {
        chunk.status = 'failed';
        chunk.error = String(e.message || e).slice(0, 140);
      }
      scheduleRender();
      if (++sinceSave >= saveEvery) { sinceSave = 0; await persistJob(job); }
      await sleep(120);
    }
  };

  await Promise.all(Array.from({ length: workers }, worker));

  runners.delete(job.id);
  const st = jobStats(job);
  if (!state.cancel && !state.paused) {
    if (st.pending === 0 && st.failed === 0) {
      job.status = 'completed';
      toast(`Buku selesai diterjemahkan — ${st.done} potongan.`, 'ok');
    } else if (st.pending === 0 && st.done > 0) {
      job.status = 'paused';
      toast(`${st.failed} potongan gagal. Gunakan \u201cUlangi yang gagal\u201d.`, 'err');
    } else if (st.done === 0 && st.pending === 0) {
      job.status = 'error';
    }
  }
  await persistJob(job);
  renderJob(job);
}

function pauseJob(job) {
  const r = runners.get(job.id);
  if (r) { r.paused = true; }
  job.status = 'paused';
  persistJob(job).then(() => renderJob(job));
}

async function cancelJob(job) {
  const r = runners.get(job.id);
  if (r) { r.cancel = true; r.paused = false; }
  job.status = 'canceled';
  await persistJob(job);
  renderJob(job);
}

/* ============================ RENDER PEKERJAAN ============================ */

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; if (currentJob) renderJob(currentJob); });
}

function renderJob(job) {
  $('#jobTitle').textContent = job.titleIndo || job.title;
  if (job.titleIndo && job.titleIndo !== job.title) $('#jobTitle').title = job.title;

  const st = jobStats(job);
  const metaBits = [];
  metaBits.push((job.format || '').toUpperCase());
  if (job.pageCount) metaBits.push(`±${fmtNum.format(job.pageCount)} halaman`);
  metaBits.push(`${fmtNum.format(st.chars)} karakter`);
  metaBits.push(`${fmtNum.format(st.total)} potongan`);
  metaBits.push('dibuat ' + fmtWhen(job.createdAt));
  $('#jobMeta').textContent = metaBits.join(' · ');

  // badge status
  const chip = $('#statusChip');
  chip.textContent = STATUS_LABEL[job.status] || job.status;
  chip.className = 'status-chip s-' + job.status;

  $('#progressPct').textContent = st.percent + '%';
  $('#progressFill').style.width = st.percent + '%';
  $('#progressNote').textContent = job.status === 'translating'
    ? `${fmtNum.format(st.pending)} potongan tersisa · ${st.failed ? fmtNum.format(st.failed) + ' gagal · ' : ''}estimasi ${fmtDur((st.pending / (job.opts.concurrency || 4)) * 2.2)}`
    : (st.done ? `${fmtNum.format(st.done)} dari ${fmtNum.format(st.total)} potongan selesai` : '');

  // statistik
  const grid = $('#statsGrid');
  grid.innerHTML = '';
  const mkStat = (label, val) => grid.append(el('div', { class: 'stat' }, el('b', {}, String(val)), el('span', {}, label)));
  mkStat('Selesai', `${st.done}/${st.total}`);
  mkStat('Gagal', st.failed);
  mkStat('Tersisa', st.pending);
  mkStat('Karakter siap', fmtNum.format(st.doneChars));

  // kontrol
  const ctrl = $('#jobControls');
  ctrl.innerHTML = '';
  const running = runners.has(job.id);
  if (['ready', 'paused', 'canceled'].includes(job.status) || (!running && st.pending > 0)) {
    ctrl.append(el('button', { class: 'btn btn-primary', onclick: () => startJob(job) },
      job.status === 'ready' ? '▶ Mulai menerjemahkan' : '▶ Lanjutkan'));
  }
  if (running) {
    ctrl.append(el('button', { class: 'btn', onclick: () => pauseJob(job) }, '⏸ Jeda'));
    ctrl.append(el('button', { class: 'btn btn-danger', onclick: () => { if (confirm('Batalkan penerjemahan? Potongan yang sudah selesai tetap tersimpan.')) cancelJob(job); } }, '✕ Batalkan'));
  }
  if (st.failed > 0) {
    ctrl.append(el('button', {
      class: 'btn', onclick: async () => {
        for (const c of job.chunks) if (c.status === 'failed') c.status = 'pending';
        await persistJob(job);
        if (!runners.has(job.id)) startJob(job); else { const r = runners.get(job.id); r.paused = false; job.status = 'translating'; renderJob(job); }
      },
    }, '↻ Ulangi yang gagal'));
  }
  if (st.done > 0) {
    ctrl.append(el('span', { class: 'progress-note', style: 'align-self:center' }, 'Unduh hasilnya kapan saja di bawah — sebelum buku tuntas pun bisa.'));
  }

  fillChapterSelect(job);
}

function fillChapterSelect(job) {
  const sel = $('#chapterSelect');
  const prev = sel.value;
  sel.innerHTML = '';
  const chapters = job.chapters;
  job.chunks.forEach((c) => {
    if (chapters[c.chapterIdx].firstChunk === undefined) chapters[c.chapterIdx].firstChunk = c.i;
  });
  chapters.forEach((ch, idx) => {
    if (!job.chunks.some((c) => c.chapterIdx === idx)) return;
    const o = el('option', { value: ch.firstChunk ?? 0 }, `${idx + 1}. ${ch.titleIndo || ch.title}`.slice(0, 80));
    sel.append(o);
  });
  if (prev) sel.value = prev;
}

/* ============================ VIEW PEKERJAAN ============================ */

async function showJob(id) {
  $('#view-home').hidden = true;
  $('#view-job').hidden = false;
  window.scrollTo(0, 0);
  let job;
  try { job = await dbGet(id); } catch { /* abaikan */ }
  if (!job) {
    toast('Pekerjaan tidak ditemukan (mungkin dibuka dari peramban lain).', 'err');
    location.hash = '#/';
    return;
  }
  currentJob = job;
  currentChunk = Math.max(0, job.chunks.findIndex((c) => c.status !== 'done'));
  if (currentChunk < 0) currentChunk = 0;
  renderJob(job);
  loadChunk(currentChunk);
  // lanjutkan otomatis bila sempat jalan lalu halaman dimuat ulang
  if (job.status === 'translating') startJob(job);
}

/* ============================ PEMBACA ============================ */

$('#readerTabs').addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  $$('#readerTabs .tab').forEach((t) => t.classList.remove('active'));
  tab.classList.add('active');
  readerMode = tab.dataset.mode;
  loadChunk(currentChunk);
});

$('#chapterSelect').addEventListener('change', (e) => {
  currentChunk = parseInt(e.target.value, 10) || 0;
  loadChunk(currentChunk);
});
$('#prevChunk').addEventListener('click', () => { if (currentChunk > 0) { currentChunk--; loadChunk(currentChunk); } });
$('#nextChunk').addEventListener('click', () => {
  if (currentJob && currentChunk < currentJob.chunks.length - 1) { currentChunk++; loadChunk(currentChunk); }
});
$('#fontMinus').addEventListener('click', () => { fontSize = Math.max(13, fontSize - 1); loadChunk(currentChunk); });
$('#fontPlus').addEventListener('click', () => { fontSize = Math.min(26, fontSize + 1); loadChunk(currentChunk); });

function renderBlocks(chunk, mode) {
  const origParas = splitParas(chunk.orig);
  const transParas = chunk.trans ? splitParas(chunk.trans) : null;
  const aligned = transParas && transParas.length === origParas.length;
  const mkPara = (text, cls, type) => el(type === 'h' ? 'h5' : type === 'q' ? 'blockquote' : 'p', { class: 'rb-para ' + (cls || '') }, text);
  if (mode === 'side') {
    const wrap = el('div', { class: 'rb-side' });
    const left = el('div', { class: 'rb-col rb-orig' }, el('h4', {}, 'Teks Asli'));
    const right = el('div', { class: 'rb-col rb-trans' }, el('h4', {}, 'Terjemahan'));
    chunk.blocks.forEach((b, i) => {
      left.append(mkPara(b.text, '', b.type));
      const trans = chunk.trans ? (aligned ? transParas[i] : (i === 0 ? chunk.trans : null)) : null;
      if (trans) right.append(mkPara(trans, '', b.type));
    });
    if (!chunk.trans) right.append(el('div', { class: 'rb-pending' }, 'Potongan ini belum diterjemahkan.'));
    wrap.append(left, right);
    return wrap;
  }
  const wrap = el('div', {});
  chunk.blocks.forEach((b, i) => {
    if (mode === 'trans') {
      const trans = chunk.trans ? (aligned ? transParas[i] : (i === 0 ? chunk.trans : null)) : null;
      if (!trans) { wrap.append(el('div', { class: 'rb-pending' }, 'Potongan ini belum diterjemahkan.')); return; }
      wrap.append(mkPara(trans, 'rb-trans', b.type));
    } else {
      wrap.append(mkPara(b.text, 'rb-orig', b.type));
    }
  });
  return wrap;
}

function loadChunk(i) {
  if (!currentJob) return;
  const job = currentJob;
  const chunk = job.chunks[i];
  if (!chunk) return;
  currentChunk = i;
  $('#chunkLabel').textContent = `Potongan ${i + 1} dari ${job.chunks.length} — ${job.chapters[chunk.chapterIdx]?.titleIndo || job.chapters[chunk.chapterIdx]?.title || ''}`.slice(0, 90);
  const body = $('#readerBody');
  body.innerHTML = '';
  body.style.fontSize = fontSize + 'px';
  body.append(renderBlocks(chunk, readerMode));
  const sel = $('#chapterSelect');
  if (sel.value !== String(job.chapters.findIndex((c) => c.chapterIdx === chunk.chapterIdx))) {
    const firstChunk = job.chunks.find((c) => c.chapterIdx === chunk.chapterIdx);
    if (firstChunk) sel.value = String(firstChunk.i);
  }
}

// segarkan pembaca saat potongan ini selesai diterjemahkan
setInterval(() => {
  if (!currentJob) return;
  const c = currentJob.chunks[currentChunk];
  if (c && c.status === 'done' && $('#view-job').hidden === false) loadChunk(currentChunk);
}, 2500);

/* ============================ EKSPOR ============================ */

$$('.export-btn').forEach((btn) => btn.addEventListener('click', async () => {
  if (!currentJob) return;
  const fmt = btn.dataset.fmt;
  const st = jobStats(currentJob);
  if (!st.done) { toast('Belum ada bagian yang selesai diterjemahkan.', 'err'); return; }
  const bilingual = $('#bilingualToggle').checked;
  btn.disabled = true;
  try {
    const out = await EXPORTERS[fmt](currentJob, bilingual);
    const name = `${slug(currentJob.titleIndo || currentJob.title)}${bilingual ? '-dwibahasa' : ''}.${out.ext}`;
    downloadBlob(out.data, name);
    toast(`Berhasil diunduh: ${name}`, 'ok');
  } catch (e) {
    toast('Ekspor gagal: ' + (e.message || e), 'err');
  } finally {
    btn.disabled = false;
  }
}));

/* ============================ MULAI ============================ */

initFormats();
route();
probeRoutes().then(() => refreshRouteIndicator(false));
setInterval(() => refreshRouteIndicator(false), 5 * 60_000);
