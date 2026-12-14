// jobs.js — manajemen pekerjaan terjemahan: persistensi, worker pool, SSE
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, jobDir, chunkPath, saveAssets } from './storage.js';
import { chunkChapterText, chunkChapterBlocks } from './chunker.js';
import { translateText, translateBookTitles } from './gateway.js';

const jobs = new Map();          // id -> objek job (meta + chunkMetas)
const runtimes = new Map();      // id -> runtime pool

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

async function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(data));
  await fsp.rename(tmp, file);
}

function serializeJob(job) {
  return {
    id: job.id, title: job.title, author: job.author,
    titleIndo: job.titleIndo || null, titlesDone: !!job.titlesDone,
    fileName: job.fileName, format: job.format,
    createdAt: job.createdAt, updatedAt: job.updatedAt,
    options: job.options, status: job.status,
    chapters: job.chapters,
    assets: job.assets || [], cover: job.cover || null,
    chunkCount: job.chunkCount, totalChars: job.totalChars, pageCount: job.pageCount,
    stats: job.stats, note: job.note || null,
    pauseReason: job.pauseReason || null,
  };
}

function markDirty(id, immediate = false) {
  const job = jobs.get(id);
  if (!job) return;
  job.updatedAt = Date.now();
  const rt = ensureRuntime(id);
  const save = () => {
    const j = jobs.get(id);
    if (j) fsp.writeFile(path.join(jobDir(id), 'meta.json'), JSON.stringify({ ...serializeJob(j), chunkMetas: j.chunkMetas })).catch(() => {});
  };
  if (immediate) {
    clearTimeout(rt.saveTimer);
    rt.saveTimer = null;
    save();
    return;
  }
  if (!rt.saveTimer) {
    rt.saveTimer = setTimeout(() => {
      rt.saveTimer = null;
      save();
    }, 2500);
  }
}

// ---------- runtime ----------

function ensureRuntime(id) {
  let rt = runtimes.get(id);
  if (!rt) {
    rt = {
      running: false, stopRequested: false, stopReason: null,
      nextIndex: 0, activeWorkers: 0,
      clients: new Set(), heartbeat: null, saveTimer: null,
      activeSince: 0, accumulatedMs: 0,
    };
    runtimes.set(id, rt);
  }
  return rt;
}

function broadcast(id, obj) {
  const rt = runtimes.get(id);
  if (!rt || rt.clients.size === 0) return;
  const payload = `data: ${JSON.stringify(obj)}\n\n`;
  for (const res of rt.clients) {
    try { res.write(payload); } catch { /* koneksi mati */ }
  }
}

function activeMs(id) {
  const rt = runtimes.get(id);
  if (!rt) return 0;
  return rt.accumulatedMs + (rt.activeWorkers > 0 ? Date.now() - rt.activeSince : 0);
}

function speedCharsPerSec(id) {
  const job = jobs.get(id);
  if (!job) return 0;
  const ms = activeMs(id);
  if (ms < 5000 || !job.stats.doneChars) return 0;
  return job.stats.doneChars / (ms / 1000);
}

function etaSeconds(id) {
  const job = jobs.get(id);
  if (!job) return null;
  const sp = speedCharsPerSec(id);
  if (!sp) return null;
  const remaining = job.totalChars - job.stats.doneChars;
  return remaining > 0 ? Math.round(remaining / sp) : 0;
}

function statsView(id) {
  const job = jobs.get(id);
  return {
    ...job.stats,
    activeMs: activeMs(id),
    speed: +(speedCharsPerSec(id) || 0).toFixed(1),
    eta: etaSeconds(id),
    percent: job.totalChars ? Math.min(100, Math.round((job.stats.doneChars / job.totalChars) * 1000) / 10) : 0,
    engines: { ai: job.stats.aiChunks || 0, google: job.stats.googleChunks || 0 },
  };
}

export function jobSummary(job) {
  return {
    id: job.id, title: job.title, titleIndo: job.titleIndo || null, author: job.author, format: job.format,
    fileName: job.fileName, status: job.status, createdAt: job.createdAt, updatedAt: job.updatedAt,
    chunkCount: job.chunkCount, totalChars: job.totalChars, pageCount: job.pageCount,
    chapterCount: job.chapters.length, options: job.options,
    stats: job.stats ? { ...statsView(job.id) } : null,
    note: job.note || null,
    pauseReason: job.pauseReason || null,
  };
}

// ---------- pembuatan pekerjaan ----------

export async function createJob(doc, fileName, options) {
  const id = crypto.randomBytes(8).toString('hex');
  const dir = jobDir(id);
  await fsp.mkdir(path.join(dir, 'chunks'), { recursive: true });

  // simpan gambar-gambar buku (aset) — dipakai pembaca & ekspor
  const assetMetas = await saveAssets(id, doc.assets || []);

  const chunkMetas = [];
  const chunkWrites = [];
  let idx = 0;
  const chapters = [];
  for (const ch of doc.chapters) {
    const hasBlocks = Array.isArray(ch.blocks) && ch.blocks.length > 0;
    let parts;
    let lightBlocks = null;
    if (hasBlocks) {
      // mode peka-tata-letak: chunk membawa paraMap → indeks blok asal tiap paragraf
      const r = chunkChapterBlocks(ch.blocks, options.chunkChars);
      parts = r.chunks;
      lightBlocks = ch.blocks.map((b) => ({
        tag: b.tag,
        emph: b.emph || null,
        list: b.list || null,
        olStart: b.olStart ?? null,
        src: b.src || null,
        alt: b.alt || null,
        mono: !!b.mono,
      }));
    } else {
      parts = chunkChapterText(ch.text, options.chunkChars).map((text) => ({ text, paraMap: null, blockStart: null, blockEnd: null }));
    }
    const start = idx;
    for (const part of parts) {
      chunkMetas.push({ chars: part.text.length, chapterIndex: ch.index, status: 'pending' });
      chunkWrites.push(
        fsp.writeFile(chunkPath(id, idx), JSON.stringify({
          i: idx, chapterIndex: ch.index, text: part.text, chars: part.text.length,
          translated: null, status: 'pending', attempts: 0,
          blockStart: part.blockStart ?? null, blockEnd: part.blockEnd ?? null,
          paraMap: Array.isArray(part.paraMap) ? part.paraMap : null,
        }))
      );
      idx++;
    }
    chapters.push({ index: ch.index, title: ch.title, chunkStart: start, chunkEnd: idx - 1, blocks: lightBlocks });
  }
  if (idx === 0) throw new Error('Tidak ada teks untuk diterjemahkan.');
  await Promise.all(chunkWrites);

  const job = {
    id,
    title: doc.title, author: doc.author,
    fileName, format: doc.format,
    createdAt: Date.now(), updatedAt: Date.now(),
    options, status: 'ready',
    chapters, chunkCount: idx,
    assets: assetMetas, cover: doc.cover || null,
    totalChars: chunkMetas.reduce((a, c) => a + c.chars, 0),
    pageCount: doc.pageCount,
    chunkMetas,
    stats: { doneChunks: 0, errorChunks: 0, doneChars: 0, startedAt: null, finishedAt: null },
    note: null,
  };
  jobs.set(id, job);
  await writeAtomic(path.join(dir, 'meta.json'), { ...serializeJob(job), chunkMetas: job.chunkMetas });
  return job;
}

// ---------- muat pekerjaan saat server mulai ----------

export async function loadJobs() {
  let entries = [];
  try { entries = await fsp.readdir(DATA_DIR, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try {
      const raw = JSON.parse(await fsp.readFile(path.join(DATA_DIR, e.name, 'meta.json'), 'utf8'));
      // status berjalan saat server mati → tandai jeda agar bisa dilanjutkan
      let note = raw.note || null;
      if (raw.status === 'translating') {
        raw.status = 'paused';
        note = 'Proses terputus (server dimulai ulang). Klik "Lanjutkan" untuk meneruskan.';
      }
      // bangun ulang status chunk dari berkas chunk (sumber kebenaran, tahan-meta-rusak)
      const chunkCount = raw.chunkCount || raw.chunkMetas?.length || 0;
      const chunkMetas = [];
      const stats = { doneChunks: 0, errorChunks: 0, doneChars: 0, aiChunks: 0, googleChunks: 0, startedAt: raw.stats?.startedAt || null, finishedAt: raw.stats?.finishedAt || null };
      for (let i = 0; i < chunkCount; i++) {
        let status = 'pending';
        let chars = raw.chunkMetas?.[i]?.chars || 0;
        let chapterIndex = raw.chunkMetas?.[i]?.chapterIndex ?? 0;
        try {
          const c = JSON.parse(await fsp.readFile(chunkPath(raw.id, i), 'utf8'));
          status = c.status === 'done' ? 'done' : (c.status === 'error' ? 'error' : 'pending');
          chars = c.chars ?? chars;
          chapterIndex = c.chapterIndex ?? chapterIndex;
          if (status === 'done') {
            if (c.engine === 'ai') stats.aiChunks++;
            else if (c.engine === 'google') stats.googleChunks++;
          }
        } catch {
          status = 'error';
        }
        chunkMetas.push({ chars, chapterIndex, status });
        if (status === 'done') { stats.doneChunks++; stats.doneChars += chars || 0; }
        else if (status === 'error') stats.errorChunks++;
      }
      raw.chunkCount = chunkCount;
      raw.chunkMetas = chunkMetas;
      raw.stats = stats;
      jobs.set(raw.id, { ...raw, chunkMetas, note });
    } catch { /* lewati folder rusak */ }
  }
}

// ---------- akses ----------

export function listJobs() {
  return [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt).map(jobSummary);
}

export function getJob(id) { return jobs.get(id) || null; }

export async function readChunk(id, i) {
  return JSON.parse(await fsp.readFile(chunkPath(id, i), 'utf8'));
}

export async function readChunksRange(id, from, to) {
  const job = jobs.get(id);
  if (!job) return [];
  const out = [];
  for (let i = Math.max(0, from); i <= Math.min(to, job.chunkCount - 1); i++) {
    try { out.push(await readChunk(id, i)); } catch { /* lewati */ }
  }
  return out;
}

export async function deleteJob(id) {
  const job = jobs.get(id);
  if (!job) return false;
  const rt = runtimes.get(id);
  if (rt) {
    rt.stopRequested = true;
    rt.stopReason = 'cancel';
    clearInterval(rt.heartbeat);
    clearTimeout(rt.saveTimer);
    for (const res of rt.clients) { try { res.end(); } catch {} }
    runtimes.delete(id);
  }
  jobs.delete(id);
  await fsp.rm(jobDir(id), { recursive: true, force: true });
  return true;
}

// ---------- runner (worker pool) ----------

function pickNextPending(job) {
  const rt = ensureRuntime(job.id);
  while (rt.nextIndex < job.chunkCount) {
    const i = rt.nextIndex++;
    if (job.chunkMetas[i].status === 'pending') return i;
  }
  return null;
}

export async function startJob(id) {
  const job = jobs.get(id);
  if (!job) throw new Error('Pekerjaan tidak ditemukan.');
  const rt = ensureRuntime(id);
  if (rt.running) {
    // worker masih hidup (sedang menguras sisa potongan setelah jeda/batal)
    // → batalkan permintaan stop agar mereka terus bekerja
    if (rt.stopRequested) {
      rt.stopRequested = false;
      rt.stopReason = null;
      job.status = 'translating';
      job.note = null;
      job.pauseReason = null;
      markDirty(id, true);
      broadcast(id, { type: 'status', status: 'translating', stats: statsView(id) });
      return { alreadyRunning: true, resumed: true };
    }
    return { alreadyRunning: true };
  }

  const hasWork = job.chunkMetas.some((c) => c.status === 'pending' || c.status === 'error');
  if (!hasWork) {
    job.status = 'completed';
    if (!job.stats.finishedAt) job.stats.finishedAt = Date.now();
    markDirty(id, true);
    broadcast(id, { type: 'status', status: 'completed', stats: statsView(id) });
    return { started: false, completed: true };
  }

  rt.running = true;
  rt.stopRequested = false;
  rt.stopReason = null;
  rt.nextIndex = 0;
  job.status = 'translating';
  job.note = null;
  job.pauseReason = null;
  if (!job.stats.startedAt) job.stats.startedAt = Date.now();
  job.stats.finishedAt = null;
  markDirty(id, true);
  broadcast(id, { type: 'status', status: 'translating', stats: statsView(id) });

  translateTitlesOnce(job);

  const N = clamp(job.options.concurrency || 4, 1, 8);
  const worker = async () => {
    rt.activeWorkers++;
    if (rt.activeWorkers === 1) rt.activeSince = Date.now();
    try {
      for (;;) {
        if (rt.stopRequested) break;
        const i = pickNextPending(job);
        if (i === null) break;
        const chunk = await readChunk(id, i).catch(() => null);
        if (!chunk) { job.chunkMetas[i].status = 'error'; job.stats.errorChunks++; markDirty(id); continue; }
        if (chunk.status === 'done') { job.chunkMetas[i].status = 'done'; continue; }
        try {
          const res = await translateText(chunk.text, job.options, job.title);
          chunk.translated = res.text;
          chunk.engine = res.engine;
          chunk.status = 'done';
          chunk.doneAt = Date.now();
          await writeAtomic(chunkPath(id, i), chunk);
          job.chunkMetas[i].status = 'done';
          job.stats.doneChunks++;
          job.stats.doneChars += chunk.chars;
          if (res.engine === 'ai') job.stats.aiChunks = (job.stats.aiChunks || 0) + 1;
          else job.stats.googleChunks = (job.stats.googleChunks || 0) + 1;
          markDirty(id);
          broadcast(id, {
            type: 'progress',
            i, stats: statsView(id),
            snippet: {
              original: chunk.text.slice(0, 150),
              translated: res.text.slice(0, 220),
            },
          });
        } catch (e) {
          if (e?.isNoEngineError || e?.isAIUnavailableError) {
            // tidak ada mesin gateway yang bisa dipakai → jeda pekerjaan dengan pesan jelas
            rt.stopRequested = true;
            rt.stopReason = 'pause';
            job.note = e.message;
            job.pauseReason = 'no-engine';
            chunk.status = 'pending';
            try { await writeAtomic(chunkPath(id, i), chunk); } catch { /* abaikan */ }
            job.chunkMetas[i].status = 'pending';
            markDirty(id, true);
            broadcast(id, { type: 'status', status: 'paused', stats: statsView(id), note: job.note });
            break;
          }
          chunk.attempts = (chunk.attempts || 0) + 1;
          const finalFail = chunk.attempts >= 2;
          chunk.status = finalFail ? 'error' : 'pending';
          await writeAtomic(chunkPath(id, i), chunk);
          job.chunkMetas[i].status = chunk.status;
          if (finalFail) {
            job.stats.errorChunks++;
            broadcast(id, { type: 'chunkError', i, message: String(e.message || e).slice(0, 200), stats: statsView(id) });
          }
          markDirty(id);
          if (finalFail && job.stats.errorChunks > 3) {
            // terlalu banyak kegagalan berurutan → jeda otomatis
            const recentErrors = job.stats.errorChunks;
            const recentDone = job.stats.doneChunks;
            if (recentErrors > recentDone * 0.2 && recentErrors >= 5) {
              rt.stopRequested = true;
              rt.stopReason = 'pause';
              job.note = 'Dijeda otomatis: banyak potongan gagal. Periksa koneksi lalu klik "Lanjutkan", atau gunakan "Coba lagi yang gagal".';
              break;
            }
          }
        }
      }
    } finally {
      rt.activeWorkers--;
      if (rt.activeWorkers === 0) {
        rt.accumulatedMs += Date.now() - rt.activeSince;
        rt.activeSince = 0;
      }
    }
  };

  const workers = Array.from({ length: N }, () => worker());
  Promise.allSettled(workers).then(() => {
    rt.running = false;
    const remaining = job.chunkMetas.some((c) => c.status === 'pending');
    const hasErrors = job.chunkMetas.some((c) => c.status === 'error');
    if (rt.stopRequested) {
      job.status = rt.stopReason === 'cancel' ? 'canceled' : 'paused';
    } else if (!remaining) {
      job.status = 'completed';
      job.stats.finishedAt = Date.now();
      if (hasErrors) job.note = `Selesai dengan ${job.stats.errorChunks} potongan gagal. Klik "Coba lagi yang gagal" bila perlu.`;
    } else {
      job.status = 'paused';
    }
    markDirty(id, true);
    broadcast(id, { type: 'status', status: job.status, stats: statsView(id), note: job.note });
  });

  return { started: true };
}

export function pauseJob(id) {
  const job = jobs.get(id);
  if (!job) throw new Error('Pekerjaan tidak ditemukan.');
  const rt = ensureRuntime(id);
  if (!rt.running) return { paused: false };
  rt.stopRequested = true;
  rt.stopReason = 'pause';
  job.status = 'paused';
  markDirty(id, true);
  broadcast(id, { type: 'status', status: 'paused', stats: statsView(id) });
  return { paused: true };
}

export function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) throw new Error('Pekerjaan tidak ditemukan.');
  const rt = ensureRuntime(id);
  rt.stopRequested = true;
  rt.stopReason = 'cancel';
  if (rt.running) {
    job.status = 'canceled';
    markDirty(id, true);
    broadcast(id, { type: 'status', status: 'canceled', stats: statsView(id) });
  } else {
    job.status = 'canceled';
    markDirty(id, true);
  }
  return { canceled: true };
}

export async function retryFailed(id) {
  const job = jobs.get(id);
  if (!job) throw new Error('Pekerjaan tidak ditemukan.');
  let reset = 0;
  for (const cm of job.chunkMetas) {
    if (cm.status === 'error') { cm.status = 'pending'; reset++; }
  }
  job.stats.errorChunks = 0;
  if (reset > 0) {
    // reset status di berkas chunk
    const idxs = [];
    job.chunkMetas.forEach((cm, i) => { if (cm.status === 'pending') { const prev = job.chunkMetas[i]; idxs.push(i); } });
    for (const i of idxs) {
      try {
        const c = await readChunk(id, i);
        if (c.status === 'error') { c.status = 'pending'; c.attempts = 0; await writeAtomic(chunkPath(id, i), c); }
      } catch { /* abaikan */ }
    }
    markDirty(id, true);
  }
  return startJob(id);
}

// ---------- terjemahan judul (sekali per pekerjaan) ----------

function translateTitlesOnce(job) {
  const rt = ensureRuntime(job.id);
  if (rt.titlesBusy || job.titlesDone) return;
  const items = job.chapters
    .filter((c) => c.title && !/^Bagian \d+$/.test(c.title))
    .map((c) => ({ i: c.index, title: c.title }));
  if (!job.title && items.length === 0) { job.titlesDone = true; markDirty(job.id, true); return; }
  rt.titlesBusy = true;
  (async () => {
    try {
      const res = await translateBookTitles(job.title, items, job.options);
      if (res?.bookTitle) job.titleIndo = res.bookTitle;
      if (res?.chapters) {
        for (const ch of job.chapters) {
          const t = res.chapters.get(ch.index);
          if (t) ch.titleIndo = t;
        }
      }
      broadcast(job.id, {
        type: 'titles',
        titleIndo: job.titleIndo || null,
        chapters: job.chapters.map((c) => ({ index: c.index, titleIndo: c.titleIndo || null })),
      });
    } catch { /* judul tetap bahasa asli */ }
    job.titlesDone = true;
    rt.titlesBusy = false;
    markDirty(job.id, true);
  })();
}

// ---------- SSE ----------

export function addClient(id, res) {
  const job = jobs.get(id);
  if (!job) return false;
  const rt = ensureRuntime(id);
  rt.clients.add(res);
  if (!rt.heartbeat) {
    rt.heartbeat = setInterval(() => {
      const r = runtimes.get(id);
      if (!r || r.clients.size === 0) { clearInterval(r?.heartbeat); r.heartbeat = null; return; }
      for (const c of r.clients) { try { c.write(':hb\n\n'); } catch {} }
    }, 20000);
  }
  // kirim snapshot awal
  res.write(`data: ${JSON.stringify({ type: 'snapshot', status: job.status, stats: statsView(id), note: job.note || null })}\n\n`);
  return true;
}

export function removeClient(id, res) {
  const rt = runtimes.get(id);
  if (!rt) return;
  rt.clients.delete(res);
}

// ---------- untuk ekspor ----------

export async function getAllChunks(id) {
  const job = jobs.get(id);
  if (!job) return null;
  const out = [];
  for (let i = 0; i < job.chunkCount; i++) {
    try { out.push(await readChunk(id, i)); } catch { out.push(null); }
  }
  return out;
}
