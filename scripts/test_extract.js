// test_extract.js — uji ekstraksi semua format tanpa server
import fs from 'node:fs';
import { extractDocument } from '../src/extract.js';
import { chunkChapterText } from '../src/chunker.js';

const DIR = '/home/z/my-project/book-translator/test-data';
const files = ['sample_book.epub', 'sample_book.docx', 'sample_book.pdf', 'sample_book.txt'];

for (const f of files) {
  const buf = fs.readFileSync(`${DIR}/${f}`);
  try {
    const doc = await extractDocument(f, buf);
    console.log(`\n=== ${f} ===`);
    console.log(`format=${doc.format} title="${doc.title}" author=${doc.author} chars=${doc.totalChars} pages~${doc.pageCount} chapters=${doc.chapters.length}`);
    for (const ch of doc.chapters) {
      const chunks = chunkChapterText(ch.text, 1500);
      console.log(`  [${ch.title}] ${ch.text.length} chars → ${chunks.length} chunk; awal: ${JSON.stringify(ch.text.slice(0, 70))}`);
    }
  } catch (e) {
    console.log(`\n=== ${f} === GAGAL: ${e.message}`);
  }
}
