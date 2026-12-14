// test_live.mjs — uji asap di situs publik: unggah → terjemahkan (Google gratis) → ekspor
const BASE = 'https://terjemahbuku-jdke.zai-ai.site';
import fs from 'node:fs';

const text = `THE LANTERN KEEPER
a short tale

Chapter One — Arrival

The bus dropped Mara at the edge of the village just as the rain began. She had one suitcase, a folded umbrella, and her grandmother's address written on the back of an old receipt.

The streets were empty. Water ran along the gutters in small rivers, and the streetlights made yellow circles on the wet pavement.

An old man opened the door before she could knock. "You look like her," he said, and let her in without another word.

Chapter Two — The Room

The room at the top of the house smelled of paper and sea salt. On the desk sat a brass lantern, polished so carefully it seemed to glow even in the dark.

That night, Mara dreamed of ships and quiet water, and of a light that moved slowly across the bay.`;

async function main() {
  console.log('situs:', BASE);
  const fd = new FormData();
  fd.append('file', new Blob([text]), 'lantern_keeper.txt');
  fd.append('style', 'alamiah');
  fd.append('concurrency', '2');
  fd.append('chunkChars', '1500');
  fd.append('engine', 'auto');
  const up = await fetch(`${BASE}/api/upload`, { method: 'POST', body: fd });
  const job = await up.json();
  if (!up.ok) throw new Error('upload gagal: ' + JSON.stringify(job));
  console.log(`[1] unggah OK — id=${job.id} chunks=${job.chunkCount}`);

  await fetch(`${BASE}/api/jobs/${job.id}/start`, { method: 'POST' });
  console.log('[2] mulai — mesin google gratis');

  const t0 = Date.now();
  let j;
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${BASE}/api/jobs/${job.id}`);
    j = await res.json();
    process.stdout.write(`\r[3] ${j.stats.percent}% (${j.stats.doneChunks}/${j.chunkCount}) engines=${JSON.stringify(j.stats.engines)}   `);
    if (j.status === 'completed' || j.status === 'paused' || j.status === 'canceled' || Date.now() - t0 > 240000) break;
  }
  for (let k = 0; k < 4 && !j.titleIndo; k++) {
    await new Promise((r) => setTimeout(r, 2500));
    j = await (await fetch(`${BASE}/api/jobs/${job.id}`)).json();
  }
  console.log(`\n[3] status: ${j.status} done=${j.stats.doneChunks}/${j.chunkCount} error=${j.stats.errorChunks} engines=${JSON.stringify(j.stats.engines)} titleIndo=${JSON.stringify(j.titleIndo)}`);

  const ch = await (await fetch(`${BASE}/api/jobs/${job.id}/chunks?from=0&to=0`)).json();
  const c0 = ch.chunks[0];
  console.log('[4] chunk0:', c0.engine, '|', JSON.stringify((c0.translated || '').slice(0, 110)));

  const r = await fetch(`${BASE}/api/jobs/${job.id}/export?format=epub`);
  const buf = Buffer.from(await r.arrayBuffer());
  console.log(`[5] ekspor EPUB: HTTP ${r.status} ${buf.length} byte`);

  await fetch(`${BASE}/api/jobs/${job.id}`, { method: 'DELETE' });
  console.log('[6] bersih — job uji dihapus');

  if (j.status === 'completed' && j.stats.errorChunks === 0 && c0.translated) console.log('LIVE_OK');
  else { console.log('LIVE_FAIL'); process.exit(1); }
}
main().catch((e) => { console.error('LIVE_ERROR', e.message); process.exit(1); });
