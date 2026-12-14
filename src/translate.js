// translate.js — mesin AI untuk gateway bawaan
// Prioritas instansi: kunci milik pengguna (opsional; Grok/xAI, Z.ai, OpenAI,
// Gemini, DeepSeek, Groq — semua kompatibel OpenAI) → gateway bawaan platform
// (ZAI.create() menemukan konfigurasi sistem secara otomatis bila ada).
import ZAI from 'z-ai-web-dev-sdk';
import { readUserConfig, PROVIDER_PRESETS } from './aiconfig.js';

export class AIUnavailableError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'AIUnavailableError';
    this.isAIUnavailableError = true;
  }
}

// ---------- klien OpenAI-compatible ringan (untuk kunci milik pengguna) ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Panggilan chat completion kompatibel OpenAI.
 * @param {{baseUrl:string,apiKey:string,model?:string|null}} cfg
 * @param {Array<{role:string,content:string}>} messages
 * @param {{retries?:number,timeoutMs?:number}} [opts]
 * @returns {Promise<string>} isi pesan asisten
 */
async function openaiChat(cfg, messages, opts = {}) {
  const retries = opts.retries ?? 2;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const delays = [1500, 5000, 12000];
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const body = { messages, temperature: 0.2 };
      if (cfg.model) body.model = cfg.model;
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const errText = (await res.text()).slice(0, 200);
        if (res.status === 401 || res.status === 403) throw new AIUnavailableError(`Kunci/penyedia AI menolak akses (HTTP ${res.status}). ${errText}`);
        throw new Error(`HTTP ${res.status}: ${errText}`);
      }
      const d = await res.json();
      const out = d?.choices?.[0]?.message?.content;
      if (!out || !String(out).trim()) throw new Error('Respon kosong dari penyedia AI.');
      return String(out);
    } catch (e) {
      lastErr = e;
      if (e?.isAIUnavailableError) throw e;
      if (attempt < retries) await sleep(delays[Math.min(attempt, delays.length - 1)]);
    }
  }
  throw lastErr || new Error('Panggilan AI gagal.');
}

// ---------- instansi AI aktif ----------

let cachedUserFp = null;
let userCfgCache = null;

async function getUserCfg() {
  const cfg = await readUserConfig();
  if (!cfg) return null;
  const fp = `${cfg.baseUrl}::${cfg.apiKey.slice(-6)}::${cfg.model || ''}`;
  if (cachedUserFp !== fp) {
    cachedUserFp = fp;
    userCfgCache = cfg;
  }
  return userCfgCache;
}

let zaiPromise = null;
let zaiMode = null;

/**
 * Instansi ZAI bawaan platform (tanpa kunci pengguna).
 * Bila konfigurasi bawaan platform tidak ditemukan → AIUnavailableError
 * (gateway akan beralih ke mesin berikutnya).
 */
async function getBuiltinZAI() {
  if (zaiMode !== 'builtin') {
    zaiMode = 'builtin';
    const p = Promise.resolve().then(() => ZAI.create());
    p.catch(() => { if (zaiPromise === p) { zaiPromise = null; zaiMode = null; } });
    zaiPromise = p;
  }
  try {
    return await zaiPromise;
  } catch (e) {
    zaiPromise = null;
    zaiMode = null;
    throw new AIUnavailableError('Gateway AI bawaan tidak tersedia di lingkungan ini.');
  }
}

/** Sumber AI aktif untuk ditampilkan di UI (hanya bila tersedia). */
export function aiSource() {
  return cachedUserFp ? 'user' : 'builtin';
}

/** Label penyedia AI aktif (mis. "Grok (xAI)") untuk UI. */
export function aiProviderLabel() {
  if (!userCfgCache) return null;
  return PROVIDER_PRESETS.find((p) => p.id === userCfgCache.provider)?.label || 'Kunci Anda Sendiri';
}

// ---------- ketersediaan (dengan cache) ----------

let aiCache = { value: null, at: 0 };

/** Uji ketersediaan mesin AI dengan panggilan kecil. Hasil di-cache. */
export async function aiAvailable(force = false) {
  const now = Date.now();
  const ttl = aiCache.value ? 10 * 60 * 1000 : 60 * 1000;
  if (!force && aiCache.value !== null && now - aiCache.at < ttl) return aiCache.value;
  let ok = false;
  try {
    const out = await chatComplete([{ role: 'user', content: 'Balas dengan satu kata: siap' }], { retries: 0, timeoutMs: 30_000 });
    ok = !!out.trim();
  } catch {
    ok = false;
  }
  aiCache = { value: ok, at: now };
  return ok;
}

export function invalidateAiCache() {
  aiCache = { value: null, at: 0 };
}

// ---------- gerbang laju global (sopan terhadap penyedia AI, hindari 429) ----------
const AI_MIN_INTERVAL_MS = 600;
let aiLastStart = 0;
let aiGate = Promise.resolve();
async function acquireAiSlot() {
  const prev = aiGate;
  let release;
  aiGate = new Promise((r) => { release = r; });
  await prev;
  const wait = aiLastStart + AI_MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  aiLastStart = Date.now();
  release();
}

/**
 * Chat completion terpadu: kunci pengguna (OpenAI-compatible) bila ada,
 * jika tidak instansi ZAI bawaan platform.
 */
async function chatComplete(messages, opts = {}) {
  await acquireAiSlot();
  const user = await getUserCfg();
  if (user) return openaiChat(user, messages, opts);
  const zai = await getBuiltinZAI();
  const completion = await zai.chat.completions.create({
    messages,
    thinking: { type: 'disabled' },
  });
  const out = completion?.choices?.[0]?.message?.content;
  if (!out || !String(out).trim()) throw new Error('Respon kosong dari model.');
  return String(out);
}

/** Uji sepasang kredensial milik pengguna dengan panggilan kecil. Melempar galat bila tidak valid. */
export async function validateConfig({ baseUrl, apiKey, model }) {
  const b = String(baseUrl || '').trim().replace(/\/+$/, '');
  const k = String(apiKey || '').trim();
  if (!/^https?:\/\/.+/i.test(b)) throw new Error('URL basis tidak valid — harus diawali http:// atau https://.');
  if (k.length < 8) throw new Error('Kunci API terlalu pendek.');
  await openaiChat({ baseUrl: b, apiKey: k, model: model || null }, [
    { role: 'user', content: 'Balas dengan satu kata: siap' },
  ], { retries: 0, timeoutMs: 30_000 });
  invalidateAiCache();
  return true;
}

// ---------- perintah terjemahan ----------

const STYLES = {
  alamiah: 'Gunakan bahasa Indonesia yang alamiah, mengalir, dan enak dibaca — seperti terjemahan buku terbitan penerbit besar Indonesia.',
  formal: 'Gunakan bahasa Indonesia baku yang formal dan wajar untuk karya non-fiksi atau dokumen resmi.',
  santai: 'Gunakan bahasa Indonesia yang santai dan komunikatif, tapi tetap benar dan tidak kehilangan makna.',
  sastra: 'Gunakan bahasa Indonesia sastra yang indah dan menghayati gaya penulis; pertahankan irama dan citraan kalimat.',
};

function buildSystemPrompt(options, bookTitle) {
  const style = STYLES[options.style] || STYLES.alamiah;
  const lines = [
    'Anda adalah penerjemah buku profesional yang sangat berpengalaman, ahli menerjemahkan buku ke Bahasa Indonesia yang fasih dan alami.',
    '',
    'ATURAN WAJIB:',
    '1. Terjemahkan SELURUH teks ke Bahasa Indonesia. Jangan pernah melewati, meringkas, mempersingkat, atau menghilangkan bagian mana pun.',
    '2. Pertahankan struktur paragraf secara persis: jumlah paragraf keluaran harus SAMA dengan masukan, urutannya sama, dipisahkan satu baris kosong.',
    '3. Setia pada makna, nada, register, dan gaya teks asli. Jangan menambahkan komentar, catatan, penjelasan, permintaan maaf, atau label apa pun.',
    '4. Nama diri (orang, tempat) boleh dipertahankan dalam bentuk asli atau memakai padanan yang lazim di Indonesia — pilih satu dan gunakan secara konsisten.',
    '5. Pertahankan akurasi angka, tanggal, dan detail faktual.',
    '6. Pertahankan tanda dialog, pemenggalan baris puisi, penanda markdown, dan penomoran bila ada.',
    '7. Keluarkan HANYA hasil terjemahan. Tanpa pembuka seperti "Berikut", tanpa tanda kutip pembungkus seluruh teks, tanpa judul "Terjemahan:".',
    '',
    `GAYA: ${style}`,
  ];
  if (options.glossary && options.glossary.trim()) {
    lines.push('', 'KOSAKATA / ISTILAH / CATATAN KHUSUS (wajib diikuti):', options.glossary.trim());
  }
  if (bookTitle) {
    lines.push('', `Judul buku (hanya untuk konteks konsistensi): "${bookTitle}"`);
  }
  return lines.join('\n');
}

function cleanOutput(s) {
  let out = String(s || '').trim();
  // buang pembungkus code fence
  out = out.replace(/^```[a-z]*\s*\n?/i, '').replace(/\n?```\s*$/i, '');
  // buang tanda kutip pembungkus seluruh teks
  if (/^["\u201C](.+)[\u201D"]$/s.test(out)) out = out.replace(/^["\u201C]/, '').replace(/[\u201D"]$/, '');
  // buang label pembuka umum
  out = out.replace(/^(berikut(?:\s+ini)?(?:\s+adalah)?\s+(?:hasil\s+)?terjemahan(?:nya)?\s*:?)\s*\n?/i, '');
  out = out.replace(/^terjemahan\s*:\s*\n?/i, '');
  return out.trim();
}

// ---------- terjemahan judul (buku + bab) ----------

function parseJsonLenient(s) {
  let t = String(s || '').trim();
  t = t.replace(/^```[a-z]*\s*\n?/i, '').replace(/\n?```\s*$/i, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}

/**
 * Menerjemahkan judul buku + judul-judul bab dalam beberapa panggilan batch (mesin AI).
 * @param {string} bookTitle judul buku (boleh null)
 * @param {{i:number,title:string}[]} items daftar {i, title}
 * @returns {Promise<{bookTitle:string|null, chapters:Map<number,string>}|null>}
 */
export async function translateTitles(bookTitle, items, options = {}) {
  const style = STYLES[options.style] || STYLES.alamiah;
  const system = [
    'Anda adalah penerjemah buku profesional ke Bahasa Indonesia.',
    'Terjemahkan judul buku dan judul bab yang diberikan ke Bahasa Indonesia yang alami dan lazim untuk buku terbitan Indonesia.',
    'Nama diri (orang, tempat) boleh dipertahankan bila itu bentuk yang lazim.',
    `Gaya: ${style}`,
    '',
    'Kembalikan HANYA JSON valid, tanpa teks lain, dengan bentuk persis:',
    '{"judulBuku": "terjemahan judul buku atau null", "bab": [{"i": <sama seperti masukan>, "judul": "terjemahan judul bab"}]}',
    'Jumlah item pada "bab" harus sama dengan masukan dan nilai "i" harus sama persis. Jangan tambah, kurangi, atau menggabungkan item.',
  ].join('\n');

  const BATCH = 80;
  const out = { bookTitle: null, chapters: new Map() };
  const groups = [];
  for (let k = 0; k < items.length; k += BATCH) groups.push(items.slice(k, k + BATCH));

  for (let g = 0; g < groups.length; g++) {
    const includeBook = g === 0 && bookTitle;
    const payload = {
      judulBuku: includeBook ? bookTitle : null,
      bab: groups[g].map((t) => ({ i: t.i, judul: t.title })),
    };
    const delays = [3000, 10000, 25000];
    let done = false;
    for (let attempt = 0; attempt <= delays.length && !done; attempt++) {
      try {
        const raw = await chatComplete([
          { role: 'system', content: system },
          { role: 'user', content: 'Terjemahkan judul-judul berikut ke Bahasa Indonesia. Keluarkan HANYA JSON-nya.\n\n' + JSON.stringify(payload) },
        ]);
        if (!raw || !raw.trim()) throw new Error('Respon kosong.');
        const parsed = parseJsonLenient(raw);
        if (g === 0 && includeBook && typeof parsed.judulBuku === 'string' && parsed.judulBuku.trim()) {
          out.bookTitle = parsed.judulBuku.trim();
        }
        if (Array.isArray(parsed.bab)) {
          for (const b of parsed.bab) {
            if (b && Number.isFinite(b.i) && typeof b.judul === 'string' && b.judul.trim()) {
              out.chapters.set(Number(b.i), b.judul.trim());
            }
          }
        }
        done = true;
      } catch (e) {
        if (e?.isAIUnavailableError) throw e; // gagal cepat: gateway beralih ke mesin web
        if (attempt >= delays.length) break;
        await sleep(delays[attempt]);
      }
    }
  }
  if (!out.bookTitle && out.chapters.size === 0) return null;
  return out;
}

/**
 * Menerjemahkan satu chunk dengan mesin AI (dengan percobaan ulang).
 * @returns {Promise<string>} hasil terjemahan
 */
export async function translateChunk(text, options = {}, bookTitle = null) {
  const system = buildSystemPrompt(options, bookTitle);
  const delays = [2000, 6000, 14000];
  let lastErr = null;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const out = await chatComplete([
        { role: 'system', content: system },
        {
          role: 'user',
          content: 'Terjemahkan teks berikut ke Bahasa Indonesia sesuai aturan. Keluarkan HANYA hasil terjemahannya.\n\n' + text,
        },
      ], { retries: 0, timeoutMs: 180_000 });
      const cleaned = cleanOutput(out);
      if (!cleaned) throw new Error('Respon kosong dari model.');
      return cleaned;
    } catch (e) {
      lastErr = e;
      if (e?.isAIUnavailableError) throw e; // gateway akan beralih ke mesin web
      if (attempt < delays.length) await sleep(delays[attempt]);
    }
  }
  throw lastErr || new Error('Terjemahan AI gagal.');
}
