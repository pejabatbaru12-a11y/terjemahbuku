// endpoints.js — lapisan multi-endpoint terjemahan web GRATIS (tanpa kunci API).
// Enam jalur menuju mesin Google dari 3 hostname berbeda + pemantauan kesehatan,
// pemutus arus (circuit breaker), dan pergantian otomatis bila satu jalur terganggu.
// Tujuan: gateway SELALU AKTIF — bila satu jalur gagal/dibatasi, potongan teks
// otomatis dialihkan ke jalur berikutnya yang sehat.
import dns from 'node:dns';
import { splitLongParagraph } from './chunker.js';

// beberapa lingkungan cloud punya egress IPv6 bermasalah — utamakan IPv4
try { dns.setDefaultResultOrder('ipv4first'); } catch { /* Node lama */ }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const UAS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
];
const ua = () => UAS[Math.floor(Math.random() * UAS.length)];

// ---------- util ----------
const splitParas = (s) => String(s || '').split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const hasLetters = (s) => /\p{L}/u.test(String(s || ''));

class RateLimitError extends Error {}

function parseSingle(d) { // translate_a/single (client=gtx)
  if (!Array.isArray(d?.[0])) throw new Error('format respons tidak dikenal');
  const out = d[0].map((s) => (Array.isArray(s) && typeof s[0] === 'string' ? s[0] : '')).join('');
  if (!out.trim()) throw new Error('respons kosong');
  return out;
}

function parseDictT(d) { // translate_a/t (client=dict-chrome-ex)
  if (!Array.isArray(d) || !d.length) throw new Error('format respons tidak dikenal');
  let parts = null;
  if (typeof d[0] === 'string') parts = d; // ["teks"]
  else if (Array.isArray(d[0])) {
    if (typeof d[0][0] === 'string') parts = d.map((x) => x[0]); // [["t","en"],...]
    else if (Array.isArray(d[0])) parts = d.map((x) => (Array.isArray(x[0]) ? x[0][0] : x[0]));
  }
  if (!parts || !parts.length || !parts.every((p) => typeof p === 'string' && p)) {
    throw new Error('format respons tidak dikenal');
  }
  const out = parts.join('');
  if (!out.trim()) throw new Error('respons kosong');
  return out;
}

function parseBatchexec(raw) { // RPC web translate.google.com
  const i = String(raw).indexOf('[');
  if (i < 0) throw new Error('respons tidak dikenal');
  const outer = JSON.parse(String(raw).slice(i));
  const frame = outer.find((x) => Array.isArray(x) && x[1] === 'MkEWBc') || outer[0];
  if (!frame || typeof frame[2] !== 'string') throw new Error('frame RPC tidak ditemukan');
  const inner = JSON.parse(frame[2]);
  const segs = inner?.[1]?.[0]?.[0]?.[5];
  if (!Array.isArray(segs) || !segs.length) throw new Error('segmen terjemahan tidak ditemukan');
  let out = '';
  for (const s of segs) {
    const t = Array.isArray(s) && typeof s[0] === 'string' ? s[0] : '';
    if (!t) continue;
    // Google memecah per kalimat tanpa spasi awal — tambahkan spasi bila perlu
    if (out && !/[\s«("“'‘[(]$/.test(out) && !/^[\s,.;:!?)\]»"”’…%\-–—]/.test(t)) out += ' ';
    out += t;
  }
  if (!out.trim()) throw new Error('respons kosong');
  return out;
}

async function httpFetch(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
  if (res.status === 429 || res.status === 403) throw new RateLimitError(`HTTP ${res.status}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

// ---------- gerbang laju global (kesopanan terhadap endpoint gratis) ----------
const GLOBAL_MIN_MS = 200;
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

// ---------- definisi endpoint ----------
export const ENDPOINTS = [
  {
    id: 'gtx',
    label: 'Google · jalur utama',
    maxWhole: 4800,
    async translate(text) {
      const body = new URLSearchParams({ q: text, sl: 'auto', tl: 'id', client: 'gtx', dt: 't' }).toString();
      const res = await httpFetch('https://translate.googleapis.com/translate_a/single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': ua() },
        body,
      });
      return parseSingle(await res.json());
    },
  },
  {
    id: 'tcom',
    label: 'Google · jalur web',
    maxWhole: 4800,
    async translate(text) {
      const body = new URLSearchParams({ q: text, sl: 'auto', tl: 'id', client: 'gtx', dt: 't' }).toString();
      const res = await httpFetch('https://translate.google.com/translate_a/single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': ua() },
        body,
      });
      return parseSingle(await res.json());
    },
  },
  {
    id: 'rpc',
    label: 'Google · jalur RPC',
    maxWhole: 4800,
    async translate(text) {
      const rpcPayload = JSON.stringify([[text, 'auto', 'id', null], [null]]);
      const freq = JSON.stringify([[['MkEWBc', rpcPayload, null, 'generic']]]);
      const res = await httpFetch('https://translate.google.com/_/TranslateWebserverUi/data/batchexecute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': ua(),
        },
        body: 'f.req=' + encodeURIComponent(freq),
      });
      return parseBatchexec(await res.text());
    },
  },
  {
    id: 'clients5',
    label: 'Google · cadangan 1',
    maxWhole: 1200,
    async translate(text) {
      const u = 'https://clients5.google.com/translate_a/single?client=gtx&sl=auto&tl=id&dt=t&q=' + encodeURIComponent(text);
      const res = await httpFetch(u, { headers: { 'User-Agent': ua() } });
      return parseSingle(await res.json());
    },
  },
  {
    id: 'dict',
    label: 'Google · cadangan 2',
    maxWhole: 1200,
    async translate(text) {
      const u = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=id&q=' + encodeURIComponent(text);
      const res = await httpFetch(u, { headers: { 'User-Agent': ua() } });
      return parseDictT(await res.json());
    },
  },
  {
    id: 'gtxget',
    label: 'Google · cadangan 3',
    maxWhole: 1200,
    async translate(text) {
      const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=id&dt=t&q=' + encodeURIComponent(text);
      const res = await httpFetch(u, { headers: { 'User-Agent': ua() } });
      return parseSingle(await res.json());
    },
  },
];

// ---------- status per endpoint (pemutus arus) ----------
const states = new Map();
for (const ep of ENDPOINTS) {
  states.set(ep.id, { ok: null, checkedAt: 0, consecFail: 0, cooldownUntil: 0, lastError: null, latencyMs: null });
}

function recordFailure(id, e) {
  const st = states.get(id);
  st.consecFail++;
  st.ok = false;
  st.checkedAt = Date.now();
  st.lastError = String(e.message || e).slice(0, 140);
  if (e instanceof RateLimitError) {
    // dibatasi server → pendinginkan endpoint ini & perlambat semua jalur sejenak
    const cd = Math.min(5 * 60_000, 30_000 * 2 ** Math.min(4, st.consecFail - 1));
    st.cooldownUntil = Date.now() + cd;
    globalFactor = Math.min(4, globalFactor * 1.5);
    globalSlowUntil = Date.now() + 60_000;
  } else {
    // galat jaringan → cooldown singkat, coba lagi lebih cepat
    st.cooldownUntil = Date.now() + Math.min(60_000, 10_000 * st.consecFail);
  }
}

function recordSuccess(id, latencyMs) {
  const st = states.get(id);
  st.ok = true;
  st.consecFail = 0;
  st.cooldownUntil = 0;
  st.lastError = null;
  st.latencyMs = latencyMs;
  st.checkedAt = Date.now();
}

function orderedEndpoints() {
  const now = Date.now();
  return ENDPOINTS
    .map((ep, idx) => {
      const st = states.get(ep.id);
      const cooling = st.cooldownUntil > now;
      const rank = st.ok === true && !cooling ? 0 : (st.ok === null && !cooling ? 1 : (cooling ? 3 : 2));
      return { ep, idx, rank };
    })
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .map((s) => s.ep);
}

/** Kelompokkan paragraf menjadi potongan ≤ max karakter (tata letak tetap terjaga). */
function groupParas(text, max) {
  const paras = splitParas(text);
  const groups = [];
  let cur = '';
  for (const p of paras) {
    if (p.length > max) {
      if (cur) { groups.push(cur); cur = ''; }
      for (const part of splitLongParagraph(p, max)) groups.push(part);
    } else if (!cur) {
      cur = p;
    } else if ((cur + '\n\n' + p).length <= max) {
      cur += '\n\n' + p;
    } else {
      groups.push(cur);
      cur = p;
    }
  }
  if (cur) groups.push(cur);
  return groups.length ? groups : [text];
}

/** Terjemahkan teks lewat SATU endpoint (pecah otomatis bila melebihi batas). */
async function epTranslateWhole(ep, text) {
  if (text.length <= ep.maxWhole) return ep.translate(text);
  const groups = groupParas(text, ep.maxWhole);
  const out = [];
  for (const g of groups) out.push(await ep.translate(g));
  return out.join('\n\n');
}

/**
 * Terjemahkan lewat satu endpoint dengan verifikasi paragraf:
 * jumlah paragraf keluaran harus sama dengan masukan; bila berubah,
 * ulangi per paragraf agar tata letak buku tidak rusak.
 */
async function epTranslateVerified(ep, text) {
  const inParas = splitParas(text);
  const direct = await epTranslateWhole(ep, text);
  const outParas = splitParas(direct);

  if (inParas.length > 1 && outParas.length !== inParas.length) {
    const fixed = [];
    for (const p of inParas) fixed.push(await epTranslateWhole(ep, p));
    return fixed.join('\n\n');
  }
  if (outParas.length === inParas.length) {
    for (let i = 0; i < inParas.length; i++) {
      // paragraf kembali identik → ulang sekali (keanehan sesekali segmen tak diterjemahkan)
      if (norm(outParas[i]) === norm(inParas[i]) && hasLetters(inParas[i])) {
        try { outParas[i] = (await epTranslateWhole(ep, inParas[i])).trim(); } catch { /* pertahankan */ }
      }
    }
    return outParas.join('\n\n');
  }
  return direct;
}

/**
 * Terjemahkan teks lewat cascade seluruh endpoint web.
 * Berpindah otomatis ke jalur berikutnya bila satu jalur gagal.
 * @returns {Promise<string>}
 */
export async function webTranslate(text, { verify = true } = {}) {
  const src = String(text || '').trim();
  if (!src) return src;
  const errors = [];
  for (let round = 0; round < 3; round++) {
    for (const ep of orderedEndpoints()) {
      const st = states.get(ep.id);
      if (round < 2 && st.cooldownUntil > Date.now()) continue; // putaran akhir: coba walau pendingin
      const t0 = Date.now();
      try {
        await acquire();
        const out = verify ? await epTranslateVerified(ep, src) : await epTranslateWhole(ep, src);
        recordSuccess(ep.id, Date.now() - t0);
        return out.trim();
      } catch (e) {
        recordFailure(ep.id, e);
        errors.push(`${ep.id}: ${String(e.message || e).slice(0, 70)}`);
      }
    }
    if (round < 2) await sleep(800 * (round + 1));
  }
  throw new Error(`Semua jalur web gagal (${errors.length} percobaan). ${errors.slice(0, 3).join(' | ')}`);
}

// ---------- pemantauan kesehatan (gateway selalu aktif) ----------

async function probeEndpoint(ep) {
  const st = states.get(ep.id);
  const t0 = Date.now();
  try {
    await acquire();
    const out = await ep.translate('tes');
    if (!out || !out.trim()) throw new Error('respons kosong');
    st.ok = true;
    st.consecFail = 0;
    st.cooldownUntil = 0;
    st.lastError = null;
    st.latencyMs = Date.now() - t0;
  } catch (e) {
    st.ok = false;
    st.consecFail = Math.max(1, st.consecFail);
    st.lastError = String(e.message || e).slice(0, 140);
    st.latencyMs = Date.now() - t0;
    if (e instanceof RateLimitError) st.cooldownUntil = Date.now() + 30_000;
  }
  st.checkedAt = Date.now();
}

/**
 * Status semua endpoint (dipakai /api/gateway & watchdog).
 * Endpoint sehat diperiksa ulang tiap 5 menit, yang mati tiap 40 detik
 * sehingga pemulihan terdeteksi otomatis.
 */
export async function webEndpointsStatus(force = false) {
  const now = Date.now();
  const staleMs = (ok) => (ok ? 5 * 60_000 : 40_000);
  const toProbe = force
    ? ENDPOINTS
    : ENDPOINTS.filter((ep) => {
      const st = states.get(ep.id);
      return st.checkedAt === 0 || now - st.checkedAt > staleMs(st.ok);
    });
  if (toProbe.length) await Promise.all(toProbe.map((ep) => probeEndpoint(ep)));
  return {
    anyOk: ENDPOINTS.some((ep) => states.get(ep.id).ok),
    endpoints: ENDPOINTS.map((ep) => {
      const st = states.get(ep.id);
      return {
        id: ep.id,
        label: ep.label,
        ok: st.ok,
        latencyMs: st.latencyMs,
        lastError: st.lastError,
        cooling: st.cooldownUntil > Date.now(),
      };
    }),
  };
}

/** Uji satu teks kecil lewat SETIAP endpoint secara terpisah (diagnostik). */
export async function testEndpoints(text) {
  const src = String(text || 'tes').slice(0, 2000);
  const out = [];
  for (const ep of ENDPOINTS) {
    const t0 = Date.now();
    try {
      await acquire();
      const r = await epTranslateWhole(ep, src);
      out.push({ id: ep.id, label: ep.label, ok: true, latencyMs: Date.now() - t0, sample: String(r).slice(0, 300) });
      recordSuccess(ep.id, Date.now() - t0);
    } catch (e) {
      out.push({ id: ep.id, label: ep.label, ok: false, latencyMs: Date.now() - t0, error: String(e.message || e).slice(0, 180) });
      recordFailure(ep.id, e);
    }
  }
  return out;
}

let loopStarted = false;
/** Loop latar belakang: menjaga status endpoint segar & meluruhkan perlambatan. */
export function startEndpointHealthLoop() {
  if (loopStarted) return;
  loopStarted = true;
  const tick = () => webEndpointsStatus(false).catch(() => {});
  tick(); // pemanasan saat server mulai
  const t = setInterval(tick, 45_000);
  t.unref?.();
  const d = setInterval(() => {
    if (Date.now() > globalSlowUntil) globalFactor = Math.max(1, globalFactor / 1.5);
  }, 30_000);
  d.unref?.();
}
