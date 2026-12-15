# TerjemahBuku — Penerjemah Buku ke Bahasa Indonesia

Terjemahkan buku utuh (hingga 1000+ halaman) ke Bahasa Indonesia langsung dari browser.
Mendukung **EPUB, DOCX, PDF, TXT, MD, HTML, FB2** dan mengekspor hasil ke
**TXT, DOCX, EPUB, PDF, HTML** — dwibahasa maupun terjemahan saja — dengan tata letak
yang mengikuti buku aslinya.

> **⚡ Versi GitHub Pages (statis, tanpa server)** — folder [`docs/`](docs/) berisi versi
> yang berjalan 100% di peramban pengguna: ekstraksi dokumen, terjemahan 4 jalur gratis
> (dipanggil langsung dari browser, tanpa kunci API), penyimpanan progres di IndexedDB,
> dan ekspor EPUB/DOCX/PDF/HTML/TXT — semuanya tanpa server. Aktifkan lewat
> **Settings → Pages → Deploy from branch → main → /docs**.
> Alamatnya menjadi: `https://<nama-user>.github.io/terjemahbuku/`

## Keunggulan

- **Gratis, tanpa kunci API** — gateway multi-jalur bawaan dengan pengalihan otomatis
  bila satu jalur kena batas (6 jalur berbeda + watchdog pemulihan otomatis).
- **Kualitas AI (opsional)** — bawa kunci sendiri: Grok (xAI), Z.ai (GLM), OpenAI,
  Gemini, DeepSeek, Groq — diisi lewat menu Pengaturan di situs, tanpa menyentuh kode.
- **Gaya terjemahan**: alamiah, formal, santai, atau sastra; glosarium khusus;
  kontrol concurrency & ukuran potongan teks.
- **Progres langsung** (SSE), jeda/lanjut, ulangi yang gagal, tampilan baca per bab,
  dan aset gambar buku ikut terbawa.

## Menjalankan

```bash
npm ci --omit=dev
npm start            # berjalan di http://0.0.0.0:3000
```

Variabel lingkungan: `PORT` (bawaan 3000), `DATA_DIR` (bawaan `./data`),
`ZAI_BASE_URL`+`ZAI_API_KEY`+`ZAI_MODEL` (kunci AI opsional).

Docker: `docker build -t terjemahbuku . && docker run -p 3000:3000 -v data:/app/data terjemahbuku`

Untuk publikasi di domain sendiri (Railway/Render/VPS, tanpa badge platform),
baca **PANDUAN-DEPLOY.md**.

## API ringkas

| Endpoint | Fungsi |
|---|---|
| `GET /api/gateway` | status mesin + kesehatan jalur |
| `POST /api/gateway/test` | uji tiap jalur dengan satu teks |
| `POST /api/upload` | unggah buku (multipart `file` + opsi) |
| `POST /api/jobs/:id/start` | mulai terjemahan |
| `GET /api/jobs/:id/events` | progres langsung (SSE) |
| `GET /api/jobs/:id/export?format=epub&bilingual=1` | unduh hasil |

Lisensi penggunaan pribadi — mohon hormati hak cipta buku yang Anda terjemahkan.
