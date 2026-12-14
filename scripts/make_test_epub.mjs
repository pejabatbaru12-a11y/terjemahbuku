// make_test_epub.mjs — buat EPUB uji dengan struktur buku lengkap
// (judul bab, subjudul, paragraf, kutipan, daftar, pemisah adegan, gambar, keterangan gambar)
import JSZip from 'jszip';
import fs from 'node:fs';
import zlib from 'node:zlib';

// ---------- PNG valid buatan sendiri (RGB solid) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit, truecolor RGB
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      const o = row + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const PNG_COVER = makePng(24, 36, [180, 83, 10]);   // oranye terakota
const PNG_PETA = makePng(40, 24, [64, 96, 140]);    // biru laut

const xhtml = (title, body) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">
<head><meta charset="utf-8"/><title>${title}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>`;

const chapters = [
  {
    id: 'chap1',
    title: 'The Old Sailor and the Sea',
    body: `
<h1>The Old Sailor and the Sea</h1>
<p class="first">The old sailor sat at the edge of the harbor, watching the tide pull the boats like a patient shepherd. For forty years he had crossed the same waters, and yet every morning the sea offered him something new — a color, a sound, a memory floating on the foam.</p>
<p>He remembered his first voyage as if it were yesterday. The crew had laughed at his small hands, but by the second week he could tie a bowline faster than any man aboard. The captain, a quiet man from the north, only nodded once, and that nod had warmed him for a whole winter.</p>
<blockquote><p>The sea, once it casts its spell, holds one in its net of wonder forever.</p></blockquote>
<p><i>To every young sailor who dreams of salt and stars, this chapter is offered as a lantern.</i></p>
<hr/>
<p>That evening the wind changed. The gulls cried in a different key, and the water turned the color of hammered iron. The old sailor knew these signs the way a farmer knows the smell of rain before the first drop falls.</p>
<h3>A Storm Approaches</h3>
<p>He made his preparations quietly, in the order his captain had taught him long ago:</p>
<ul>
<li>Check the rigging twice, then check it once more.</li>
<li>Close every hatch, starting from the bow.</li>
<li>Wake the youngest hand and teach him what to listen for.</li>
</ul>
<p>When the first wave struck the breakwater, he was already sitting safely on the stone steps, drinking tea from a dented blue cup, unbothered.</p>
<figure><img src="images/peta.png" alt="Map of the harbor"/><figcaption>Fig. 1 — The harbor and its secret routes.</figcaption></figure>
<p>By morning the storm had passed, leaving the harbor strewn with kelp and small silver fish. The old sailor counted them, as he always did, and found the number lucky.</p>`,
  },
  {
    id: 'chap2',
    title: 'Letters from the Lighthouse',
    body: `
<h1>Letters from the Lighthouse</h1>
<p class="first">Every month, the lighthouse keeper wrote one letter and never sent it. The letters piled up in a wooden box under the lamp room, addressed to people who had long stopped waiting for news: his brother in the city, the girl who used to sell bread at the pier, a professor who once spent a stormy night explaining the names of stars.</p>
<p>In the third letter he wrote:</p>
<blockquote><p>I have learned that light is a kind of language. It repeats itself every twelve seconds, and still the ships are grateful, as I am grateful for the sound of your voice, though I hear it only in memory.</p></blockquote>
<p>He kept a strict inventory of his small world:</p>
<ol>
<li>One kettle, dented on the left side.</li>
<li>Fourteen books, two of them unread on purpose, saved like dessert.</li>
<li>One telescope with a scratch across the lens, through which every star wears a small white scar.</li>
</ol>
<hr/>
<p>On clear nights he climbed the spiral stairs and read the constellations like a familiar newspaper. The professor would have been proud; he had finally learned all the names, and even invented a few of his own for the gaps between the official stars.</p>
<h3>The Visit</h3>
<p>One spring morning a boat arrived carrying a young woman with a notebook. She was writing a book about lighthouses, she explained, and had chosen his because it was the farthest from anywhere a person could stand and still be on the map.</p>
<p><i>She stayed for three days, and the box of letters gained one more that would never be sent.</i></p>`,
  },
  {
    id: 'chap3',
    title: 'The Tide Clock',
    body: `
<h1>The Tide Clock</h1>
<p class="first">In the harbor office hung a tide clock that no longer worked. The hands had stopped at half past flood, and the clerks had agreed, without ever discussing it, to leave it that way. A stopped clock, the eldest clerk used to say, is right twice a day; a stopped tide clock is right forever, because the sea always comes back.</p>
<p>The young clerk, Maren, did not believe this. She believed in calendars, in filing systems, and in the quiet dignity of correct paperwork. But she also believed in the old sailor, and when he asked her to help him repair the clock, she said yes before she could think of a reason to say no.</p>
<h3>What They Found Inside</h3>
<p>Behind the clock face, wrapped in oilcloth, was a small brass key and a note in faded ink:</p>
<blockquote><p>For whoever keeps the time now: the sea owes us nothing. We owe the sea everything. Wind the spring gently, and never on a Sunday.</p></blockquote>
<p>Maren read the note four times. Then she wound the spring, gently, and not on a Sunday.</p>
<hr/>
<p>The clock ticked again that afternoon, and the whole office came to listen. Something in the sound made the youngest clerk cry, though she could not explain why. The old sailor only nodded, once, the way his captain had nodded at him forty years before — a nod that could warm a person for a whole winter.</p>
<p><i>And the tide, patient as ever, came back.</i></p>`,
  },
];

const zip = new JSZip();
zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
zip.file('OEBPS/images/cover.png', PNG_COVER);
zip.file('OEBPS/images/peta.png', PNG_PETA);
zip.file('OEBPS/style.css', 'body{font-family:serif} p{text-align:justify}');

const manifest = chapters.map((c) => `    <item id="${c.id}" href="${c.id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n');
const spine = chapters.map((c) => `    <itemref idref="${c.id}"/>`).join('\n');
zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:11aa22bb-33cc-4ddd-8eee-ff0011223344</dc:identifier>
    <dc:title>The Harbor of Small Lanterns</dc:title>
    <dc:creator>E. Marlowe</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>
${manifest}
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
  </manifest>
  <spine>
${spine}
  </spine>
</package>`);
zip.file('OEBPS/nav.xhtml', xhtml('Daftar Isi', `<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops" id="toc"><h2>Contents</h2><ol>${chapters.map((c) => `<li><a href="${c.id}.xhtml">${c.title}</a></li>`).join('')}</ol></nav>`));
for (const c of chapters) zip.file(`OEBPS/${c.id}.xhtml`, xhtml(c.title, c.body));

const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
fs.mkdirSync('test-data', { recursive: true });
fs.writeFileSync('test-data/the_harbor_of_small_lanterns.epub', buf);
console.log('OK: test-data/the_harbor_of_small_lanterns.epub', buf.length, 'bytes');
