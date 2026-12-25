# Auto DM Ruang Afiliator

Komentar berisi kata kunci di Reels dibalas dengan link produk lewat DM.

Pasang di Cloudflare: Workers & Pages > Create application > Import a repository > pilih `siapkirim`.
Isi Project name `auto-dm` dan Root directory `auto-dm`, lalu Deploy. Database dan jadwal dibuat otomatis.
Setelah itu tambahkan secret `ADMIN_PASSWORD` di Settings > Variables and Secrets.

Uji: `npm test`

## Akun lain

Folder `auto-dm-ibuk` memasang kode yang sama untuk @ibukwhocodes, dengan database dan kata sandi sendiri.
Untuk akun baru, salin folder itu lalu ganti `name`, `JUDUL`, dan `JENIS` (`materi`, atau kosong untuk affiliate).
