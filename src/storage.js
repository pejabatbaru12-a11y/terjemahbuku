// storage.js — lokasi & helper penyimpanan pekerjaan (dipakai jobs.js, exporter.js, server.js)
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(process.cwd(), 'data', 'jobs');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const jobDir = (id) => path.join(DATA_DIR, id);
export const chunkPath = (id, i) => path.join(jobDir(id), 'chunks', `${String(i).padStart(5, '0')}.json`);
export const assetsDir = (id) => path.join(jobDir(id), 'assets');

/** Nama aset aman (anti path-traversal). */
export function safeAssetName(name) {
  const s = String(name || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(s) || s.includes('..')) return null;
  return s;
}

const MIME_BY_EXT = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', tiff: 'image/tiff',
};

export function mimeByExt(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
  return (m && MIME_BY_EXT[m[1].toLowerCase()]) || 'application/octet-stream';
}

/** Simpan sekumpulan aset (gambar) milik satu pekerjaan. */
export async function saveAssets(id, assets) {
  if (!assets || assets.length === 0) return [];
  const dir = assetsDir(id);
  await fsp.mkdir(dir, { recursive: true });
  const metas = [];
  for (const a of assets) {
    const name = safeAssetName(a.name);
    if (!name || !Buffer.isBuffer(a.buffer) || !a.buffer.length) continue;
    await fsp.writeFile(path.join(dir, name), a.buffer);
    metas.push({ name, mediaType: a.mediaType || mimeByExt(name) });
  }
  return metas;
}

/** Baca satu aset. Melempar bila nama tidak valid / berkas tidak ada. */
export async function readAsset(id, name) {
  const safe = safeAssetName(name);
  if (!safe) throw new Error('Nama aset tidak valid.');
  return fsp.readFile(path.join(assetsDir(id), safe));
}
