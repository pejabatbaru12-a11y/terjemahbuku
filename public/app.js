// app.js — logika frontend TerjemahBuku
'use strict';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const fmt = new Intl.NumberFormat('id-ID');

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

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Cache-Control': 'no-cache' }, ...opts });
  let data = null;
  try { data = await res.json(); } catch { /* body non-JSON */ }
  if (!res.ok) throw new Error(data?.error || `Kesalahan HTTP ${res.status}`);
  return data;
}

// ================= GATEWAY TERJEMAHAN =================

const ENGINE_NAMES = { ai: 'AI Canggih (LLM)', google: 'Google Web' };

async function refreshGateway(force = false) {
  let info = { engines: {}, userKeyConfigured: false };
  try { info = await api(`/api/gateway${force ? '?force=1' : ''}`); } catch { /* abaikan */ }
  const aiOk = !!info.engines?.ai?.available;
  const gOk = !!info.engines?.google?.available;
  const anyOk = aiOk || gOk;
  const eps = Array.isArray(info.endpoints) ? info.endpoints : [];

  // kartu lencana kecil per-jalur — dipakai di popover & modal (satu sumber render)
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

  // daftar preset penyedia (Grok, Z.ai, OpenAI, Gemini, DeepSeek, Groq)
  if (Array.isArray(info.providers)) fillProviders(info.providers);

  const aiName = info.aiProviderLabel || 'AI Canggih (LLM)';

  const btn = $('#gwStatusBtn');
  btn.title = anyOk ? 'Gateway: Aktif — Gratis — arahkan kursor untuk rincian' : 'Gateway: Terputus — klik untuk pengaturan';
  btn.classList.toggle('on', anyOk);
  btn.classList.toggle('off', !anyOk);

  const banner = $('#configBanner');
  if (banner) banner.hidden = anyOk;

  // opsi mesin pada formulir unggah
  const aiOpt = $('#optEngine option[value="ai"]');
  if (aiOpt) {
    aiOpt.disabled = !aiOk;
    aiOpt.textContent = aiOk ? `${aiName} — paling halus` : 'AI — tidak aktif (atur kunci di Gateway)';
    if (!aiOk && $('#optEngine').value === 'ai') $('#optEngine').value = 'auto';
  }

  // daftar mesin di modal — rincian jalur disembunyikan di balik ikon panah
  const list = $('#gwEngines');
  if (list) {
    list.innerHTML = '';
    const mk = (ok, name, sub) => el('div', { class: `gw-engine ${ok ? 'ok' : 'off'}` },
      el('span', { class: 'dot' }),
      el('div', {}, el('b', {}, name), el('div', { class: 'gw-sub' }, sub)));
    list.append(mk(aiOk, aiName, aiOk
      ? (info.engines.ai.source === 'user' ? `aktif — kunci Anda (${aiName})` : 'aktif — bawaan platform, gratis')
      : 'tidak aktif — tambahkan kunci (mis. Grok) di pengaturan lanjutan di bawah'));
    list.append(mk(gOk, 'Web Gratis (multi-jalur)', gOk
      ? 'aktif — gratis, tanpa kunci, 6 jalur otomatis'
      : 'sedang menghubungi ulang jalur-jalur web…'));

    const routes = $('#gwRoutesBody');
    if (routes) {
      routes.innerHTML = '';
      if (eps.length) routes.append(chipsRow());
    }
  }

  // popover di balik ikon gateway — muncul saat kursor menyentuh ikon
  const tag = $('#gwPopTag');
  if (tag) {
    tag.textContent = anyOk ? 'Aktif — gratis' : 'Terputus';
    tag.classList.toggle('ok', anyOk);
    tag.classList.toggle('off', !anyOk);
  }
  const popEngines = $('#gwPopEngines');
  if (popEngines) {
    popEngines.innerHTML = '';
    const pill = (ok, name) => el('span', { class: `gw-pop-eng ${ok ? 'ok' : 'off'}` },
      el('span', { class: 'dot' }), name);
    popEngines.append(pill(aiOk, aiName), pill(gOk, 'Web Gratis (multi-jalur)'));
  }
  const popChips = $('#gwPopChips');
  if (popChips) {
    popChips.innerHTML = '';
    if (eps.length) popChips.append(chipsRow());
  }
  const line = $('#aiStatusLine');
  if (line) {
    line.textContent = anyOk
      ? `Mode otomatis memakai ${aiOk ? aiName : 'jalur web Google'} dan berpindah mesin otomatis bila salah satu gagal — buku selalu bisa selesai.`
      : 'Semua mesin gateway sedang tidak dapat dihubungi. Periksa koneksi lalu coba lagi.';
  }
  const del = $('#aiDeleteBtn');
  if (del) del.hidden = !info.userKeyConfigured;
  return info;
}

function openGatewaySettings(force) {
  $('#aiModal').hidden = false;
  refreshGateway(!!force);
}

function closeGatewaySettings() {
  $('#aiModal').hidden = true;
}

// ---------- preset penyedia AI (Grok, Z.ai, OpenAI, Gemini, DeepSeek, Groq) ----------
let providers = [];
function fillProviders(list) {
  providers = Array.isArray(list) && list.length ? list : providers;
  const sel = $('#aiProvider');
  if (!sel || !providers.length) return;
  sel.innerHTML = '';
  for (const p of providers) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.label + (p.model ? ` — ${p.model}` : '');
    sel.append(o);
  }
  applyProviderPreset(sel.value);
}

function applyProviderPreset(id) {
  const p = providers.find((x) => x.id === id);
  if (!p) return;
  const base = $('#aiBaseUrl');
  const model = $('#aiModel');
  const hint = $('#aiProviderHint');
  if (p.baseUrl) base.value = p.baseUrl;
  if (p.model) model.value = p.model;
  model.placeholder = p.model ? `mis. ${p.model}` : 'mis. grok-4-fast';
  if (hint) hint.textContent = p.hint || '';
}

$('#aiProvider')?.addEventListener('change', (e) => applyProviderPreset(e.target.value));

$('#aiModal')?.addEventListener('click', (e) => {
  if (e.target === $('#aiModal')) closeGatewaySettings();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#aiModal').hidden) closeGatewaySettings();
});

$('#aiForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#aiSaveBtn');
  btn.disabled = true;
  btn.textContent = 'Menguji koneksi…';
  try {
    await api('/api/ai-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: $('#aiProvider')?.value || 'custom',
        baseUrl: $('#aiBaseUrl').value.trim(),
        model: $('#aiModel').value.trim(),
        apiKey: $('#aiApiKey').value.trim(),
      }),
    });
    toast('Mesin AI tersimpan dan berfungsi. Gateway kini memakai AI Anda.', 'ok');
    $('#aiApiKey').value = '';
    await refreshGateway(true);
    if (currentJob) {
      try {
        const j = await api(`/api/jobs/${currentJob.id}`);
        currentJob = j; renderJob(j);
      } catch { /* abaikan */ }
    }
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan & Uji';
  }
});

$('#aiDeleteBtn')?.addEventListener('click', async () => {
  try {
    await api('/api/ai-config', { method: 'DELETE' });
    toast('Kunci tersimpan dihapus. Gateway kembali memakai mesin gratis bawaan.', 'ok');
    await refreshGateway(true);
  } catch (e) { toast(e.message, 'err'); }
});

// ================= ROUTER =================

let currentJob = null;   // data job yang sedang dilihat
let sse = null;
let pollTimer = null;
let currentChunk = 0;
let readerMode = 'side';
let fontSize = 17;

function route() {
  const h = location.hash;
  const m = /^#\/job\/([a-f0-9]+)/.exec(h);
  if (m) showJob(m[1]);
  else showHome();
}

window.addEventListener('hashchange', route);

function showHome() {
  teardownJob();
  $('#view-job').hidden = true;
  $('#view-home').hidden = false;
  refreshJobs();
}

function scrollToJobs(e) {
  e?.preventDefault();
  $('#jobsSection')?.scrollIntoView({ behavior: 'smooth' });
}

// ================= FORMAT BADGES =================

async function initFormats() {
  try {
    const { formats } = await api('/api/formats');
    const box = $('#formatBadges');
    box.innerHTML = '';
    for (const f of formats) {
      box.append(el('span', { class: 'format-badge', title: f.desc }, f.label));
    }
  } catch { /* abaikan */ }
}

// ================= UPLOAD =================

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
  e.preventDefault();
  dz.classList.remove('dragover');
  const f = e.dataTransfer.files?.[0];
  if (f) setSelectedFile(f);
});
fileInput.addEventListener('change', () => setSelectedFile(fileInput.files?.[0] || null));

$('#uploadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!selectedFile) return;
  const btn = $('#uploadBtn');
  btn.disabled = true;
  btn.textContent = 'Menganalisis dokumen…';
  try {
    const fd = new FormData();
    fd.append('file', selectedFile);
    fd.append('style', $('#optStyle').value);
    fd.append('concurrency', $('#optConcurrency').value);
    fd.append('chunkChars', $('#optChunk').value);
    fd.append('glossary', $('#optGlossary').value);
    fd.append('engine', $('#optEngine').value || 'auto');
    const job = await api('/api/upload', { method: 'POST', body: fd });
    toast(`Dokumen siap: ${fmt.format(job.totalChars)} karakter, ${fmt.format(job.chunkCount)} potongan.`, 'ok');
    location.hash = `#/job/${job.id}`;
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unggah & Siapkan Terjemahan';
  }
});

// ================= DAFTAR PEKERJAAN =================

const STATUS_LABEL = {
  ready: 'Siap dimulai',
  translating: 'Sedang menerjemahkan',
  paused: 'Dijeda',
  completed: 'Selesai',
  canceled: 'Dibatalkan',
  error: 'Gagal',
};

async function refreshJobs() {
  try {
    const { jobs } = await api('/api/jobs');
    const sec = $('#jobsSection');
    const list = $('#jobsList');
    list.innerHTML = '';
    if (jobs.length === 0) { sec.hidden = true; return; }
    sec.hidden = false;
    for (const j of jobs) {
      const pct = j.stats?.percent ?? 0;
      const item = el('div', { class: 'job-item' },
        el('div', {
          class: 'ji-main',
          onclick: () => { location.hash = `#/job/${j.id}`; },
        },
          el('div', { class: 'ji-title' }, j.titleIndo || j.title),
          el('div', { class: 'ji-sub' },
            `${j.format.toUpperCase()} · ±${fmt.format(j.pageCount)} halaman · ${STATUS_LABEL[j.status] || j.status} · ${fmtWhen(j.createdAt)}`),
          el('div', { class: 'ji-bar' }, el('div', { style: `width:${pct}%` }))
        ),
        el('div', { class: 'ji-actions' },
          (j.stats?.doneChunks || 0) > 0
            ? el('a', { class: 'btn btn-sm', href: `baca.html?id=${j.id}`, target: '_blank', rel: 'noopener', title: 'Baca sebagai buku' }, '📖 Baca')
            : null,
          el('a', { class: 'btn btn-sm', href: `#/job/${j.id}` }, j.status === 'ready' ? 'Mulai' : 'Buka')
        )
      );
      list.append(item);
    }
  } catch { /* abaikan */ }
}

// ================= VIEW PEKERJAAN =================

function teardownJob() {
  if (sse) { sse.close(); sse = null; }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  currentJob = null;
}

async function showJob(id) {
  teardownJob();
  $('#view-home').hidden = true;
  $('#view-job').hidden = false;
  window.scrollTo(0, 0);

  let job;
  try {
    job = await api(`/api/jobs/${id}`);
  } catch (e) {
    toast(e.message, 'err');
    location.hash = '#/';
    return;
  }
  currentJob = job;
  currentChunk = firstUntranslated(job);
  renderJob(job);
  connectSSE(job.id);
  loadChunk(currentChunk);

  // bila sudah selesai, tidak perlu polling
  if (job.status !== 'translating' && job.status !== 'ready') {
    pollTimer = setInterval(async () => {
      try {
        const j = await api(`/api/jobs/${id}`);
        if (j.updatedAt !== currentJob.updatedAt) { currentJob = j; renderJob(j); }
        if (j.status === 'completed' || j.status === 'canceled') { clearInterval(pollTimer); pollTimer = null; }
      } catch { /* abaikan */ }
    }, 8000);
  }
}

function firstUntranslated(job) {
  const idx = (job.chunkStatuses || []).findIndex((s) => s !== 'done');
  return idx === -1 ? 0 : idx;
}

function renderJob(job) {
  $('#jobTitle').textContent = job.titleIndo || job.title;
  if (job.titleIndo && job.titleIndo !== job.title) {
    $('#jobTitle').title = job.title;
  }
  const metaBits = [];
  if (job.author) metaBits.push(`oleh ${job.author}`);
  metaBits.push(`Berkas: ${job.fileName}`);
  metaBits.push(`${fmt.format(job.totalChars)} karakter`);
  metaBits.push(`±${fmt.format(job.pageCount)} halaman`);
  metaBits.push(`${fmt.format(job.chunkCount)} potongan`);
  if (job.chapterCount > 1) metaBits.push(`${job.chapterCount} bagian`);
  $('#jobMeta').textContent = metaBits.join(' · ');

  const badges = $('#jobBadges');
  badges.innerHTML = '';
  badges.append(el('span', { class: 'chip' }, job.format.toUpperCase()));
  badges.append(el('span', { class: 'chip' }, `Gaya: ${({ alamiah: 'Alamiah', formal: 'Formal', santai: 'Santai', sastra: 'Sastra' })[job.options?.style] || 'Alamiah'}`));
  badges.append(el('span', { class: 'chip' }, `Mesin: ${({ auto: 'Otomatis', ai: 'AI Canggih', google: 'Google' })[job.options?.engine] || 'Otomatis'}`));

  renderStatus(job);
  renderControls(job);
  renderChapters(job);
  const openBook = $('#openBookBtn');
  if (openBook) {
    openBook.hidden = !((job.stats?.doneChunks || 0) > 0);
    openBook.href = `baca.html?id=${job.id}`;
  }
}

function renderStatus(job) {
  const chip = $('#statusChip');
  chip.className = `status-chip s-${job.status}`;
  chip.textContent = STATUS_LABEL[job.status] || job.status;

  const s = job.stats;
  const pct = s ? s.percent : 0;
  $('#progressPct').textContent = (pct % 1 === 0 ? pct.toFixed(0) : pct.toFixed(1)).replace('.', ',') + '%';
  $('#progressFill').style.width = pct + '%';
  $('#progressNote').textContent = job.note || '';

  const grid = $('#statsGrid');
  grid.innerHTML = '';
  if (!s) { grid.append(el('div', { class: 'stat' }, el('b', {}, '—'), el('span', {}, 'Belum dimulai'))); return; }
  const cells = [
    [`${fmt.format(s.doneChunks)} / ${fmt.format(currentJob.chunkCount)}`, 'Potongan selesai'],
    [`${fmt.format(s.doneChars)} karakter`, 'Sudah diterjemahkan'],
    [s.speed > 0 ? `${fmt.format(Math.round(s.speed * 60))} ktk/mnt` : '—', 'Kecepatan'],
    [job.status === 'translating' ? fmtDur(s.eta) : (job.status === 'completed' ? 'Selesai' : '—'), 'Perkiraan selesai'],
  ];
  if (s.errorChunks > 0) cells.push([fmt.format(s.errorChunks), 'Potongan gagal']);
  if (s.engines && s.engines.ai > 0 && s.engines.google > 0) {
    cells.push([`AI ×${fmt.format(s.engines.ai)} · Google ×${fmt.format(s.engines.google)}`, 'Mesin dipakai']);
  }
  for (const [b, span] of cells) grid.append(el('div', { class: 'stat' }, el('b', {}, b), el('span', {}, span)));

  const feed = $('#liveFeed');
  if (job.status === 'translating') feed.hidden = false; else feed.hidden = true;
}

function renderControls(job) {
  const c = $('#jobControls');
  c.innerHTML = '';
  const ctl = (label, cls, fn, primary) =>
    el('button', { class: `btn ${primary ? 'btn-primary' : ''} ${cls || ''}`, onclick: fn }, label);

  const canRead = (job.stats?.doneChunks || 0) > 0;
  if (canRead) {
    c.append(el('a', {
      class: 'btn btn-primary',
      href: `baca.html?id=${job.id}`,
      target: '_blank', rel: 'noopener',
      title: 'Buka tampilan buku yang rapi — sesuai tata letak asli',
    }, '📖 Baca sebagai Buku'));
  }

  if (job.status === 'ready') {
    c.append(ctl('▶ Mulai Menerjemahkan', '', () => jobAction('start'), !canRead));
  } else if (job.status === 'translating') {
    c.append(ctl('⏸ Jeda', '', () => jobAction('pause')));
    c.append(ctl('✕ Batalkan', 'btn-danger', () => jobAction('cancel')));
  } else if (job.status === 'paused' || job.status === 'canceled') {
    const anyPending = (job.chunkStatuses || []).some((s) => s === 'pending' || s === 'error');
    const needGateway = /(tidak tersedia|tidak dapat dihubungi|Gateway|gateway)/.test(job.note || '');
    if (needGateway) {
      c.append(ctl('⚙ Periksa Gateway', '', () => openGatewaySettings(true), true));
    }
    if (anyPending) c.append(ctl('▶ Lanjutkan', '', () => jobAction('start'), !needGateway && !canRead));
    else c.append(ctl('✔ Tandai Selesai', '', async () => { await api(`/api/jobs/${job.id}`, { method: 'DELETE' }); toast('Dihapus dari riwayat.', 'ok'); location.hash = '#/'; }, false));
  }

  const errCount = job.stats?.errorChunks || 0;
  if (errCount > 0 && job.status !== 'translating') {
    c.append(ctl(`↻ Coba lagi yang gagal (${errCount})`, '', () => jobAction('retry')));
  }
  if (job.status === 'completed' || job.stats?.doneChunks > 0) {
    c.append(ctl('⤓ Ekspor sekarang', '', () => $('#exportCardAnchor') || document.querySelector('.export-card').scrollIntoView({ behavior: 'smooth' })));
  }
  c.append(ctl('🗑 Hapus dari riwayat', 'btn-danger', async () => {
    if (!confirm('Hapus pekerjaan ini beserta hasil terjemahannya?')) return;
    try {
      await api(`/api/jobs/${job.id}`, { method: 'DELETE' });
      toast('Pekerjaan dihapus.', 'ok');
      location.hash = '#/';
    } catch (e) { toast(e.message, 'err'); }
  }));
}

async function jobAction(action) {
  if (!currentJob) return;
  try {
    await api(`/api/jobs/${currentJob.id}/${action}`, { method: 'POST' });
    const j = await api(`/api/jobs/${currentJob.id}`);
    currentJob = j;
    renderJob(j);
    if (action === 'start') { connectSSE(j.id); toast('Penerjemahan dimulai.', 'ok'); }
    if (action === 'pause') toast('Dijeda. Klik Lanjutkan kapan saja.');
    if (action === 'cancel') toast('Dibatalkan.');
  } catch (e) {
    toast(e.message, 'err');
  }
}

// ---------- SSE ----------

function connectSSE(id) {
  if (sse) { sse.close(); sse = null; }
  try {
    sse = new EventSource(`/api/jobs/${id}/events`);
  } catch { return; }
  sse.onmessage = (ev) => {
    if (!currentJob || currentJob.id !== id) return;
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'snapshot' || msg.type === 'status') {
      currentJob.status = msg.status;
      currentJob.note = msg.note || null;
      if (msg.stats) currentJob.stats = msg.stats;
      renderStatus(currentJob);
      renderControls(currentJob);
      if (msg.status === 'completed') {
        toast('Terjemahan selesai! Selamat membaca.', 'ok');
        refreshCurrentChunks();
      }
    } else if (msg.type === 'progress') {
      currentJob.stats = msg.stats;
      if (currentJob.chunkStatuses && currentJob.chunkStatuses[msg.i]) currentJob.chunkStatuses[msg.i] = 'done';
      renderStatus(currentJob);
      addFeed(msg.snippet);
      maybeRefreshReader(msg.i);
    } else if (msg.type === 'titles') {
      if (msg.titleIndo) currentJob.titleIndo = msg.titleIndo;
      if (currentJob.chapters && msg.chapters) {
        for (const u of msg.chapters) {
          const ch = currentJob.chapters.find((c) => c.index === u.index);
          if (ch && u.titleIndo) ch.titleIndo = u.titleIndo;
        }
      }
      renderJob(currentJob);
    } else if (msg.type === 'chunkError') {
      if (currentJob.chunkStatuses && currentJob.chunkStatuses[msg.i]) currentJob.chunkStatuses[msg.i] = 'error';
      if (msg.stats) currentJob.stats = msg.stats;
      renderStatus(currentJob);
    }
  };
  sse.onerror = () => { /* EventSource reconnect otomatis */ };
}

function addFeed(snippet) {
  if (!snippet) return;
  const list = $('#feedList');
  const item = el('div', { class: 'feed-item' },
    el('div', { class: 'fi-trans' }, snippet.translated || ''),
    el('div', { class: 'fi-orig' }, snippet.original || '')
  );
  list.prepend(item);
  while (list.children.length > 4) list.lastChild.remove();
}

async function refreshCurrentChunks() {
  try {
    const j = await api(`/api/jobs/${currentJob.id}`);
    currentJob = j;
    renderJob(j);
    loadChunk(currentChunk);
  } catch { /* abaikan */ }
}

// ---------- reader ----------

function renderChapters(job) {
  const sel = $('#chapterSelect');
  const prev = sel.value;
  sel.innerHTML = '';
  if (!job.chapters || job.chapters.length <= 1) {
    sel.hidden = true;
    return;
  }
  sel.hidden = false;
  job.chapters.forEach((ch) => {
    sel.append(el('option', { value: ch.chunkStart }, ch.titleIndo || ch.title));
  });
  sel.onchange = () => { loadChunk(parseInt(sel.value, 10)); };
  if (prev) sel.value = prev;
}

$('#readerTabs').addEventListener('click', (e) => {
  const t = e.target.closest('.tab');
  if (!t) return;
  $$('#readerTabs .tab').forEach((x) => x.classList.remove('active'));
  t.classList.add('active');
  readerMode = t.dataset.mode;
  loadChunk(currentChunk);
});

$('#prevChunk').addEventListener('click', () => { if (currentChunk > 0) loadChunk(currentChunk - 1); });
$('#nextChunk').addEventListener('click', () => {
  if (currentJob && currentChunk < currentJob.chunkCount - 1) loadChunk(currentChunk + 1);
});
$('#fontMinus').addEventListener('click', () => { fontSize = Math.max(13, fontSize - 1); $('#readerBody').style.fontSize = fontSize + 'px'; });
$('#fontPlus').addEventListener('click', () => { fontSize = Math.min(26, fontSize + 1); $('#readerBody').style.fontSize = fontSize + 'px'; });

let chunkCache = new Map();

function maybeRefreshReader(i) {
  // perbarui tampilan bila potongan yang sedang dibaca barusan selesai
  const near = Math.abs(i - currentChunk) <= 1;
  if (near || (readerMode !== 'orig' && i === currentChunk)) loadChunk(currentChunk);
}

async function loadChunk(i) {
  if (!currentJob) return;
  i = Math.max(0, Math.min(i, currentJob.chunkCount - 1));
  currentChunk = i;
  $('#chunkLabel').textContent = `Potongan ${i + 1} dari ${currentJob.chunkCount}`;
  const sel = $('#chapterSelect');
  if (!sel.hidden && currentJob.chapters) {
    const ch = currentJob.chapters.find((c) => i >= c.chunkStart && i <= c.chunkEnd);
    if (ch) sel.value = String(ch.chunkStart);
  }

  const body = $('#readerBody');
  body.style.fontSize = fontSize + 'px';
  body.innerHTML = '';

  let chunk = chunkCache.get(i);
  if (!chunk || (chunk.status !== 'done' && (currentJob.chunkStatuses?.[i] === 'done'))) {
    try {
      const r = await api(`/api/jobs/${currentJob.id}/chunks?from=${i}&to=${i}`);
      chunk = r.chunks?.[0] || null;
      if (chunk) chunkCache.set(i, chunk);
    } catch { /* abaikan */ }
  }
  if (!chunk) {
    body.append(el('div', { class: 'rb-pending' }, 'Memuat…'));
    return;
  }

  const origParas = String(chunk.text || '').split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  const transParas = chunk.translated ? String(chunk.translated).split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean) : null;
  const aligned = transParas && transParas.length === origParas.length;

  if (readerMode === 'orig') {
    const col = el('div', { class: 'rb-col rb-orig' }, el('h4', {}, 'Teks asli'));
    origParas.forEach((p) => col.append(el('p', { class: 'rb-para' }, p)));
    body.append(col);
    return;
  }
  if (readerMode === 'trans') {
    if (!chunk.translated) { renderPending(body, chunk); return; }
    const col = el('div', { class: 'rb-col rb-trans' }, el('h4', {}, 'Terjemahan Bahasa Indonesia'));
    (aligned ? transParas : String(chunk.translated).split(/\n\s*\n/).filter(Boolean)).forEach((p) => col.append(el('p', { class: 'rb-para' }, p)));
    body.append(col);
    return;
  }
  // berdampingan
  const left = el('div', { class: 'rb-col rb-orig' }, el('h4', {}, 'Teks asli'));
  const right = el('div', { class: 'rb-col rb-trans' }, el('h4', {}, 'Terjemahan'));
  origParas.forEach((p) => left.append(el('p', { class: 'rb-para' }, p)));
  if (!chunk.translated) {
    renderPending(body, chunk);
    return;
  }
  const tp = String(chunk.translated).split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  tp.forEach((p) => right.append(el('p', { class: 'rb-para' }, p)));
  body.append(el('div', { class: 'rb-side' }, left, right));
}

function renderPending(body, chunk) {
  const st = chunk.status;
  if (st === 'error') {
    body.append(el('div', { class: 'rb-error' }, 'Potongan ini gagal diterjemahkan. Gunakan tombol "Coba lagi yang gagal" di panel atas.'));
  } else {
    body.append(el('div', { class: 'rb-pending' }, 'Bagian ini belum diterjemahkan' + (currentJob.status === 'ready' ? ' — klik "Mulai Menerjemahkan" untuk memulai.' : '. Proses berjalan — halaman ini akan terisi otomatis.')));
  }
}

// ---------- ekspor ----------

$$('.export-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    if (!currentJob) return;
    const fmtKey = btn.dataset.fmt;
    const bilingual = $('#bilingualToggle').checked ? 1 : 0;
    const url = `/api/jobs/${currentJob.id}/export?format=${fmtKey}&bilingual=${bilingual}`;
    const a = el('a', { href: url, download: '' });
    document.body.append(a);
    a.click();
    a.remove();
    toast(`Mengunduh ${fmtKey.toUpperCase()}${bilingual ? ' (dwibahasa)' : ''}…`, 'ok');
  });
});

// ================= EFEK 3D — kartu miring mengikuti kursor =================

function initTilt() {
  if (!window.matchMedia) return;
  if (!matchMedia('(pointer: fine)').matches) return;         // sentuhan: tanpa tilt
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; // aksesibilitas
  const MAX = 3.2; // derajat kemiringan maksimum
  for (const card of document.querySelectorAll('.tilt')) {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      card.style.transform = `perspective(950px) rotateX(${(-y * MAX).toFixed(2)}deg) rotateY(${(x * MAX).toFixed(2)}deg) translateY(-2px)`;
    });
    card.addEventListener('pointerleave', () => { card.style.transform = ''; });
  }
}

// ================= INIT =================

initFormats();
initTilt();
refreshGateway();
route();
