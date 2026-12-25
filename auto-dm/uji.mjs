import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import app, { jalankan, cocokkan, siapkanAturan, normal, simpanToken, simpanProduk } from "./worker.js";

function D1() {
  const s = new DatabaseSync(":memory:");
  const st = (sql, a = []) => ({
    bind: (...x) => st(sql, x),
    async run() { const r = s.prepare(sql).run(...a); return { meta: { changes: Number(r.changes) } }; },
    async all() { return { results: s.prepare(sql).all(...a) }; },
    _x() { return /^\s*SELECT/i.test(sql) ? { results: s.prepare(sql).all(...a) } : { meta: { changes: Number(s.prepare(sql).run(...a).changes) } }; },
  });
  return { prepare: (q) => st(q), async batch(l) { return l.map((x) => x._x()); }, raw: s };
}
const T0 = Date.parse("2026-12-26T00:00:00Z"), MNT = 60e3;
const iso = (t) => new Date(t).toISOString().replace(".000Z", "+0000");
let media, komentar, dm, balas, tolak, calls, akunIg;
function reset() {
  media = [{ id: "m1", permalink: "https://www.instagram.com/reel/LMP/", comments_count: 0 }, { id: "m2", permalink: "https://www.instagram.com/reel/AIM/", comments_count: 0 }, { id: "m3", permalink: "https://www.instagram.com/reel/GNA/", comments_count: 0 }];
  komentar = { m1: [], m2: [], m3: [] }; dm = []; balas = []; tolak = null; calls = 0; akunIg = [{ id: "99", username: "ruangafiliator" }];
}
let no = 0;
const komen = (m, username, text, t) => { const id = "k" + ++no; komentar[m].unshift({ id, username, text, timestamp: iso(t) }); media.find((x) => x.id === m).comments_count++; return id; };
globalThis.fetch = async (u, o = {}) => {
  calls++;
  const J = (j, s = 200) => new Response(JSON.stringify(j), { status: s });
  const p = new URL(u);
  assert.equal(p.host, "graph.facebook.com"); assert.match(o.headers.Authorization, /^Bearer ./); assert(!p.search.includes("token"));
  const jalur = p.pathname.replace("/v27.0/", "");
  if (jalur === "me/assigned_instagram_accounts") return J({ data: akunIg });
  if (jalur === "99/media") return J({ data: media });
  if (jalur.endsWith("/comments")) return J({ data: komentar[jalur.split("/")[0]].slice(0, 50) });
  const b = JSON.parse(o.body);
  if (jalur === "99/messages") {
    const e = tolak?.(b); if (e) return J({ error: e }, e.http || 400);
    assert(!dm.some((d) => d.recipient.comment_id === b.recipient.comment_id), "DM ganda!");
    dm.push(b); return J({ message_id: "x" });
  }
  if (jalur.endsWith("/replies")) { balas.push([jalur.split("/")[0], b.message]); return J({ id: "r" }); }
  throw new Error("tak dikenal " + u);
};
const PRODUK = [
  { kata: "LAMPU, lamp", nama: "Lampu Sepeda, 2 LED", link: "https://s.shopee.co.id/lampu", aktif: "on" },
  { kata: "JAS", nama: "Jas Hujan Aimon", link: "https://s.shopee.co.id/aimon", pesan: "Hai {nama}, ini {produk}: {link}", link_reel: "https://www.instagram.com/reel/AIM/", aktif: "on" },
  { kata: "JAS", nama: "Jas Hujan GNA", link: "https://s.shopee.co.id/gna", link_reel: "https://www.instagram.com/reel/GNA/", aktif: "on" },
  { kata: "HELM", nama: "Helm", link: "", aktif: "on" }, { kata: "TAS", nama: "Tas", link: "https://x.co/t" }];
const H = { Authorization: "Basic " + btoa("sinta:rahasia"), Origin: "https://w" };
const env = async (mode = "aktif") => {
  const e = { DB: D1(), ADMIN_PASSWORD: "rahasia" };
  await app.fetch(new Request("https://w/mode", { method: "POST", headers: H, body: new URLSearchParams({ mode }) }), e);
  e.DB.raw.exec("DELETE FROM produk"); await simpanToken(e, "tok"); for (const p of PRODUK) await simpanProduk(e, p);
  return e;
};
const uji = async (nama, f) => { reset(); await f(); console.log("LULUS ", nama); };

await uji("pencocokan kata kunci", async () => {
  const e = await env(); const aturan = siapkanAturan((await e.DB.prepare("SELECT * FROM produk WHERE aktif=1").all()).results);
  const p = (t, r = "LMP") => cocokkan(t, r, aturan)?.nama;
  assert.equal(p("LAMPU"), "Lampu Sepeda, 2 LED"); assert.equal(p("lampuuu dong kak!!"), "Lampu Sepeda, 2 LED");
  assert.equal(p("lampunya bagus"), undefined); assert.equal(p("keren"), undefined);
  assert.equal(p("jas", "AIM"), "Jas Hujan Aimon"); assert.equal(p("Jas", "GNA"), "Jas Hujan GNA"); assert.equal(p("jas", "LMP"), undefined);
  assert.equal(p("TAS"), undefined); assert.equal(p("helm"), undefined); assert.equal(normal("Jás!!"), "jas");
});
await uji("kirim DM + balasan, sekali saja, komentar lama & sendiri dilewati", async () => {
  const e = await env(); komen("m1", "lama", "lampu", T0 - 5 * MNT);
  await jalankan(e, T0); assert.equal(dm.length, 0);
  const a = komen("m1", "budi", "LAMPU", T0 + 1000); komen("m1", "ruangafiliator", "lampu", T0 + 1500); komen("m1", "siti", "mantap", T0 + 2000);
  const b = komen("m2", "ani", "jas kak", T0 + 3000);
  const l = await jalankan(e, T0 + MNT); assert.equal(l.galat, ""); assert.equal(l.terkirim, 2);
  assert.deepEqual(dm[1], { recipient: { comment_id: b }, message: { text: "Hai @ani, ini Jas Hujan Aimon: https://s.shopee.co.id/aimon" } });
  assert(dm[0].recipient.comment_id === a && dm[0].message.text.includes("https://s.shopee.co.id/lampu")); assert.deepEqual(balas[1], [b, balas[1][1]]);
  komen("m1", "budi", "lampu lagi", T0 + 2 * MNT);
  for (let i = 2; i < 30; i++) await jalankan(e, T0 + i * MNT);
  assert.equal(dm.length, 2); assert.equal(balas.length, 2);
});
await uji("mode uji tidak mengirim, lalu terkirim setelah aktif", async () => {
  const e = await env("uji"); await jalankan(e, T0); komen("m1", "a", "lampu", T0 + 1); await jalankan(e, T0 + MNT);
  assert.equal(dm.length + balas.length, 0); e.DB.raw.exec("UPDATE catatan SET v='aktif' WHERE k='mode'"); await jalankan(e, T0 + 2 * MNT); assert.equal(dm.length, 1);
});
await uji("lonjakan 40 komentar: semua terkirim, <=50 permintaan per putaran", async () => {
  const e = await env(); await jalankan(e, T0); for (let i = 0; i < 40; i++) komen("m1", "u" + i, "lampu", T0 + i);
  for (let i = 1; i < 9; i++) { calls = 0; await jalankan(e, T0 + i * MNT); assert(calls <= 25, "calls " + calls); }
  assert.equal(dm.length, 40);
});
await uji("Meta menolak DM: balasan arahkan ke bio, tidak diulang", async () => {
  const e = await env(); await jalankan(e, T0); tolak = () => ({ code: 100, error_subcode: 2534001, message: "thread" }); komen("m1", "a", "lampu", T0 + 1);
  const l = await jalankan(e, T0 + MNT); await jalankan(e, T0 + 2 * MNT); assert.equal(l.gagal, 1); assert.equal(balas.length, 1); assert.match(balas[0][1], /bio/);
});
await uji("batas kecepatan & galat sementara: dicoba lagi", async () => {
  const e = await env(); await jalankan(e, T0); komen("m1", "a", "lampu", T0 + 1);
  tolak = () => ({ code: 613, message: "rate" }); assert.match((await jalankan(e, T0 + MNT)).galat, /batas/);
  tolak = () => ({ code: 2, message: "x", http: 500 }); await jalankan(e, T0 + 2 * MNT);
  tolak = null; await jalankan(e, T0 + 3 * MNT); assert.equal(dm.length, 1); assert.equal(balas.length, 1);
});
await uji("token mati dilaporkan, komentar tetap terkirim setelah token baru", async () => {
  const e = await env(); await jalankan(e, T0); komen("m1", "a", "lampu", T0 + 1); tolak = () => ({ code: 190, message: "exp" });
  assert.match((await jalankan(e, T0 + MNT)).galat, /Token/); tolak = null;
  await simpanToken(e, "tok2"); await jalankan(e, T0 + 2 * MNT); assert.equal(dm.length, 1);
});
await uji("link diisi belakangan: komentar sebelumnya tetap dibalas", async () => {
  const e = await env(); await jalankan(e, T0); komen("m1", "a", "helm", T0 + 1); await jalankan(e, T0 + MNT); assert.equal(dm.length, 0);
  await simpanProduk(e, { id: 4, kata: "HELM", nama: "Helm", link: "https://s.shopee.co.id/helm", aktif: "on" }); await jalankan(e, T0 + 15 * MNT); assert.equal(dm.length, 1);
});
await uji("validasi produk & token", async () => {
  const e = await env(); const g = (p, r) => assert.rejects(simpanProduk(e, { kata: "X", nama: "X", ...p }), r);
  await g({ kata: "lampu" }, /sudah dipakai/); await g({ link: "javascript:alert(1)" }, /https/); await g({ pesan: "halo" }, /\{link\}/); await g({ link_reel: "https://a.b" }, /Reel/);
  await assert.rejects(simpanToken(e, " "), /kosong/);
  akunIg = []; await assert.rejects(simpanToken(e, "t"), /belum diberi akses/);
  akunIg = [{ id: "1", username: "ibukwhocodes" }, { id: "99", username: "ruangafiliator" }];
  await assert.rejects(simpanToken(e, "t"), /beberapa akun: @ibukwhocodes, @ruangafiliator/); await assert.rejects(simpanToken(e, "t", "lain"), /tidak punya akses/);
  assert.equal(await simpanToken(e, "t", "@RuangAfiliator"), "ruangafiliator");
});
await uji("halaman web: terkunci, tolak situs lain, tidak bocorkan token, aman dari skrip", async () => {
  const e = await env(); await simpanToken(e, "TOKENRAHASIA"); await jalankan(e, T0); komen("m1", "<script>x", "lampu", T0 + 1); await jalankan(e, T0 + MNT);
  assert.equal((await app.fetch(new Request("https://w/"), e)).status, 401);
  assert.equal((await app.fetch(new Request("https://w/", { headers: H }), { ...e, ADMIN_PASSWORD: "" })).status, 503);
  const h = await (await app.fetch(new Request("https://w/", { headers: H }), e)).text();
  assert(!h.includes("<script")); assert(!h.includes("TOKENRAHASIA")); assert(h.includes("@ruangafiliator"));
  for (const o of ["https://jahat", ""]) assert.equal((await app.fetch(new Request("https://w/hapus", { method: "POST", headers: { ...H, Origin: o }, body: new URLSearchParams({ id: 1 }) }), e)).status, 403);
  const r = await (await app.fetch(new Request("https://w/hapus", { method: "POST", headers: H, body: new URLSearchParams({ id: 1 }) }), e)).text(); assert(r.includes("Produk dihapus"));
});

await uji("peringatan lama hilang setelah Instagram disambungkan", async () => {
  const e = { DB: D1(), ADMIN_PASSWORD: "rahasia" }; assert.match((await jalankan(e, T0)).galat, /belum disambungkan/);
  const r = await (await app.fetch(new Request("https://w/token", { method: "POST", headers: H, body: new URLSearchParams({ token: "t" }) }), e)).text();
  assert(r.includes("Tersambung ke @ruangafiliator")); assert(!r.includes("Perlu dicek"));
  assert.equal((await jalankan(e, T0 + MNT)).galat, "");
});

await uji("akun kedua (materi): tanpa contoh produk, teks sendiri, tidak menyentuh akun pertama", async () => {
  const satu = await env(); await jalankan(satu, T0);
  akunIg = [{ id: "99", username: "ruangafiliator" }, { id: "77", username: "ibukwhocodes" }];
  const e = { DB: D1(), ADMIN_PASSWORD: "lain", JUDUL: "Ibuk Who Codes", JENIS: "materi" };
  const buka = async () => (await app.fetch(new Request("https://w/", { headers: { Authorization: "Basic " + btoa("x:lain") } }), e)).text();
  let h = await buka(); assert(h.includes("Auto DM Ibuk Who Codes")); assert(!/Shopee|JAS|LAMPU|Harga/.test(h));
  assert.equal(await simpanToken(e, "t", "ibukwhocodes"), "ibukwhocodes");
  assert.equal(JSON.parse(e.DB.raw.prepare("SELECT v FROM catatan WHERE k='akun'").get().v).id, "77");
  await simpanProduk(e, { kata: "PROMPT", nama: "Panduan Prompt", link: "https://appsaniscaya.site/p", aktif: "on" });
  h = await buka(); assert(h.includes("Panduan Prompt"));
  assert.equal(satu.DB.raw.prepare("SELECT COUNT(*) n FROM produk").get().n, 5);
  assert.equal(JSON.parse(satu.DB.raw.prepare("SELECT v FROM catatan WHERE k='akun'").get().v).nama, "ruangafiliator");
});
