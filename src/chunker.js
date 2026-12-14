// chunker.js — memecah teks bab menjadi potongan (chunk) untuk diterjemahkan

export function splitSentences(text) {
  // pisah pada akhir kalimat (. ! ? …) termasuk yang diikuti tanda kutip/kurung
  const parts = text.split(/(?<=[.!?\u2026]["\u201D\u2019')\]]?)\s+/);
  return parts.filter((p) => p.trim());
}

export function splitLongParagraph(text, maxChars) {
  if (text.length <= maxChars) return [text];
  const sentences = splitSentences(text);
  if (sentences.length <= 1) {
    // tidak ada batas kalimat: potong paksa pada spasi terdekat
    const out = [];
    let rest = text;
    while (rest.length > maxChars) {
      let cut = rest.lastIndexOf(' ', maxChars);
      if (cut < maxChars * 0.5) cut = maxChars;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
    return out;
  }
  // gabungkan kalimat hingga mendekati setengah dari maxChars per paragraf baru
  const out = [];
  let cur = '';
  for (const s of sentences) {
    if (cur && (cur.length + s.length + 1) > maxChars) { out.push(cur.trim()); cur = s; }
    else cur = cur ? cur + ' ' + s : s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * Memecah teks satu bab menjadi chunk berukuran ± targetChars karakter.
 * Batas chunk selalu berada di antara paragraf bila memungkinkan.
 */
export function chunkChapterText(text, targetChars = 3000, hardMax = 4800) {
  const rawParas = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const paras = [];
  for (const p of rawParas) {
    if (p.length > hardMax) paras.push(...splitLongParagraph(p, hardMax));
    else paras.push(p);
  }
  if (paras.length === 0) return [];

  const chunks = [];
  let cur = [];
  let curLen = 0;
  const flush = () => {
    if (cur.length) { chunks.push(cur.join('\n\n')); cur = []; curLen = 0; }
  };
  for (const p of paras) {
    // paragraf besar sendirian atau melewati target → tutup chunk saat ini dulu
    if (curLen >= targetChars * 0.75 && curLen + p.length + 2 > targetChars) flush();
    cur.push(p);
    curLen += p.length + 2;
    if (curLen >= targetChars) flush();
  }
  flush();
  return chunks.filter((c) => c.trim());
}

/**
 * Versi peka-tata-letak: memecah bab berbasis BLOK menjadi chunk.
 * Setiap chunk membawa paraMap = indeks blok asal tiap paragrafnya,
 * sehingga hasil terjemahan bisa dipasangkan kembali ke blok yang tepat
 * (judul kecil, paragraf, kutipan, butir daftar, dll).
 *
 * @param {Array<{tag?:string,text?:string,...}>} blocks blok bab (termasuk img/hr)
 * @returns {{chunks: Array<{text:string, paraMap:number[], blockStart:number, blockEnd:number}>, textBlocks: number[]}}
 */
export function chunkChapterBlocks(blocks, targetChars = 3000, hardMax = 4800) {
  const paras = []; // {text, blockIdx}
  const textBlocks = [];
  blocks.forEach((b, bi) => {
    const text = String(b?.text || '').trim();
    if (!text) return;
    textBlocks.push(bi);
    if (text.length > hardMax) {
      for (const part of splitLongParagraph(text, hardMax)) paras.push({ text: part, blockIdx: bi });
    } else {
      paras.push({ text, blockIdx: bi });
    }
  });
  if (paras.length === 0) return { chunks: [], textBlocks };

  const chunks = [];
  let cur = [];
  let curLen = 0;
  const flush = () => {
    if (cur.length) {
      chunks.push({
        text: cur.map((p) => p.text).join('\n\n'),
        paraMap: cur.map((p) => p.blockIdx),
        blockStart: cur[0].blockIdx,
        blockEnd: cur[cur.length - 1].blockIdx,
      });
      cur = [];
      curLen = 0;
    }
  };
  for (const p of paras) {
    if (curLen >= targetChars * 0.75 && curLen + p.text.length + 2 > targetChars) flush();
    cur.push(p);
    curLen += p.text.length + 2;
    if (curLen >= targetChars) flush();
  }
  flush();
  return { chunks: chunks.filter((c) => c.text.trim()), textBlocks };
}
