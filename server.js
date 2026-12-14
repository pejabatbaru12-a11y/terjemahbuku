// server.js — TerjemahBuku: penerjemah buku ke Bahasa Indonesia
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractDocument, UnsupportedFormatError, SUPPORTED_FORMATS, getSupportedExts,
} from './src/extract.js';
import {
  createJob, listJobs, getJob, readChunksRange, deleteJob,
  startJob, pauseJob, cancelJob, retryFailed, addClient, removeClient,
  jobSummary, loadJobs, getAllChunks,
} from './src/jobs.js';
import { EXPORTERS, exportFileName } from './src/exporter.js';
import { gatewayStatus } from './src/gateway.js';
import { testEndpoints } from './src/endpoints.js';
import { startWatchdog } from './src/watchdog.js';
import { userConfigured, saveUserConfig, deleteUserConfig, PROVIDER_PRESETS } from './src/aiconfig.js';
import { validateConfig, aiProviderLabel } from './src/translate.js';
import { buildBookView } from './src/bookview.js';
import { readAsset, safeAssetName, mimeByExt } from './src/storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', 1); // di balik proksi HTTPS ZCode Sites
app.use(express.json({ limit: '1mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024, files: 1 },
});

// ---------- util ----------

const wrap = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };

function jsonError(res, status, message) {
  res.status(status).json({ error: message });
}

// ---------- halaman ----------

app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', etag: true, maxAge: 0 }));

// ---------- API ----------

app.get('/api/health', (req, res) => {
  res.json({ ok: true, name: 'TerjemahBuku', version: '1.0.0' });
});

app.get('/api/formats', (req, res) => {
  res.json({ formats: SUPPORTED_FORMATS, maxUploadMB: 200 });
});

// ---------- gateway terjemahan bawaan ----------

app.get('/api/gateway', wrap(async (req, res) => {
  const force = req.query.force === '1';
  const status = await gatewayStatus(force);
  res.json({
    ...status,
    aiProviderLabel: status.engines.ai.available ? aiProviderLabel() : null,
    userKeyConfigured: await userConfigured(),
    providers: PROVIDER_PRESETS,
  });
}));

// Diagnostik: uji satu teks kecil lewat SETIAP jalur web secara terpisah
app.post('/api/gateway/test', wrap(async (req, res) => {
  const text = String(req.body?.text || 'tes').slice(0, 2000);
  const results = await testEndpoints(text);
  res.json({ text: text.slice(0, 100), results });
}));

// ---------- kunci API milik pengguna (opsional, penggunaan lanjutan) ----------

app.post('/api/ai-config', wrap(async (req, res) => {
  const { baseUrl, apiKey, model, provider } = req.body || {};
  try {
    // uji dulu dengan panggilan kecil — jangan simpan kredensial yang tidak berfungsi
    await validateConfig({ baseUrl, apiKey, model });
    await saveUserConfig({ baseUrl, apiKey, model, provider });
    const status = await gatewayStatus(true);
    res.json({ ok: true, ...status, userKeyConfigured: true });
  } catch (e) {
    jsonError(res, 400, String(e.message || e));
  }
}));

app.delete('/api/ai-config', wrap(async (req, res) => {
  const removed = await deleteUserConfig();
  const status = await gatewayStatus(true);
  res.json({ ok: removed, ...status, userKeyConfigured: false });
}));

app.post('/api/upload', upload.single('file'), wrap(async (req, res) => {
  if (!req.file || !req.file.buffer?.length) return jsonError(res, 400, 'Tidak ada berkas yang diunggah.');
  const opts = {
    style: ['alamiah', 'formal', 'santai', 'sastra'].includes(req.body.style) ? req.body.style : 'alamiah',
    glossary: String(req.body.glossary || '').slice(0, 3000),
    concurrency: Math.min(8, Math.max(1, parseInt(req.body.concurrency, 10) || 4)),
    chunkChars: [1500, 3000, 4500].includes(parseInt(req.body.chunkChars, 10)) ? parseInt(req.body.chunkChars, 10) : 3000,
    engine: ['auto', 'ai', 'google'].includes(req.body.engine) ? req.body.engine : 'auto',
  };
  let doc;
  try {
    doc = await extractDocument(req.file.originalname, req.file.buffer);
  } catch (e) {
    if (e instanceof UnsupportedFormatError) return jsonError(res, 415, e.message);
    return jsonError(res, 400, `Gagal membaca dokumen: ${e.message}`);
  }
  const job = await createJob(doc, req.file.originalname, opts);
  res.status(201).json(jobSummary(job));
}));

app.get('/api/jobs', (req, res) => {
  res.json({ jobs: listJobs() });
});

app.get('/api/jobs/:id', wrap(async (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return jsonError(res, 404, 'Pekerjaan tidak ditemukan.');
  const summary = jobSummary(job);
  summary.chapters = job.chapters;
  summary.chunkStatuses = job.chunkMetas.map((c) => c.status);
  res.json(summary);
}));

app.get('/api/jobs/:id/chunks', wrap(async (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return jsonError(res, 404, 'Pekerjaan tidak ditemukan.');
  const from = Math.max(0, parseInt(req.query.from, 10) || 0);
  const to = Math.min(from + 49, parseInt(req.query.to, 10) ?? from + 49, job.chunkCount - 1);
  const chunks = await readChunksRange(job.id, from, to);
  res.json({ from, to, chunks });
}));

// Tampilan buku terstruktur (blok asli + terjemahan) untuk halaman pembaca
app.get('/api/jobs/:id/book', wrap(async (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return jsonError(res, 404, 'Pekerjaan tidak ditemukan.');
  const chunks = await getAllChunks(job.id);
  res.json(buildBookView(job, chunks));
}));

// Aset gambar buku (dari EPUB/DOCX)
app.get('/api/jobs/:id/asset/:name', wrap(async (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return jsonError(res, 404, 'Pekerjaan tidak ditemukan.');
  const name = safeAssetName(req.params.name);
  if (!name) return jsonError(res, 400, 'Nama aset tidak valid.');
  try {
    const buf = await readAsset(job.id, name);
    res.setHeader('Content-Type', mimeByExt(name));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Content-Length', buf.length);
    res.send(buf);
  } catch {
    jsonError(res, 404, 'Aset tidak ditemukan.');
  }
}));

app.post('/api/jobs/:id/start', wrap(async (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return jsonError(res, 404, 'Pekerjaan tidak ditemukan.');
  const result = await startJob(job.id);
  res.json({ ok: true, ...result, job: jobSummary(job) });
}));

app.post('/api/jobs/:id/pause', wrap(async (req, res) => {
  try { res.json({ ok: true, ...pauseJob(req.params.id) }); }
  catch (e) { jsonError(res, 404, e.message); }
}));

app.post('/api/jobs/:id/cancel', wrap(async (req, res) => {
  try { res.json({ ok: true, ...cancelJob(req.params.id) }); }
  catch (e) { jsonError(res, 404, e.message); }
}));

app.post('/api/jobs/:id/retry', wrap(async (req, res) => {
  try { const r = await retryFailed(req.params.id); res.json({ ok: true, ...r }); }
  catch (e) { jsonError(res, 400, e.message); }
}));

app.delete('/api/jobs/:id', wrap(async (req, res) => {
  const ok = await deleteJob(req.params.id);
  if (!ok) return jsonError(res, 404, 'Pekerjaan tidak ditemukan.');
  res.json({ ok: true });
}));

// SSE — progres langsung
app.get('/api/jobs/:id/events', (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return jsonError(res, 404, 'Pekerjaan tidak ditemukan.');
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  addClient(job.id, res);
  req.on('close', () => removeClient(job.id, res));
});

// Ekspor hasil
app.get('/api/jobs/:id/export', wrap(async (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return jsonError(res, 404, 'Pekerjaan tidak ditemukan.');
  const format = String(req.query.format || 'txt').toLowerCase();
  const exporter = EXPORTERS[format];
  if (!exporter) return jsonError(res, 400, `Format ekspor ".${format}" tidak dikenal. Tersedia: ${Object.keys(EXPORTERS).join(', ')}.`);
  const doneCount = job.chunkMetas.filter((c) => c.status === 'done').length;
  if (doneCount === 0) return jsonError(res, 400, 'Belum ada bagian yang selesai diterjemahkan.');
  const chunks = await getAllChunks(job.id);
  const bilingual = req.query.bilingual === '1' || req.query.bilingual === 'true';
  const out = await exporter(job, chunks, { bilingual });
  const fileName = exportFileName(job, out.ext, bilingual);
  res.setHeader('Content-Type', out.mime);
  res.setHeader('Content-Length', out.data.length);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.send(out.data);
}));

// ---------- error handler ----------

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err?.code === 'LIMIT_FILE_SIZE' ? 413 : 500;
  const msg = err?.code === 'LIMIT_FILE_SIZE'
    ? 'Ukuran berkas melebihi 200 MB.'
    : 'Terjadi kesalahan pada server.';
  if (status === 500) console.error('[error]', err?.message || err);
  if (!res.headersSent) jsonError(res, status, msg);
});

// ---------- mulai ----------

await loadJobs();
startWatchdog(); // jaga gateway selalu aktif + lanjutkan otomatis pekerjaan yang dijeda
app.listen(PORT, HOST, () => {
  console.log(`TerjemahBuku berjalan di http://${HOST}:${PORT}`);
  console.log(`Format didukung: ${getSupportedExts().join(', ')}`);
});
