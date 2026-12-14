// verify_job.mjs — uji UI halaman pekerjaan (upload via API → buka di browser)
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:3000';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

// 1. unggah via API
const fd = new FormData();
fd.append('file', new Blob([fs.readFileSync('test-data/sample_book.txt')]), 'sample_book.txt');
fd.append('style', 'alamiah');
fd.append('engine', 'auto');
const up = await (await fetch(`${BASE}/api/upload`, { method: 'POST', body: fd })).json();
console.log('job:', up.id, 'chunks:', up.chunkCount);

// 2. mulai & tunggu ≥2 chunk selesai
await fetch(`${BASE}/api/jobs/${up.id}/start`, { method: 'POST' });
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 2000));
  const j = await (await fetch(`${BASE}/api/jobs/${up.id}`)).json();
  if (j.stats.doneChunks >= 2) break;
}

// 3. buka halaman pekerjaan (SSE membuat networkidle tidak pernah tercapai)
await page.goto(`${BASE}/#/job/${up.id}`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(3500);

const state = {};
state.title = (await page.textContent('#jobTitle'))?.trim();
state.statusChip = (await page.textContent('#statusChip'))?.trim();
state.badges = (await page.textContent('#jobBadges'))?.replace(/\s+/g, ' ').trim();
state.controls = (await page.$$eval('#jobControls button', (bs) => bs.map((b) => b.textContent.trim())));
state.readerHasText = (await page.$$eval('#readerBody p', (ps) => ps.length)) > 0;
state.readerSample = (await page.textContent('#readerBody'))?.replace(/\s+/g, ' ').slice(0, 140);
state.pct = (await page.textContent('#progressPct'))?.trim();

// 4. tab terjemahan
await page.click('#readerTabs .tab[data-mode="trans"]');
await page.waitForTimeout(400);
state.tabTransSample = (await page.textContent('#readerBody'))?.replace(/\s+/g, ' ').slice(0, 120);

// 5. tangkap layar
await page.screenshot({ path: '/tmp/shot_job.png' });

state.jsErrors = errors;
console.log(JSON.stringify(state, null, 2));

// 6. bersihkan
await fetch(`${BASE}/api/jobs/${up.id}`, { method: 'DELETE' });
await browser.close();
