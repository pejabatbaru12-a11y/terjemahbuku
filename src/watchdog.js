// watchdog.js — penjaga "gateway selalu aktif":
// 1. Loop kesehatan endpoint dijalankan terus-menerus (pemulihan terdeteksi otomatis).
// 2. Bila pekerjaan sempat dijeda karena gateway mati dan mesin kini tersedia,
//    pekerjaan dilanjutkan otomatis tanpa menunggu pengguna klik "Lanjutkan".
import { gatewayStatus } from './gateway.js';
import { startEndpointHealthLoop } from './endpoints.js';
import { listJobs, startJob } from './jobs.js';

let started = false;

export function startWatchdog() {
  if (started) return;
  started = true;

  // jaga status endpoint tetap segar (sehat → cek tiap 5 mnt, mati → tiap 40 dtk)
  startEndpointHealthLoop();

  const t = setInterval(async () => {
    try {
      const status = await gatewayStatus(false);
      const anyEngine = !!(status.engines.ai.available || status.engines.google.available);
      if (!anyEngine) return;
      for (const j of listJobs()) {
        if (j.status === 'paused' && j.pauseReason === 'no-engine') {
          console.log(`[watchdog] mesin gateway pulih — melanjutkan otomatis pekerjaan ${j.id}`);
          await startJob(j.id);
        }
      }
    } catch { /* abaikan galat sementara */ }
  }, 45_000);
  t.unref?.();
}
