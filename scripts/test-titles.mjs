// test-titles.mjs — debug terjemahan judul via gateway
import { translateBookTitles } from '../src/gateway.js';
import { googleTranslateChunk } from '../src/gateway.js';

const bookTitle = 'THE KEEPER OF GLASS';
const items = [
  { i: 0, title: 'Chapter One — The Lighthouse' },
  { i: 1, title: 'Chapter Two — The Message' },
  { i: 2, title: 'Chapter Three — The Return' },
];

console.log('--- langsung googleTranslateChunk(joined) ---');
try {
  const joined = [bookTitle, ...items.map((t) => t.title)].join('\n\n');
  console.log('input :', JSON.stringify(joined));
  const out = await googleTranslateChunk(joined);
  console.log('output:', JSON.stringify(out));
  console.log('paras :', out.split(/\n\s*\n/).filter((p) => p.trim()).length, '(harus 4)');
} catch (e) {
  console.log('GAGAL:', e.message);
}

console.log('--- translateBookTitles engine google ---');
try {
  const r = await translateBookTitles(bookTitle, items, { engine: 'google' });
  console.log('bookTitle:', JSON.stringify(r?.bookTitle));
  console.log('chapters :', JSON.stringify([...(r?.chapters || [])].map(([k, v]) => [k, v])));
} catch (e) {
  console.log('GAGAL:', e.message);
}
