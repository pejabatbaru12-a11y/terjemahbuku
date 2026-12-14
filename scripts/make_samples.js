// make_samples.js — membuat buku sampel (txt, docx, epub, pdf) untuk pengujian
import fs from 'node:fs';
import { Document, Packer, Paragraph, HeadingLevel } from 'docx';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';

const DIR = '/home/z/my-project/book-translator/test-data';
fs.mkdirSync(DIR, { recursive: true });

const chapters = [
  {
    title: 'Chapter One — The Lighthouse',
    paras: [
      'The old lighthouse keeper had not spoken to another human being in forty-three days. He counted them each morning with a piece of chalk, marking the wall beside his cot the way prisoners do in stories.',
      'Outside, the Atlantic threw itself against the rocks with practiced fury. Elias Watch had lived on this rock for so long that he no longer heard the sea; he felt it, the way one feels a heartbeat.',
      'That morning, a bottle washed ashore. It was green glass, sealed with wax, and inside it a rolled page that would change everything he believed about the night of the storm in 1972.',
    ],
  },
  {
    title: 'Chapter Two — The Message',
    paras: [
      '"You were never meant to be here," the letter began. The handwriting was his sister\'s, unmistakably, though she had been dead for eleven years.',
      'Elias read the page four times. Then he made tea, because the body insists on its small ceremonies even when the world tilts sideways.',
      'By noon he had made his decision. He would row to the mainland for the first time since the funeral, and he would find out who had written a lie so gentle it felt like a second chance.',
    ],
  },
  {
    title: 'Chapter Three — Crossing',
    paras: [
      'The crossing took two hours. Gulls followed the little boat, screaming advice nobody asked for. Halfway across, the fog arrived without warning, soft and total, like snowfall made of breath.',
      'He thought about the letter in his pocket, about the words \'the light was never for ships.\' If that was true, then what had he been tending all these years?',
      'When the harbor finally appeared, Elias realized he was afraid of land. It had happened to others, the keepers said. The shore can be the loneliest place of all, when you have forgotten how to be among the living.',
    ],
  },
];

function parasText(ch) { return ch.paras.join('\n\n'); }

// ---------- TXT ----------
{
  const lines = ['THE KEEPER OF GLASS', 'a short story', ''];
  for (const ch of chapters) lines.push('', ch.title, '', parasText(ch));
  fs.writeFileSync(`${DIR}/sample_book.txt`, lines.join('\n'), 'utf8');
}

// ---------- DOCX ----------
{
  const children = [];
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, text: 'THE KEEPER OF GLASS' }));
  for (const ch of chapters) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, text: ch.title }));
    for (const p of ch.paras) children.push(new Paragraph({ text: p }));
  }
  const doc = new Document({ sections: [{ children }] });
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(`${DIR}/sample_book.docx`, buf);
}

// ---------- EPUB ----------
{
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
  const items = [];
  const spine = [];
  chapters.forEach((ch, i) => {
    const href = `ch${i + 1}.xhtml`;
    items.push(`<item id="c${i + 1}" href="${href}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="c${i + 1}"/>`);
    const body = ch.paras.map((p) => `    <p>${p.replace(/&/g, '&amp;')}</p>`).join('\n');
    zip.file(`OEBPS/${href}`, `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${ch.title}</title></head>
<body><h2>${ch.title}</h2>
${body}
</body></html>`);
  });
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Keeper of Glass</dc:title>
    <dc:creator>E. M. Harbor</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="uid">urn:uuid:1234-5678</dc:identifier>
  </metadata>
  <manifest>${items.join('')}</manifest>
  <spine>${spine.join('')}</spine>
</package>`);
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(`${DIR}/sample_book.epub`, buf);
}

// ---------- PDF ----------
{
  const doc = new PDFDocument({ size: 'A5', margins: { top: 50, bottom: 50, left: 55, right: 55 } });
  const out = fs.createWriteStream(`${DIR}/sample_book.pdf`);
  doc.pipe(out);
  doc.font('Helvetica-Bold').fontSize(20).text('THE KEEPER OF GLASS', { align: 'center' });
  doc.moveDown();
  doc.font('Helvetica').fontSize(11);
  for (const ch of chapters) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(13).text(ch.title);
    doc.moveDown(0.5);
    doc.font('Helvetica').fontSize(10.5);
    for (const p of ch.paras) { doc.text(p, { align: 'justify' }); doc.moveDown(0.4); }
  }
  doc.end();
  await new Promise((r) => out.on('close', r));
}

console.log('OK — sampel dibuat di', DIR);
