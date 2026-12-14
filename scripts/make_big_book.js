// make_big_book.js — buku uji besar (±150 potongan) untuk uji jeda/resume
import fs from 'node:fs';

const DIR = '/home/z/my-project/book-translator/test-data';
const words = 'harbor lantern tide salt stone gull wave rope bell keeper night morning letter bottle wax rope storm glass light rock silence fog horn rope deck sail star compass island shore water wind rope anchor'.split(' ');
const rnd = (n) => Math.floor(Math.random() * n);

function para(minW = 60, maxW = 120) {
  const n = minW + rnd(maxW - minW);
  const parts = [];
  for (let i = 0; i < n; i++) parts.push(words[rnd(words.length)]);
  let s = parts.join(' ');
  s = s[0].toUpperCase() + s.slice(1) + '.';
  return s;
}

const lines = ['THE LONG TIDE', ''];
for (let c = 1; c <= 12; c++) {
  lines.push(``, `Chapter ${c}`, ``);
  const paras = 12 + rnd(6);
  for (let p = 0; p < paras; p++) lines.push(para());
  lines.push('');
}
fs.writeFileSync(`${DIR}/big_book.txt`, lines.join('\n'), 'utf8');
const stat = fs.statSync(`${DIR}/big_book.txt`);
console.log('big_book.txt:', Math.round(stat.size / 1024), 'KB');
