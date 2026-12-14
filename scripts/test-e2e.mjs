// test-e2e.mjs — uji end-to-end gateway: unggah → terjemahkan → ekspor
const BASE = 'http://127.0.0.1:3000';
import fs from 'node:fs';

const mode = process.argv[2] || 'ai'; // ai | google | auto
const file = process.argv[3] || 'test-data/sample_book.txt';

async function main() {
  // 1. unggah
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(file)]), file.split('/').pop());
  fd.append('style', 'alamiah');
  fd.append('concurrency', '4');
  fd.append('chunkChars', '1500');
  fd.append('engine', mode);
  const up = await fetch(`${BASE}/api/upload`, { method: 'POST', body: fd });
  const job = await up.json();
  if (!up.ok) throw new Error('upload gagal: ' + JSON.stringify(job));
  console.log(`[1] unggah OK — id=${job.id} chunks=${job.chunkCount} chars=${job.totalChars} engine=${job.options.engine}`);

  // 2. mulai
  const st = await fetch(`${BASE}/api/jobs/${job.id}/start`, { method: 'POST' });
  console.log('[2] start:', st.status, JSON.stringify(await st.json()).slice(0, 120));

  // 3. tunggu selesai (maks 6 menit)
  const t0 = Date.now();
  let j;
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${BASE}/api/jobs/${job.id}`);
    j = await res.json();
    const s = j.stats;
    process.stdout.write(`\r[3] ${s.percent}% (${s.doneChunks}/${j.chunkCount}) err=${s.errorChunks} engine=${JSON.stringify(s.engines)}    `);
    if (j.status === 'completed' || j.status === 'paused' || j.status === 'canceled' || Date.now() - t0 > 360000) break;
  }
  // tunggu sebentar agar terjemahan judul (asinkron) sempat selesai
  for (let k = 0; k < 4 && !j.titleIndo; k++) {
    await new Promise((r) => setTimeout(r, 2500));
    j = await (await fetch(`${BASE}/api/jobs/${job.id}`)).json();
  }
  console.log(`\n[3] status akhir: ${j.status} — done=${j.stats.doneChunks}/${j.chunkCount} error=${j.stats.errorChunks} engines=${JSON.stringify(j.stats.engines)} titleIndo=${JSON.stringify(j.titleIndo)}`);
  if (j.note) console.log('    note:', j.note);

  // 4. cek isi chunk pertama
  const ch = await (await fetch(`${BASE}/api/jobs/${job.id}/chunks?from=0&to=0`)).json();
  const c0 = ch.chunks[0];
  console.log('[4] chunk0 engine=' + c0.engine + ' status=' + c0.status);
  console.log('    asli    :', JSON.stringify(c0.text.slice(0, 90)));
  console.log('    terjmh. :', JSON.stringify((c0.translated || '').slice(0, 120)));

  // 5. ekspor TXT + EPUB
  for (const fmt of ['txt', 'epub']) {
    const r = await fetch(`${BASE}/api/jobs/${job.id}/export?format=${fmt}`);
    const buf = Buffer.from(await r.arrayBuffer());
    const out = `/tmp/e2e_export.${fmt}`;
    fs.writeFileSync(out, buf);
    console.log(`[5] ekspor ${fmt}: HTTP ${r.status} ${buf.length} byte → ${out} (mulai: ${JSON.stringify(buf.slice(0, 40).toString('utf8'))})`);
  }

  // 6. hapus pekerjaan uji
  const del = await fetch(`${BASE}/api/jobs/${job.id}`, { method: 'DELETE' });
  console.log('[6] hapus job uji:', del.status);

  if (j.status !== 'completed' || j.stats.errorChunks > 0) {
    console.log('E2E_FAIL');
    process.exit(1);
  }
  console.log('E2E_OK');
}

main().catch((e) => { console.error('E2E_ERROR', e); process.exit(1); });
