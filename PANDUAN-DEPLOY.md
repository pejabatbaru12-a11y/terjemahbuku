# Panduan Publikasi Sendiri — Domain Sendiri, Tanpa Badge "Z.ai"

Panduan ini menjelaskan cara meng-hosting **TerjemahBuku** di layanan milik Anda sendiri
sehingga:

- **Tidak ada logo/badge melayang "Made with Z.ai"** — badge itu hanya muncul di situs
  yang di-hosting lewat platform ZCode Sites. Di hosting sendiri, badge itu tidak ada sama sekali.
- **Alamat situs 100% milik Anda** — misalnya `https://terjemahbuku.domain-anda.com`,
  bukan `*.zai-ai.site`.
- **Tetap gratis, tanpa kunci API apa pun** — gateway terjemahan multi-jalur bawaan
  berjalan di server mana pun yang punya akses internet. Kunci AI (Grok, OpenAI, Gemini,
  DeepSeek, Groq, Z.ai) tetap opsional lewat menu Pengaturan di halaman situs.

Aplikasi ini adalah server Node.js murni (semua dependensi 100% JavaScript, tanpa kompilasi),
jadi bisa dijalankan hampir di mana saja: Railway, Render, Fly.io, VPS, komputer rumah,
Raspberry Pi, atau NAS.

---

## Isi Paket

```
terjemahbuku/
├── server.js          # server utama (Express)
├── src/               # logika ekstraksi, gateway terjemahan, pekerjaan, ekspor
├── public/            # antarmuka situs (HTML/CSS/JS)
├── package.json       # dependensi & perintah start
├── package-lock.json  # kunci versi dependensi (dipakai npm ci)
├── Dockerfile         # untuk hosting berbasis Docker
├── render.yaml        # konfigurasi otomatis Render.com (Blueprint, paket Free)
├── README.md          # ringkasan aplikasi
└── PANDUAN-DEPLOY.md  # dokumen ini
```

### Variabel lingkungan

| Variabel    | Wajib? | Keterangan                                                        |
|-------------|--------|-------------------------------------------------------------------|
| `PORT`      | Tidak  | Port yang didengarkan server (bawaan `3000`). Banyak platform mengisinya otomatis. |
| `DATA_DIR`  | Tidak  | Folder penyimpanan pekerjaan terjemahan (bawaan `./data`). Di platform berbasis container, isi dengan folder volume yang permanen. |
| `ZAI_BASE_URL` + `ZAI_API_KEY` (+ `ZAI_MODEL`) | Tidak | Kunci AI lewat environment — alternatif dari mengisi kunci lewat menu Pengaturan di situs. Contoh: `https://api.x.ai/v1` + kunci xAI Anda + `grok-4-fast`. |

Server selalu mendengarkan di `0.0.0.0` sehingga siap dipasang di balik proksi/reverse-proxy apa pun.

---

## Cara Termudah & 100% Gratis — Render.com (±10 menit, tanpa kartu kredit)

Paket ini sudah berisi **`render.yaml`**, sehingga Render mengenali semua pengaturan
aplikasi (Environment Node, perintah build & start, paket **Free**) secara otomatis
lewat menu **Blueprint** — tidak ada yang perlu diisi manual.

Yang Anda butuhkan: **akun GitHub** + **akun Render** (Render mendukung tombol
*Sign up with Google*, jadi untuk Render tidak perlu membuat kata sandi baru).

1. **Ekstrak** zip ini di komputer Anda.
2. **Buat akun GitHub**: buka [github.com/signup](https://github.com/signup),
   daftar memakai email Anda (buat kata sandi baru khusus untuk GitHub).
3. Klik ikon **+** di pojok kanan atas → **New repository** → nama: `terjemahbuku`
   → pilih **Public** → **Create repository**.
4. Di halaman repo yang baru muncul, klik tautan **"uploading an existing file"**.
   Seret **seluruh isi folder** terjemahbuku (jangan foldernya saja) ke area unggah:
   `server.js`, folder `src/`, `public/`, `scripts/`, `package.json`,
   `package-lock.json`, `render.yaml`, `Dockerfile`, `README.md`, `PANDUAN-DEPLOY.md`,
   lalu klik **Commit changes**. (Total di bawah 40 berkas kecil — pengunggah web
   GitHub sanggup memuat semuanya sekali jalan.)
5. **Buka [render.com](https://render.com)** → klik **Get Started for Free** →
   **Sign up with Google** (dengan akun Google Anda — tanpa kartu kredit).
6. Di dashboard Render: **New +** → **Blueprint** → pilih repositori `terjemahbuku`
   → **Apply**. Semua pengaturan terisi otomatis dari `render.yaml`.
   (Jika menu Blueprint tidak terlihat: **New + → Web Service** → pilih repo →
   Environment **Node** → Build Command `npm ci --omit=dev` → Start Command
   `npm start` → Instance Type **Free** → **Create Web Service**.)
7. Tunggu 2–5 menit hingga status berubah **Live**. Situs Anda online di
   **https://terjemahbuku.onrender.com** — nama bisa diganti di tab **Settings**.

### Batasan paket Free Render (penting dibaca)

| Batasan | Artinya untuk TerjemahBuku |
|---------|-----------------------------|
| Tidur setelah 15 menit tanpa pengunjung | Kunjungan pertama berikutnya menunggu ±1 menit sampai situs "bangun" |
| Penyimpanan tidak permanen (ephemeral) | **Riwayat terjemahan hilang saat instance restart** — unduh hasil (EPUB/PDF/DOCX) segera setelah terjemahan selesai |
| RAM 512 MB | Lancar untuk buku sedang (ratusan halaman); buku 1000+ halaman sebaiknya pakai paket berbayar atau VPS (Opsi C) |
| Bandwidth 5 GB/bulan, 750 jam instance/bulan | Lebih dari cukup untuk situs pribadi/kelompok kecil |

> Link `*.zai-ai.site` yang sekarang tetap online sebagai cadangan — bisa dipakai
> bersamaan: Render untuk alamat mandiri Anda, link lama untuk riwayat terjemahan
> yang tersimpan permanen.

### Domain sendiri di Render (opsional — 2 domain gratis per workspace)

**Settings → Custom Domains** → tambahkan mis. `terjemahbuku.domain-anda.com` →
ikuti petunjuk record DNS (CNAME) di registrar Anda → HTTPS aktif otomatis.

---

## Opsi A — Railway (mudah & mendukung domain custom — tapi tidak lagi gratis penuh)

1. **Ekstrak** zip ini di komputer Anda.
2. **Buat repositori GitHub** baru (publik atau privat), lalu unggah seluruh isi folder
   (bukan foldernya) ke repositori tersebut. Bisa lewat `git`:
   ```bash
   cd terjemahbuku
   git init
   git add .
   git commit -m "TerjemahBuku"
   git remote add origin https://github.com/USER-ANDA/terjemahbuku.git
   git push -u origin main
   ```
3. **Daftar/buka [railway.app](https://railway.app)** → **New Project** → **Deploy from GitHub repo**
   → pilih repositori Anda.
4. Railway otomatis mengenali Node.js dan menjalankan `npm start`. Tunggu 1–2 menit.
5. Klik **Settings → Networking → Generate Domain** untuk alamat sementara.
6. **Pasang domain sendiri**: Settings → Networking → **Custom Domain** → masukkan
   misalnya `terjemahbuku.domain-anda.com`. Railway akan menampilkan **record DNS CNAME**
   yang harus Anda tambahkan di panel DNS registrar domain Anda (misalnya di Cloudflare,
   Namecheap, GoDaddy). Setelah DNS aktif, situs Anda online di domain sendiri dengan
   HTTPS otomatis.

> Catatan: Railway kini tidak lagi punya paket gratis penuh — hanya kredit percobaan
> $5 sekali pakai (±30 hari) plus kredit kecil bulanan yang tidak cukup untuk situs
> aktif 24/7. Untuk hosting yang benar-benar gratis, pakai **Render** (lihat bagian
> "Cara Termudah & 100% Gratis" di atas). Paket Hobby Railway ($5/bulan) cocok
> bila ingin uptime penuh tanpa batasan penyimpanan.

---

## Opsi B — Render (paket gratis tersedia, mendukung domain custom)

Cara tercepat ada di bagian "Cara Termudah & 100% Gratis" di atas (memakai
`render.yaml` + menu **Blueprint**). Versi manualnya:

1. Unggah kode ke GitHub seperti pada Opsi A langkah 1–2.
2. Buka [render.com](https://render.com) → **New +** → **Web Service** → hubungkan repositori Anda.
3. Isi:
   - **Environment**: `Node`
   - **Build Command**: `npm ci --omit=dev`
   - **Start Command**: `npm start`
   - Instance Type: **Free** (situs "tidur" setelah 15 menit tanpa pengunjung —
     bangun otomatis saat dikunjungi) atau berbayar untuk selalu aktif.
4. Penyimpanan: di instance **Free** berkas bersifat sementara (riwayat terjemahan
   hilang saat restart — unduh hasilnya segera setelah selesai). Untuk penyimpanan
   permanen: naikkan instance ke paket berbayar, tambahkan `DATA_DIR` = `/var/data`
   di tab **Environment**, lalu pasang **Persistent Disk** di **Settings → Disks**.
5. Setelah deploy selesai, buka **Settings → Custom Domains** → tambahkan
   `terjemahbuku.domain-anda.com` → ikuti petunjuk record DNS yang diberikan Render
   (biasanya CNAME atau A). HTTPS (sertifikat) diurus otomatis oleh Render.

---

## Opsi C — VPS / komputer sendiri + domain (paling leluasa, tanpa badge, tanpa batas platform)

Contoh dengan VPS murah (DigitalOcean, Vultr, Hetzner, atau VPS lokal Indonesia
seperti Niagahoster/Domainesia) dengan Ubuntu 24.04:

1. **Pasang Node.js 22** di server:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt-get install -y nodejs git
   ```
2. **Salin kode** ke server (lewat git atau `scp terjemahbuku.zip`):
   ```bash
   unzip terjemahbuku.zip -d terjemahbuku && cd terjemahbuku
   npm ci --omit=dev
   ```
3. **Uji dulu**: `PORT=3000 npm start` → buka `http://IP-SERVER:3000`.
4. **Jalankan permanen** dengan systemd (auto-start saat server reboot):
   ```bash
   sudo tee /etc/systemd/system/terjemahbuku.service >/dev/null <<'UNIT'
   [Unit]
   Description=TerjemahBuku
   After=network.target

   [Service]
   WorkingDirectory=/home/USER/terjemahbuku
   Environment=PORT=3000
   ExecStart=/usr/bin/node server.js
   Restart=always
   User=USER

   [Install]
   WantedBy=multi-user.target
   UNIT
   sudo systemctl enable --now terjemahbuku
   ```
   (ganti `USER` dan jalur `WorkingDirectory` sesuai server Anda)
5. **Arahkan domain ke server**: di panel DNS registrar Anda, tambahkan
   **A record** `terjemahbuku.domain-anda.com` → `IP-SERVER`.
6. **HTTPS otomatis dengan Caddy** (satu baris konfigurasi):
   ```bash
   sudo apt install -y caddy
   ```
   Sunting `/etc/caddy/Caddyfile` menjadi:
   ```
   terjemahbuku.domain-anda.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```
   lalu `sudo systemctl reload caddy`. Caddy mengurus sertifikat HTTPS secara otomatis.
   Situs Anda kini online di `https://terjemahbuku.domain-anda.com` — tanpa badge apa pun.

### Variasi: Docker

Jika server Anda punya Docker:
```bash
docker build -t terjemahbuku .
docker run -d --name terjemahbuku --restart always \
  -p 3000:3000 -v /var/terjemahbuku-data:/app/data terjemahbuku
```
Lalu pasang Caddy/Nginx di depannya seperti langkah 5–6.

---

## Setelah Online: Pengaturan Gateway

- **Tanpa kunci (bawaan)**: gateway multi-jalur gratis langsung bekerja — 6 jalur
  berbeda dengan pengalihan otomatis bila satu jalur kena batas. Cek kesehatannya di
  situs: ikon gateway, atau `https://situs-anda/api/gateway`.
- **Kualitas maksimal (opsional)**: menu **Pengaturan gateway → Pengaturan lanjutan**
  di situs → pilih penyedia (Grok/xAI, Z.ai GLM, OpenAI, Gemini, DeepSeek, Groq) →
  tempel kunci API Anda → **Simpan & Uji**. Atau isi `ZAI_BASE_URL` + `ZAI_API_KEY`
  sebagai environment variable. Kunci hanya dipakai untuk menerjemahkan dan disimpan
  di server Anda sendiri.
- **Diagnostik**: `POST https://situs-anda/api/gateway/test` dengan body
  `{"text":"tes terjemahan"}` menguji setiap jalur satu per satu.

## Pembaruan Versi

Ganti kode di server (git pull / unzip baru), lalu:
```bash
npm ci --omit=dev && sudo systemctl restart terjemahbuku   # systemd
docker build -t terjemahbuku . && docker rm -f terjemahbuku && docker run -d --name terjemahbuku --restart always -p 3000:3000 -v /var/terjemahbuku-data:/app/data terjemahbuku   # Docker
```
Data pekerjaan (folder `DATA_DIR` / volume) tidak tersentuh oleh pembaruan kode.

## Catatan Penting

- **Domain gratis**: bila belum punya domain, bisa pakai subdomain gratis dari
  [DuckDNS](https://www.duckdns.org) (`nama-anda.duckdns.org`) atau beli domain `.id`/
  `.com` mulai ± Rp 20 ribu/tahun — tetap sepenuhnya milik Anda, tanpa embel-embel platform.
- **Kapasitas**: 1 GB RAM cukup untuk buku hingga ~1000 halaman. Untuk berkas sangat
  besar, naikkan memori platform atau gunakan VPS 2 GB.
- **Situs ZCode Sites lama** (`terjemahbuku-jdke.zai-ai.site`) tetap online selama Anda
  tidak menghapusnya — bisa dipakai sebagai cadangan/backup. Jika ingin dihapus,
  beri tahu saya di sesi chat.
