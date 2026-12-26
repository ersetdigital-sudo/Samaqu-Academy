/** Jalankan: npx tsx scripts/test-invoice-rapi.mts */
import assert from 'node:assert/strict';
(globalThis as any).Deno = { env: { get: () => undefined } };
const { pasangInvoice, rapikanInvoice } = await import('../supabase/functions/wa-agent/invoice-rapi.ts');
const { buildRekap } = await import('../supabase/functions/wa-agent/rekap-format.ts');
const { executeTool } = await import('../supabase/functions/wa-agent/tools.ts');

const dasar = {
  services: [{ name: 'ECO (Hemat)', cost: 31000, etd: '3-7' }], chosenService: 'ECO', nama: 'Fulan', nomor: '628111111111',
  alamat: 'Jalan Contoh II, Paropo, Panakkukang, Kota Makassar', rekening: ['Bank BSI 123', 'a.n. Toko Contoh'],
};
const kandora = { label: 'x', quantity: 1, amount: 374000, unit: 374000, produk: 'Kandora Superblack (kain B-01)', size: 'M' };
const satu = buildRekap({ ...dasar, lines: [kandora], bonus: 'Cover Thobe + Hanger' }).customerText;
const semua = [
  satu,
  buildRekap({ ...dasar, lines: [kandora, { ...kandora, quantity: 2, amount: 748000, size: 'L' }], potongPanjang: { label: '5 cm', amount: 35000 } }).customerText,
  buildRekap({ ...dasar, lines: [{ ...kandora, preorder: true }] }).customerText,
  buildRekap({ ...dasar, lines: [{ ...kandora, quantity: 20, amount: 7480000 }], diskonPartai: { pcs: 20, persen: 15, diskon: 1122000 } }).customerText,
];
for (const t of semua) assert.equal(rapikanInvoice(t), t, 'invoice yang sudah rapi tidak berubah');

// Bentuk persis kasus 26 Des 2026.
const berantakan = 'Siap Ka, tetap size M ya.\n\nIni rinciannya ya Ka:\nINVOICE PESANAN SAMAQU\nNama: Fulan\nNo. WA: 08111111111\nAlamat: Jalan Contoh II, Paropo, Panakkukang, Kota Makassar\nPesanan: 1 x Kandora Superblack (kain B-01), size M Rp374.000\nBonus Cover Thobe + Hanger (gratis)\nOngkir J&T ECO (Hemat) (estimasi 3-7 hari): Rp31.000\nTotal: Rp405.000\nPembayaran via transfer: Bank BSI 123 a.n. Toko Contoh\nKalau sudah transfer, kirim bukti transfernya di sini ya.';
assert.equal(rapikanInvoice(berantakan), `Siap Ka, tetap size M ya.\n\n${satu}`);
assert.equal(pasangInvoice(berantakan.replace('Rp405.000', 'Rp1'), satu), `Siap Ka, tetap size M ya.\n\n${satu}`, 'angka salah ketik ikut diganti');
assert.equal(pasangInvoice('Ongkirnya Rp31.000 Ka.', satu), 'Ongkirnya Rp31.000 Ka.');

const kirim = (ctx: any) => executeTool('kirim_wa', JSON.stringify({ nomor: '628111111111', pesan: berantakan }), ctx);
const ctx = (tambah = {}): any => ({ dry: true, senders: new Map(), handled: new Set(), outbox: [], ...tambah });
const c1 = ctx();
const tolak = await kirim(c1);
assert.ok(tolak.isError && /rekap_pesanan/.test(tolak.text), tolak.text);
assert.equal(c1.outbox.length, 0);
assert.notEqual((await kirim(c1)).isError, true, 'percobaan kedua lolos');
assert.equal(c1.outbox[0].pesan, `Siap Ka, tetap size M ya.\n\n${satu}`);
const nomorKunci = [...new Set(['08111111111', '8111111111', '628111111111'])];
const c2 = ctx({ invoiceResmi: new Map(nomorKunci.map((n) => [n, satu])) });
assert.notEqual((await kirim(c2)).isError, true, 'ada rekap: langsung lolos');
assert.equal(c2.outbox[0].pesan, `Siap Ka, tetap size M ya.\n\n${satu}`);
console.log('OK');
