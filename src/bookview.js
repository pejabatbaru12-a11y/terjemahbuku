// bookview.js — bangun TAMPILAN BUKU terstruktur dari job + chunks.
// Inilah sumber kebenaran untuk halaman pembaca (baca.html) dan semua
// ekspor: tiap bab tersusun dari blok asli + terjemahannya, sehingga
// hasil akhir mengikuti tata letak buku aslinya.

const splitParas = (s) => String(s || '').split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);

function assetUrl(jobId, name) {
  return `/api/jobs/${jobId}/asset/${encodeURIComponent(name)}`;
}

function imgSrc(job, src) {
  if (!src) return null;
  if (/^asset:/i.test(src)) {
    const name = src.slice('asset:'.length);
    return assetUrl(job.id, name);
  }
  return src; // URL luar (http/…) — dipakai apa adanya
}

function assetName(src) {
  return /^asset:/i.test(String(src || '')) ? String(src).slice('asset:'.length) : null;
}

/**
 * @param {object} job objek job (dari jobs.js)
 * @param {Array<object|null>} chunks daftar chunk terurut indeks (getAllChunks)
 * @returns {object} tampilan buku
 */
export function buildBookView(job, chunks) {
  const list = chunks || [];
  // pra-hitung paragraf + status tiap chunk
  const info = list.map((c) => {
    if (!c) return null;
    const orig = splitParas(c.text);
    const trans = c.status === 'done' && c.translated ? splitParas(c.translated) : null;
    return {
      ...c,
      origParas: orig,
      transParas: trans,
      aligned: !!trans && trans.length === orig.length,
      done: c.status === 'done' && !!c.translated,
    };
  });

  const chapters = [];
  for (const ch of job.chapters) {
    const total = ch.chunkEnd - ch.chunkStart + 1;
    let doneCount = 0;
    for (let i = ch.chunkStart; i <= ch.chunkEnd; i++) {
      if (info[i]?.done) doneCount++;
    }

    const light = Array.isArray(ch.blocks) && ch.blocks.length ? ch.blocks : null;
    const outBlocks = [];

    if (light) {
      // peta terbalik: indeks blok → daftar {ci, pi}
      const inv = new Map();
      for (let i = ch.chunkStart; i <= ch.chunkEnd; i++) {
        const c = info[i];
        if (!c || !Array.isArray(c.paraMap)) continue;
        c.paraMap.forEach((bi, pi) => {
          if (!Number.isInteger(bi) || bi < 0 || bi >= light.length) return;
          if (!inv.has(bi)) inv.set(bi, []);
          inv.get(bi).push({ ci: i, pi });
        });
      }

      const misByEnd = new Map(); // blockEnd → chunk misaligned (untuk sisipan fallback)
      for (let i = ch.chunkStart; i <= ch.chunkEnd; i++) {
        const c = info[i];
        if (c && c.done && !c.aligned) {
          const end = Number.isInteger(c.blockEnd) ? c.blockEnd : null;
          if (end != null) {
            if (!misByEnd.has(end)) misByEnd.set(end, []);
            misByEnd.get(end).push(c);
          }
        }
      }

      light.forEach((b, bi) => {
        if (b.tag === 'img') {
          outBlocks.push({
            tag: 'img', src: imgSrc(job, b.src), asset: assetName(b.src), alt: b.alt || null,
            text: null, trans: null, pending: false,
          });
        } else if (b.tag === 'hr') {
          outBlocks.push({ tag: 'hr', text: null, trans: null, pending: false });
        } else {
          const refs = inv.get(bi) || [];
          if (refs.length === 0) {
            outBlocks.push({ tag: b.tag, text: b.text ?? null, trans: null, emph: b.emph || null, list: b.list || null, olStart: b.olStart ?? null, mono: !!b.mono, pending: true });
            return;
          }
          const origText = refs.map((r) => info[r.ci].origParas[r.pi]).filter(Boolean).join(' ');
          let trans = null;
          let pending = false;
          let broken = false;
          for (const r of refs) {
            const c = info[r.ci];
            if (!c.done) pending = true;
            else if (!c.aligned) broken = true;
          }
          if (!pending && !broken) {
            trans = refs.map((r) => info[r.ci].transParas[r.pi]).filter(Boolean).join(' ');
          }
          outBlocks.push({
            tag: b.tag,
            text: origText || null,
            trans,
            emph: b.emph || null,
            list: b.list || null,
            olStart: b.olStart ?? null,
            mono: !!b.mono,
            pending,
          });
        }
        // sisipkan fallback untuk chunk yang strukturnya berubah
        const mis = misByEnd.get(bi);
        if (mis) {
          for (const c of mis) {
            outBlocks.push({
              tag: 'p',
              text: c.origParas.join(' ') || null,
              trans: c.transParas ? c.transParas.join('\n\n') : null,
              emph: null, list: null, olStart: null, mono: false,
              pending: !c.transParas,
            });
          }
        }
      });
    } else {
      // pekerjaan lama tanpa struktur blok → paragraf polos
      for (let i = ch.chunkStart; i <= ch.chunkEnd; i++) {
        const c = info[i];
        if (!c) continue;
        if (!c.transParas) {
          for (const p of c.origParas) outBlocks.push({ tag: 'p', text: p, trans: null, pending: true });
          continue;
        }
        if (c.aligned) {
          c.origParas.forEach((o, k) => outBlocks.push({ tag: 'p', text: o, trans: c.transParas[k] || null, pending: false }));
        } else {
          outBlocks.push({ tag: 'p', text: c.origParas.join(' '), trans: c.transParas.join('\n\n'), pending: false });
        }
      }
    }

    chapters.push({
      index: ch.index,
      title: ch.title,
      titleIndo: ch.titleIndo || null,
      blocks: outBlocks,
      totalChunks: total,
      doneChunks: doneCount,
      complete: total > 0 && doneCount === total,
    });
  }

  return {
    id: job.id,
    title: job.title,
    titleIndo: job.titleIndo || null,
    author: job.author,
    format: job.format,
    status: job.status,
    note: job.note || null,
    cover: job.cover ? assetUrl(job.id, job.cover) : null,
    structured: !!chapters.some((c) => c.blocks.some((b) => b.tag && b.tag !== 'p')),
    chapters,
    progress: job.stats
      ? {
        doneChunks: job.stats.doneChunks || 0,
        totalChunks: job.chunkCount,
        percent: job.totalChars ? Math.min(100, Math.round(((job.stats.doneChars || 0) / job.totalChars) * 1000) / 10) : 0,
      }
      : null,
  };
}
