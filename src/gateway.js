// gateway.js — Gateway Terjemahan Bawaan TerjemahBuku
// GRATIS dan TANPA KUNCI API. Semua pengunjung bisa langsung menerjemahkan.
//
// Cascade mesin (per potongan teks):
//   1. "ai"     — LLM Z.ai: kunci milik pengguna (opsional) ATAU konfigurasi
//                 platform bawaan yang ditemukan otomatis via ZAI.create().
//   2. "google" — 6 jalur web gratis tanpa kunci (lihat src/endpoints.js):
//                 tiga hostname Google + pemutus arus + pergantian otomatis.
// Bila mesin/jalur utama tidak tersedia/gagal, potongan otomatis dialihkan ke
// jalur berikutnya sehingga buku selalu bisa selesai.
import { webTranslate, webEndpointsStatus, startEndpointHealthLoop } from './endpoints.js';
import {
  translateChunk as translateChunkLLM, translateTitles as translateTitlesLLM,
  aiAvailable, aiSource,
} from './translate.js';

export { startEndpointHealthLoop };

export const ENGINE_LABELS = {
  ai: 'AI Canggih (LLM)',
  google: 'Web Gratis (multi-jalur)',
};

export class NoEngineError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'NoEngineError';
    this.isNoEngineError = true;
  }
}

const splitParas = (s) => String(s || '').split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);

/**
 * Terjemahkan satu potongan teks lewat gateway bawaan.
 * @param {string} text teks asli
 * @param {{engine?:'auto'|'ai'|'google', style?:string, glossary?:string}} options
 * @param {string|null} bookTitle judul buku (konteks untuk mesin AI)
 * @returns {Promise<{text:string, engine:'ai'|'google'}>}
 */
export async function translateText(text, options = {}, bookTitle = null) {
  const want = options.engine === 'ai' || options.engine === 'google' ? options.engine : 'auto';

  if (want === 'google') {
    try {
      return { text: await webTranslate(text), engine: 'google' };
    } catch (e) {
      throw new NoEngineError('Gateway web sedang tidak dapat dihubungi. ' + String(e.message || e).slice(0, 200));
    }
  }

  if (want === 'ai') {
    if (!(await aiAvailable())) {
      throw new NoEngineError('Mesin AI tidak tersedia di lingkungan ini. Pilih mesin "Google" atau "Otomatis", lalu klik "Lanjutkan".');
    }
    return { text: await translateChunkLLM(text, options, bookTitle), engine: 'ai' };
  }

  // otomatis: AI bila tersedia, jatuh ke jalur web bila gagal
  if (await aiAvailable()) {
    try {
      return { text: await translateChunkLLM(text, options, bookTitle), engine: 'ai' };
    } catch { /* alihkan potongan ini ke jalur web */ }
  }
  try {
    return { text: await webTranslate(text), engine: 'google' };
  } catch (e) {
    throw new NoEngineError('Semua mesin gateway sedang tidak dapat dihubungi. ' + String(e.message || e).slice(0, 200));
  }
}

/**
 * Terjemahkan judul buku + judul bab lewat gateway (AI bila ada, jika tidak jalur web).
 * @returns {Promise<{bookTitle:string|null, chapters:Map<number,string>}|null>}
 */
export async function translateBookTitles(bookTitle, items, options = {}) {
  const want = options.engine === 'google' ? 'google' : 'auto';
  if (want === 'auto' && (await aiAvailable())) {
    try {
      const r = await translateTitlesLLM(bookTitle, items, options);
      if (r && (r.bookTitle || r.chapters.size)) return r;
    } catch { /* lanjut ke jalur web */ }
  }
  if (!bookTitle && (!items || items.length === 0)) return null;

  const texts = [];
  const slots = []; // {kind:'book'} | {kind:'chapter', i}
  if (bookTitle) { texts.push(bookTitle); slots.push({ kind: 'book' }); }
  for (const t of items || []) { texts.push(t.title); slots.push({ kind: 'chapter', i: t.i }); }

  let parts = null;
  try {
    const joined = await webTranslate(texts.join('\n\n'));
    const split = splitParas(joined);
    if (split.length === texts.length) parts = split;
  } catch { /* coba per judul */ }
  if (!parts) {
    parts = [];
    for (const t of texts) {
      try { parts.push(await webTranslate(t)); } catch { parts.push(t); }
    }
  }

  const out = { bookTitle: null, chapters: new Map() };
  slots.forEach((slot, k) => {
    const val = (parts[k] || texts[k]).trim();
    if (slot.kind === 'book') out.bookTitle = val;
    else if (val) out.chapters.set(slot.i, val);
  });
  return out;
}

/**
 * Status seluruh mesin gateway — dipakai oleh /api/gateway dan UI.
 * Sertakan rincian per-jalur web supaya kesehatan gateway transparan.
 */
export async function gatewayStatus(force = false) {
  const [ai, web] = await Promise.all([aiAvailable(force), webEndpointsStatus(force)]);
  return {
    free: true,
    noKeyNeeded: true,
    engines: {
      ai: { available: ai, source: ai ? aiSource() : null, label: ENGINE_LABELS.ai },
      google: { available: web.anyOk, label: ENGINE_LABELS.google },
    },
    endpoints: web.endpoints,
    default: ai ? 'ai' : 'google',
  };
}
