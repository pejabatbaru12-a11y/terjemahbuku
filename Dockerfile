# TerjemahBuku — image Docker siap jalan
FROM node:24-slim

WORKDIR /app

# Pasang dependensi dulu (lapis terpisah agar cache menghemat waktu build ulang)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Salin kode aplikasi
COPY server.js ./
COPY src ./src
COPY public ./public

# Folder data pekerjaan terjemahan — pasang volume ke sini agar data bertahan
ENV NODE_ENV=production
RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 3000
CMD ["node", "server.js"]
