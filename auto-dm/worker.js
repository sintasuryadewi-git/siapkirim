// AUTO DM - satu kode untuk beberapa akun Instagram (Ruang Afiliator, Ibuk Who Codes)
// Tiap akun punya Worker, database, dan kata sandi sendiri. Yang berbeda diatur di wrangler.jsonc: JUDUL dan JENIS.
// Komentar berisi kata kunci di Reels -> link produk dikirim lewat DM.
// Berjalan di Cloudflare Workers: cron tiap 1 menit + database D1.
// Semua pengaturan (produk, token Instagram, nyala/mati) ada di halaman web-nya.
// Satu-satunya rahasia yang dipasang di Cloudflare: ADMIN_PASSWORD.

const HOST = "https://graph.facebook.com"; // Instagram API dengan Login Terpadu (Unified Login)
const HARI = 86400e3;
const MAKS_KIRIM = 6; // per menit; menjaga batas 50 permintaan per putaran di paket gratis
const MAKS_MEDIA = 8; // jumlah Reel yang dibaca komentarnya per putaran
const JENDELA = 7 * HARI - 3600e3; // batas Meta 7 hari, dikurangi 1 jam

const PESAN_AFFILIATE = "Halo {nama}! Ini link {produk} yang kamu minta:\n{link}\n\nHarga bisa berubah, cek dulu di halamannya ya.";
const PESAN_MATERI = "Halo {nama}! Ini {produk} yang kamu minta:\n{link}\n\nSemoga bermanfaat ya.";
const materi = (env) => env.JENIS === "materi"; // selain itu: affiliate
const pesanStandar = (env) => (materi(env) ? PESAN_MATERI : PESAN_AFFILIATE);
const BALASAN_STANDAR = [
  "Link-nya sudah aku kirim ke DM ya. Kalau belum kelihatan, cek folder Permintaan Pesan.",
  "Sudah aku DM link-nya ya. Cek juga di Permintaan Pesan.",
  "Cek DM ya, link-nya sudah masuk. Kadang nyangkut di Permintaan Pesan.",
];
const BALASAN_GAGAL = "DM-nya belum bisa masuk. Link-nya ada di bio ya.";

// ---------- alat bantu ----------
export function normal(teks) {
  return String(teks || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ").replace(/([a-z])\1+/g, "$1").trim();
}

export function kodeReel(url) {
  const m = String(url || "").match(/\/(?:reel|reels|p|tv)\/([\w-]+)/);
  return m ? m[1] : "";
}

export const siapkanAturan = (baris) => baris.map((r) => ({
  ...r, kunci: r.kata.split(",").map(normal).filter(Boolean), reel: kodeReel(r.link_reel),
}));

export function cocokkan(teks, kode, aturan) {
  const t = ` ${normal(teks)} `;
  const kena = aturan.filter((a) => (!a.reel || a.reel === kode) && a.kunci.some((k) => t.includes(` ${k} `)));
  return kena.find((a) => a.reel) || kena[0] || null; // aturan khusus Reel didahulukan
}

const isiTemplat = (t, d) => t.replace(/\{(nama|produk|link)\}/g, (_, k) => d[k]);
const aman = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function sidik(teks) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(teks));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

class GalatIG extends Error {
  constructor(e, status) {
    super(e.message || `HTTP ${status}`);
    this.kode = e.code;
    this.sub = e.error_subcode;
    this.jenis = e.code === 190 ? "token"
      : [4, 17, 32, 613, 80002, 80006].includes(e.code) || status === 429 ? "batas"
      : status >= 500 || e.code === 1 || e.code === 2 ? "sementara" : "tetap";
  }
}

async function ig(env, token, jalur, isi) {
  const r = await fetch(`${HOST}/${env.API_VERSION || "v27.0"}/${jalur}`, {
    method: isi ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, ...(isi && { "Content-Type": "application/json" }) },
    body: isi && JSON.stringify(isi),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new GalatIG(j.error || {}, r.status);
  return j;
}

// ---------- database ----------
async function siapkanDb(db, contoh = true) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS catatan (k TEXT PRIMARY KEY, v TEXT)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS produk (id INTEGER PRIMARY KEY, kata TEXT, nama TEXT, link TEXT,
      link_reel TEXT DEFAULT '', pesan TEXT DEFAULT '', aktif INTEGER DEFAULT 1)`),
    db.prepare("CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, jumlah INTEGER, dicek INTEGER)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS antrean (
      komentar_id TEXT PRIMARY KEY, nama TEXT, kunci TEXT, produk TEXT, pesan TEXT, balasan TEXT, reel TEXT,
      waktu INTEGER, status TEXT, percobaan INTEGER DEFAULT 0, galat TEXT, selesai INTEGER, UNIQUE(nama, kunci))`),
  ]);
  const { results } = await db.prepare("SELECT k, v FROM catatan").all();
  const c = Object.fromEntries(results.map((r) => [r.k, r.v]));
  if (contoh && !c.benih) { // contoh awal, sekali saja
    await db.batch([setel(db, "benih", 1),
      db.prepare("INSERT INTO produk (kata, nama, link, aktif) VALUES ('JAS', 'Jas Hujan Setelan Aimon', '', 0), ('LAMPU', 'Lampu Sepeda 2 LED', '', 0)")]);
  }
  return c;
}
const setel = (db, k, v) => db.prepare("INSERT INTO catatan VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = ?2").bind(k, String(v));

// ---------- pengaturan dari halaman web ----------
export async function simpanToken(env, token, pilih = "") {
  token = String(token || "").trim();
  pilih = String(pilih || "").trim().replace(/^@/, "").toLowerCase();
  if (!token) throw new Error("Token masih kosong.");
  let daftar;
  // token milik portofolio bisnis, jadi akunnya dibaca dari daftar akun Instagram yang diberi akses
  try { daftar = (await ig(env, token, "me/assigned_instagram_accounts?fields=id,username&limit=100")).data || []; }
  catch (e) { throw new Error(`Instagram menolak token ini: ${e.message}`); }
  if (!daftar.length) throw new Error("Token ini belum diberi akses ke akun Instagram mana pun.");
  const nama = daftar.map((x) => `@${x.username}`).join(", ");
  const a = pilih ? daftar.find((x) => String(x.username).toLowerCase() === pilih) : daftar.length === 1 && daftar[0];
  if (!a) throw new Error(pilih ? `Token ini tidak punya akses ke @${pilih}. Yang ada: ${nama}.` : `Token ini punya akses ke beberapa akun: ${nama}. Isi nama akun yang dipakai.`);
  await env.DB.batch([setel(env.DB, "token", token), setel(env.DB, "akun", JSON.stringify({ id: a.id, nama: a.username })),
    env.DB.prepare("DELETE FROM catatan WHERE k = 'laporan'")]); // peringatan dari sebelum tersambung tidak berlaku lagi
  return a.username;
}

export async function simpanProduk(env, f) {
  const p = Object.fromEntries(["id", "kata", "nama", "link", "link_reel", "pesan"].map((k) => [k, String(f[k] || "").trim()]));
  const kunci = p.kata.split(",").map(normal).filter(Boolean);
  if (!kunci.length) throw new Error("Kata kunci masih kosong.");
  if (!p.nama) throw new Error("Nama produk masih kosong.");
  if (p.link && !/^https:\/\/\S+$/.test(p.link)) throw new Error("Link produk harus diawali https://");
  if (p.link_reel && !kodeReel(p.link_reel)) throw new Error("Link Reel tidak dikenali. Salin dari tombol Bagikan di Instagram.");
  if (p.pesan && !p.pesan.includes("{link}")) throw new Error("Pesan DM harus memuat {link}.");
  if (p.pesan.length > 700) throw new Error("Pesan DM terlalu panjang, maksimal 700 huruf.");
  const { results } = await env.DB.prepare("SELECT * FROM produk WHERE id != ?").bind(Number(p.id) || 0).all();
  const bentrok = siapkanAturan(results).find((a) => a.reel === kodeReel(p.link_reel) && a.kunci.some((k) => kunci.includes(k)));
  if (bentrok) throw new Error(`Kata kunci itu sudah dipakai ${bentrok.nama}. Isi Link Reel supaya tidak tertukar.`);
  const aktif = f.aktif && p.link ? 1 : 0;
  const nilai = [p.kata, p.nama, p.link, p.link_reel, p.pesan, aktif];
  await (p.id
    ? env.DB.prepare("UPDATE produk SET kata=?, nama=?, link=?, link_reel=?, pesan=?, aktif=? WHERE id=?").bind(...nilai, Number(p.id))
    : env.DB.prepare("INSERT INTO produk (kata, nama, link, link_reel, pesan, aktif) VALUES (?,?,?,?,?,?)").bind(...nilai)).run();
  return f.aktif && !p.link ? "Tersimpan, tapi belum aktif karena link-nya kosong." : "Produk tersimpan.";
}

// ---------- satu putaran kerja ----------
export async function jalankan(env, kini = Date.now()) {
  const db = env.DB;
  const c = await siapkanDb(db, !materi(env));
  const lap = { waktu: kini, mode: c.mode === "aktif" ? "aktif" : "uji", terkirim: 0, gagal: 0, galat: "" };
  try {
    if (!c.token) throw new Error("Instagram belum disambungkan");
    if (!c.mulai) { c.mulai = kini; await setel(db, "mulai", kini).run(); } // komentar lama tidak disentuh
    const token = c.token;
    const akun = JSON.parse(c.akun);
    const aturan = siapkanAturan((await db.prepare("SELECT * FROM produk WHERE aktif=1 AND link != ''").all()).results);

    // 1. cari komentar baru, hanya di Reel yang jumlah komentarnya berubah (atau 10 menit sekali)
    if (aturan.length) {
      const { data: media = [] } = await ig(env, token, `${akun.id}/media?fields=id,permalink,comments_count&limit=25`);
      const { results } = await db.prepare("SELECT * FROM media").all();
      const lama = Object.fromEntries(results.map((m) => [m.id, m]));
      const perlu = media.filter((m) => m.comments_count > 0 &&
        (!lama[m.id] || lama[m.id].jumlah !== m.comments_count || kini - lama[m.id].dicek > 600e3))
        .sort((a, b) => (lama[a.id]?.dicek || 0) - (lama[b.id]?.dicek || 0)).slice(0, MAKS_MEDIA);
      const tulis = [];
      for (const m of perlu) {
        const { data = [] } = await ig(env, token, `${m.id}/comments?fields=id,text,timestamp,username,from&limit=50`);
        for (const k of data) {
          const nama = k.username || k.from?.username || "";
          const waktu = Date.parse(String(k.timestamp).replace(/\+0000$/, "Z"));
          if (nama === akun.nama || !(waktu >= Number(c.mulai)) || kini - waktu > JENDELA) continue;
          const a = cocokkan(k.text, kodeReel(m.permalink), aturan);
          if (!a) continue;
          const pesan = isiTemplat(a.pesan || pesanStandar(env), { nama: nama ? `@${nama}` : "Kak", produk: a.nama, link: a.link });
          tulis.push(db.prepare(`INSERT OR IGNORE INTO antrean (komentar_id, nama, kunci, produk, pesan, balasan, reel, waktu, status)
            VALUES (?,?,?,?,?,?,?,?,'antre')`).bind(k.id, nama || k.id, `${a.kunci[0]}|${a.reel}`, a.nama, pesan,
            BALASAN_STANDAR[tulis.length % BALASAN_STANDAR.length], m.permalink || "", waktu));
        }
        tulis.push(db.prepare("INSERT INTO media VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET jumlah=?2, dicek=?3")
          .bind(m.id, m.comments_count, kini));
      }
      if (tulis.length) {
        await db.batch(tulis);
      }
    }

    // 2. kirim DM dari antrean, yang paling lama menunggu didahulukan
    if (lap.mode === "aktif") {
      await db.prepare("UPDATE antrean SET status='lewat' WHERE status='antre' AND waktu < ?").bind(kini - JENDELA).run();
      const { results: tunggu } = await db.prepare("SELECT * FROM antrean WHERE status='antre' ORDER BY waktu LIMIT ?").bind(MAKS_KIRIM).all();
      for (const k of tunggu) {
        // dikunci dulu, supaya putaran lain tidak mengirim komentar yang sama
        const kunci = await db.prepare("UPDATE antrean SET status='kirim', percobaan=percobaan+1 WHERE komentar_id=? AND status='antre'").bind(k.komentar_id).run();
        if (!kunci.meta.changes) continue;
        let status = "terkirim", galat = "", henti = null;
        try {
          await ig(env, token, `${akun.id}/messages`, { recipient: { comment_id: k.komentar_id }, message: { text: k.pesan } });
        } catch (e) {
          galat = `${e.kode || "-"}/${e.sub || "-"} ${e.message}`;
          if (e.jenis === "token" || e.jenis === "batas") { status = "antre"; henti = e; }
          else status = e.jenis === "tetap" || k.percobaan >= 2 ? "gagal" : "antre";
        }
        if (status !== "antre") {
          try { await ig(env, token, `${k.komentar_id}/replies`, { message: status === "terkirim" ? k.balasan : BALASAN_GAGAL }); }
          catch (e) { galat += ` | balasan komentar: ${e.message}`; }
        }
        await db.prepare("UPDATE antrean SET status=?, galat=?, selesai=? WHERE komentar_id=?").bind(status, galat, kini, k.komentar_id).run();
        if (status === "terkirim") lap.terkirim++;
        if (status === "gagal") lap.gagal++;
        if (henti) throw henti;
      }
    }
  } catch (e) {
    lap.galat = e.jenis === "token" ? "Token Instagram tidak berlaku. Buat token baru lalu sambungkan ulang di Pengaturan."
      : e.jenis === "batas" ? "Kena batas kecepatan Instagram. Dilanjutkan otomatis di menit berikutnya." : e.message;
  }
  await setel(db, "laporan", JSON.stringify(lap)).run();
  return lap;
}

// ---------- halaman web ----------
const CSS = `*{box-sizing:border-box}body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:20px 16px 60px;color:#14213d;background:#fff}
h1{font-size:22px;margin:0}h2{font-size:18px;margin:32px 0 10px}.redup{color:#5a6579;font-size:14px}
.kotak{border:1px solid #d5dbe5;border-radius:12px;padding:14px;margin:10px 0}.info{background:#fff4d6;border:0}.buruk{background:#ffe3e0;border:0}.baik{background:#dcf5e5;border:0}
.angka{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.angka div{border:1px solid #d5dbe5;border-radius:12px;padding:10px}.angka b{display:block;font-size:26px;line-height:1.2}
label{display:block;margin:12px 0 4px;font-weight:600;font-size:14px}input:not([type=checkbox]),textarea{width:100%;font:inherit;padding:11px;border:1px solid #8b96a8;border-radius:10px;background:#fff;color:inherit}
.cek{display:flex;gap:10px;align-items:center;min-height:44px}.cek input{width:22px;height:22px}button{font:inherit;font-weight:600;min-height:44px;padding:10px 18px;border:0;border-radius:10px;background:#14213d;color:#fff;cursor:pointer}
button.lain{background:#e8ecf3;color:#14213d}button.hapus{background:#fff;color:#a12b1f;border:1px solid #a12b1f}.baris{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
summary{cursor:pointer;min-height:44px;display:flex;justify-content:space-between;gap:10px;align-items:center}summary b{overflow-wrap:anywhere}.tanda{font-size:13px;padding:3px 10px;border-radius:20px;background:#e8ecf3;white-space:nowrap}.tanda.on{background:#dcf5e5;color:#0f5c30}
.gulir{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;padding:8px 8px 8px 0;border-bottom:1px solid #e6eaf0;vertical-align:top}small{display:block;color:#a12b1f}`;

const formProduk = (env, p = {}) => `<form method="post" action="/produk"><input type="hidden" name="id" value="${p.id || ""}">
<label>Kata kunci di komentar<input name="kata" value="${aman(p.kata)}" placeholder="${materi(env) ? "PROMPT" : "LAMPU"}" required></label><span class="redup">Beberapa ejaan dipisah koma. Huruf besar atau kecil sama saja.</span>
<label>${materi(env) ? "Nama materi atau produk" : "Nama produk"}<input name="nama" value="${aman(p.nama)}" required></label>
<label>${materi(env) ? "Link yang dikirim" : "Link affiliate Shopee"}<input name="link" type="url" value="${aman(p.link)}" placeholder="${materi(env) ? "https://" : "https://s.shopee.co.id/..."}"></label>
<label>Link Reel (boleh kosong)<input name="link_reel" type="url" value="${aman(p.link_reel)}"></label><span class="redup">Isi hanya kalau kata kunci yang sama dipakai di dua Reel.</span>
<label>Pesan DM (kosong = otomatis)<textarea name="pesan" rows="4" placeholder="${aman(pesanStandar(env))}">${aman(p.pesan)}</textarea></label>
<div class="cek"><input type="checkbox" name="aktif" id="a${p.id || 0}" ${p.id && !p.aktif && p.link ? "" : "checked"}><label for="a${p.id || 0}" style="margin:0">Aktif</label></div>
<div class="baris"><button>Simpan</button></div>${p.id ? `<details><summary class="redup">Hapus produk ini</summary><button class="hapus" formaction="/hapus" formnovalidate>Ya, hapus ${aman(p.nama)}</button></details>` : ""}</form>`;

async function halaman(env, kabar) {
  const c = await siapkanDb(env.DB, !materi(env));
  const lap = c.laporan ? JSON.parse(c.laporan) : null;
  const [jml, log, produk] = (await env.DB.batch([
    env.DB.prepare("SELECT status, COUNT(*) n FROM antrean GROUP BY status"),
    env.DB.prepare("SELECT * FROM antrean ORDER BY waktu DESC LIMIT 30"),
    env.DB.prepare("SELECT * FROM produk ORDER BY id DESC"),
  ])).map((x) => x.results);
  const n = Object.fromEntries(jml.map((r) => [r.status, r.n]));
  const akun = c.akun ? JSON.parse(c.akun) : null;
  const aktif = c.mode === "aktif";
  const jam = (t) => new Date(Number(t)).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "short", timeStyle: "short" });
  const label = { antre: "Menunggu", kirim: "Sedang dikirim", terkirim: "Terkirim", gagal: "Gagal", lewat: "Lewat 7 hari" };
  const formToken = `<details class="kotak"${akun ? "" : " open"}><summary><b>${akun ? "Ganti token Instagram" : "Langkah pertama: sambungkan Instagram"}</b></summary>
<form method="post" action="/token"><label>Token Instagram<input name="token" type="password" autocomplete="off" required></label><label>Nama akun Instagram (boleh kosong)<input name="nama" autocomplete="off" autocapitalize="none"></label><span class="redup">Isi hanya kalau token dipakai untuk beberapa akun.</span><br><span class="redup">Token disimpan di database milikmu dan tidak pernah ditampilkan lagi.</span><div class="baris"><button>Sambungkan</button></div></form></details>`;
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Auto DM ${aman(env.JUDUL || "Ruang Afiliator")}</title><style>${CSS}</style></head><body>
<h1>Auto DM ${aman(env.JUDUL || "Ruang Afiliator")}</h1><div class="redup">${akun ? `Tersambung ke @${aman(akun.nama)}` : "Instagram belum tersambung"}${lap ? `. Terakhir mengecek ${jam(lap.waktu)}` : ""}</div>
${kabar ? `<div class="kotak ${kabar.buruk ? "buruk" : "baik"}" role="status">${aman(kabar.teks)}</div>` : ""}
${akun && lap?.galat ? `<div class="kotak buruk"><b>Perlu dicek:</b> ${aman(lap.galat)}</div>` : ""}
${akun ? `<div class="kotak ${aktif ? "baik" : "info"}"><b>${aktif ? "Pengiriman DM menyala" : "Mode uji"}</b><br>${aktif ? "Komentar yang cocok dibalas otomatis dalam 1–2 menit." : "Komentar yang cocok hanya dicatat. Belum ada DM yang dikirim."}
<form method="post" action="/mode" class="baris"><button name="mode" value="${aktif ? "uji" : "aktif"}" class="${aktif ? "lain" : ""}">${aktif ? "Matikan" : "Nyalakan pengiriman"}</button><button formaction="/jalankan" class="lain">Cek komentar sekarang</button></form></div>` : formToken}
<div class="angka"><div><b>${n.terkirim || 0}</b>Terkirim</div><div><b>${(n.antre || 0) + (n.kirim || 0)}</b>Menunggu</div><div><b>${n.gagal || 0}</b>Gagal</div></div>
<h2>Produk</h2>
${produk.map((p) => `<details class="kotak"><summary><b>${aman(p.kata)}<br><span class="redup">${aman(p.nama)}</span></b><span class="tanda ${p.aktif ? "on" : ""}">${p.aktif ? "Aktif" : p.link ? "Mati" : "Link kosong"}</span></summary>${formProduk(env, p)}</details>`).join("")}
<details class="kotak"${produk.length ? "" : " open"}><summary><b>Tambah produk</b></summary>${formProduk(env)}</details>
<h2>Permintaan terakhir</h2>${log.length ? `<div class="gulir"><table><tr><th>Waktu</th><th>Akun</th><th>Produk</th><th>Status</th></tr>${log.map((r) => `<tr><td>${jam(r.waktu)}</td><td>@${aman(r.nama)}</td><td>${aman(r.produk)}</td><td>${label[r.status]}${r.galat ? `<small>${aman(r.galat)}</small>` : ""}</td></tr>`).join("")}</table></div>` : `<p class="redup">Belum ada komentar yang cocok dengan kata kunci.</p>`}
${akun ? `<h2>Pengaturan</h2>${formToken}` : ""}
</body></html>`;
}

export default {
  async scheduled(_ev, env, ctx) { ctx.waitUntil(jalankan(env)); },
  async fetch(req, env) {
    const kepala = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" };
    if (!env.ADMIN_PASSWORD) return new Response("Pasang ADMIN_PASSWORD dulu di Cloudflare: Settings, lalu Variables and Secrets.", { status: 503 });
    let sandi = "";
    try { sandi = new TextDecoder().decode(Uint8Array.from(atob((req.headers.get("Authorization") || "").replace(/^Basic /, "")), (x) => x.charCodeAt(0))).split(":").slice(1).join(":"); } catch {}
    if ((await sidik(sandi)) !== (await sidik(env.ADMIN_PASSWORD))) {
      return new Response("Perlu kata sandi", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Auto DM", charset="UTF-8"' } });
    }
    const url = new URL(req.url);
    if (req.method !== "POST") {
      if (url.pathname !== "/") return new Response("Tidak ada", { status: 404 });
      return new Response(await halaman(env), { headers: kepala });
    }
    if (req.headers.get("Origin") !== url.origin) return new Response("Ditolak", { status: 403 });
    let kabar;
    try {
      const f = Object.fromEntries(await req.formData());
      await siapkanDb(env.DB, !materi(env));
      const aksi = {
        "/token": async () => `Tersambung ke @${await simpanToken(env, f.token, f.nama)}.`,
        "/produk": () => simpanProduk(env, f),
        "/hapus": async () => { await env.DB.prepare("DELETE FROM produk WHERE id=?").bind(Number(f.id)).run(); return "Produk dihapus."; },
        "/mode": async () => { await setel(env.DB, "mode", f.mode === "aktif" ? "aktif" : "uji").run(); return f.mode === "aktif" ? "Pengiriman DM dinyalakan." : "Pengiriman DM dimatikan."; },
        "/jalankan": async () => { const l = await jalankan(env); if (l.galat) throw new Error(l.galat); return "Komentar sudah dicek."; },
      }[url.pathname];
      if (!aksi) return new Response("Tidak ada", { status: 404 });
      kabar = { teks: await aksi() };
    } catch (e) { kabar = { teks: e.message, buruk: true }; }
    return new Response(await halaman(env, kabar), { headers: kepala });
  },
};
