// screenshot_reader.mjs — tangkap layar halaman pembaca buku (baca.html)
import { chromium } from 'playwright';

const base = 'http://localhost:3000';
const id = process.argv[2];
if (!id) { console.error('pakai: node screenshot_reader.mjs <jobid>'); process.exit(1); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

// halaman pembaca
await page.goto(`${base}/baca.html?id=${id}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
await page.screenshot({ path: '/tmp/render/reader-top.jpg' });

// scroll ke bab 1
await page.click('#tocList li:nth-child(1) a');
await page.waitForTimeout(900);
await page.screenshot({ path: '/tmp/render/reader-ch1.jpg' });

// mode dwibahasa
await page.click('#modeSwitch button[data-mode="bi"]');
await page.waitForTimeout(500);
await page.screenshot({ path: '/tmp/render/reader-bi.jpg' });

// tema gelap + kembali mode terjemahan
await page.click('#modeSwitch button[data-mode="trans"]');
await page.click('.theme-dot.t-dark');
await page.waitForTimeout(500);
await page.screenshot({ path: '/tmp/render/reader-dark.jpg' });

// halaman utama (job view)
await page.goto(`${base}/#/job/${id}`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
await page.screenshot({ path: '/tmp/render/app-job.jpg', fullPage: false });

// beranda
await page.goto(`${base}/`, { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
await page.screenshot({ path: '/tmp/render/app-home.jpg' });

await browser.close();
console.log('OK: screenshot tersimpan di /tmp/render/');
