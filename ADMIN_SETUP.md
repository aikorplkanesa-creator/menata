# Menyiapkan blokir IP admin

Fitur blokir sekarang berjalan di server Vercel. Daftar blokir disimpan di Redis supaya berlaku untuk semua pengunjung dan perangkat.

## Konfigurasi Vercel

1. Hubungkan database Redis melalui Vercel Marketplace. Pilih Singapore sebagai Primary Region agar dekat dengan pengunjung di Indonesia. Jangan aktifkan Eviction atau Prod Pack untuk setup ini; paket Free cukup untuk memulai.
2. Saat menghubungkan integrasi, pilih proyek PKL dan environment yang dipakai. Biarkan **Sensitive** aktif. Kode menerima salah satu pasangan variabel Redis berikut (gunakan pasangan yang dibuat integrasi):
   - `KV_REST_API_URL` dan `KV_REST_API_TOKEN`, atau
   - `UPSTASH_REDIS_REST_URL` dan `UPSTASH_REDIS_REST_TOKEN`.
   Jangan gunakan token Read Only untuk `KV_REST_API_TOKEN`, karena panel admin perlu menulis data blokir.
3. Di **Project Settings → Environment Variables**, tambahkan:
   - `ADMIN_PIN` — PIN awal admin.
   - `ADMIN_SESSION_SECRET` — rahasia acak minimal 32 karakter.
   - `BUGBOUNTY_PASSWORD` — password khusus minimal 12 karakter untuk membuka `/Bugbounty` (gunakan password berbeda dari PIN admin).
4. Pilih environment Production (dan Preview/Development jika dipakai), lalu deploy ulang.

Kamu bisa membuat nilai acak untuk `ADMIN_SESSION_SECRET` di terminal yang punya Node.js:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

PIN dapat diganti dari panel admin. PIN baru disimpan sebagai hash di Redis.

## Menjalankan lokal

Gunakan `vercel dev` agar fungsi API dan middleware ikut berjalan. Masukkan variabel Redis, `ADMIN_PIN`, `ADMIN_SESSION_SECRET`, dan `BUGBOUNTY_PASSWORD` ke `.env.local` atau tarik environment Development dari Vercel. Jangan commit `.env.local`.

Blokir sementara menerima durasi dalam menit, jam, atau hari, minimal 1 menit sampai maksimal 10 tahun. Blokir permanen aktif sampai admin mencabutnya. Middleware memeriksa IP pada setiap request sebelum halaman atau aset dikirim.
