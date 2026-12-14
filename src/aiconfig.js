// aiconfig.js — konfigurasi mesin AI milik pengguna (OPSIONAL)
// Gateway bawaan (gratis, tanpa kunci) adalah jalur utama TerjemahBuku.
// Kunci di sini hanya untuk pengguna yang ingin memakai kuota AI sendiri
// (Grok/xAI, Z.ai, OpenAI, Gemini, DeepSeek, Groq — semua kompatibel OpenAI).
// Disimpan saat runtime di $DATA_DIR — tidak pernah dikemas dalam paket deploy.
import fsp from 'node:fs/promises';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(process.cwd(), 'data');
const USER_CONFIG = path.join(DATA_DIR, 'z-ai-config.json');

// ---------- preset penyedia (semua kompatibel OpenAI chat/completions) ----------
export const PROVIDER_PRESETS = [
  {
    id: 'grok', label: 'Grok (xAI)', baseUrl: 'https://api.x.ai/v1', model: 'grok-4-fast',
    hint: 'Kunci API dari console.x.ai — terjemahan Grok yang halus.',
  },
  {
    id: 'zai', label: 'Z.ai (GLM)', baseUrl: 'https://api.z.ai/api/paas/v4', model: 'glm-4.6',
    hint: 'Kunci API dari z.ai — model GLM, sangat baik untuk terjemahan.',
  },
  {
    id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
    hint: 'Kunci API dari platform.openai.com.',
  },
  {
    id: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.0-flash',
    hint: 'Kunci API dari aistudio.google.com (tingkat gratis tersedia).',
  },
  {
    id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
    hint: 'Kunci API dari platform.deepseek.com — murah dan baik.',
  },
  {
    id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile',
    hint: 'Kunci API dari console.groq.com — sangat cepat, tingkat gratis.',
  },
  {
    id: 'custom', label: 'Lainnya (kompatibel OpenAI)', baseUrl: '', model: '',
    hint: 'Masukkan URL basis dan nama model sendiri.',
  },
];

export function userConfigPath() {
  return USER_CONFIG;
}

async function readValidJson(file) {
  const raw = JSON.parse(await fsp.readFile(file, 'utf8'));
  if (raw && typeof raw.baseUrl === 'string' && typeof raw.apiKey === 'string' && raw.baseUrl && raw.apiKey) {
    // kompatibel dengan format lama (tanpa provider/model)
    const preset = PROVIDER_PRESETS.find((p) => p.baseUrl === raw.baseUrl.replace(/\/+$/, ''));
    return {
      baseUrl: raw.baseUrl,
      apiKey: raw.apiKey,
      provider: typeof raw.provider === 'string' && raw.provider ? raw.provider : (preset?.id || 'custom'),
      model: typeof raw.model === 'string' && raw.model ? raw.model : (preset?.model || null),
    };
  }
  return null;
}

/**
 * Konfigurasi AI milik pengguna bila ada (berkas tersimpan → variabel lingkungan).
 * @returns {Promise<{baseUrl:string,apiKey:string,provider:string,model:string|null,source:'user'|'env'}|null>}
 */
export async function readUserConfig() {
  try {
    const c = await readValidJson(USER_CONFIG);
    if (c) return { ...c, source: 'user' };
  } catch { /* belum ada */ }
  if (process.env.ZAI_BASE_URL && process.env.ZAI_API_KEY) {
    return { baseUrl: process.env.ZAI_BASE_URL, apiKey: process.env.ZAI_API_KEY, provider: 'custom', model: process.env.ZAI_MODEL || null, source: 'env' };
  }
  return null;
}

export async function userConfigured() {
  return !!(await readUserConfig());
}

export async function saveUserConfig({ baseUrl, apiKey, model, provider }) {
  const b = String(baseUrl || '').trim().replace(/\/+$/, '');
  const k = String(apiKey || '').trim();
  const m = String(model || '').trim();
  const p = PROVIDER_PRESETS.some((x) => x.id === provider) ? provider : 'custom';
  if (!/^https?:\/\/.+/i.test(b)) throw new Error('URL basis tidak valid — harus diawali http:// atau https://.');
  if (k.length < 8) throw new Error('Kunci API terlalu pendek.');
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${USER_CONFIG}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify({ baseUrl: b, apiKey: k, model: m || null, provider: p, savedAt: Date.now() }, null, 2), { mode: 0o600 });
  await fsp.rename(tmp, USER_CONFIG);
  return { baseUrl: b, apiKey: k, model: m || null, provider: p };
}

export async function deleteUserConfig() {
  try {
    await fsp.unlink(USER_CONFIG);
    return true;
  } catch {
    return false;
  }
}
