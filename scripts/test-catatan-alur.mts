/**
 * Uji alur catatan pesanan lewat tool bot yang sebenarnya (kirim_wa -> rekap_pesanan -> pesan penutup) dengan jaringan
 * dan database tiruan. Memastikan: catatan tersimpan, invoice yang kurang TERCATAT tapi TIDAK ditolak (mode mengamati),
 * dan database yang gagal tidak menghalangi balasan. Jalankan: npx tsx scripts/test-catatan-alur.mts
 */
import assert from 'node:assert/strict';

(globalThis as any).Deno = { env: { get: (k: string) => (/URL/.test(k) ? 'https://uji.local' : /MODE|OFF|CATATAN/.test(k) ? undefined : 'uji') } };
const NOMOR = '628111111111';
const ID = 'aaaaaaaa-0000-0000-0000-000000000001';
const produk = [
  { id: 'thobe-navy-karim', name: 'Thobe Navy', series: 'Karim', category: 'Thobe', price: 374000, weight: 1200 },
  { id: 'kabak', name: 'Kabak', series: 'Kabak', category: 'Kabak', price: 80000, weight: 50 },
];
const varian = [
  { product_id: 'thobe-navy-karim', color: 'default', stock_efektif: { L: 3 }, prices: {}, weights: {} },
  { product_id: 'kabak', color: 'Kabak 04', stock_efektif: { 'ALL SIZE': 9 }, prices: {}, weights: {} },
];
let terkirim = 0;
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input?.url || input);
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
  if (/product-variants/.test(url)) return json({ items: varian });
  if (/ops\/products/.test(url)) return json({ items: produk });
  if (/jnt-cost/.test(url)) return json({ data: [{ service: 'J&T EZ (Reguler)', cost: 9000, etd: '2-4 hari' }] });
  if (/wa-inbox/.test(url) && init?.method === 'POST') { terkirim += 1; return json({ ok: true, target: NOMOR }); }
  return json({ access_token: 'uji', expires_in: 3600, orders: [], items: [] });
}) as typeof fetch;

const tulis: Array<{ tabel: string; op: string; isi: any }> = [];
let dbRusak = false;
const service = {
  from(tabel: string) {
    const hasil = () => Promise.resolve(dbRusak ? { data: null, error: { message: 'rusak' } } : { data: null, error: null });
    const q: any = { select: () => q, eq: () => q, is: () => q, gte: () => q, limit: () => q, maybeSingle: hasil, then: (a: any, b: any) => hasil().then(a, b) };
    for (const op of ['upsert', 'insert', 'update']) q[op] = (isi: any) => { tulis.push({ tabel, op, isi }); return q; };
    return q;
  },
};

const { executeTool } = await import('../supabase/functions/wa-agent/tools.ts');
const ctx = (catatan: any = null): any => ({ dry: false, senders: new Map([[ID, NOMOR]]), handled: new Set(), outbox: [], service, catatan });
const jalankan = (nama: string, args: unknown, c: any) => executeTool(nama, JSON.stringify(args), c);

// 1. Thobe diketik manual, lalu di giliran berikutnya hanya kabak yang disebut.
let c = ctx();
let r = await jalankan('kirim_wa', { nomor: NOMOR, inbox_id: ID, pesan: 'Siap Ka, saya catat ya.', pesanan_customer: { barang: [{ product_id: 'thobe-navy-karim', size: 'l' }] } }, c);
assert.notEqual(r.isError, true, r.text);
c = ctx(c.catatan);
r = await jalankan('kirim_wa', { nomor: NOMOR, inbox_id: ID, pesan: 'Siap Ka, kabaknya saya tambahkan.', pesanan_customer: { barang: [{ product_id: 'kabak', color: 'Kabak 04', size: 'ALL SIZE' }] } }, c);
assert.notEqual(r.isError, true, r.text);
const simpan = tulis.filter((t) => t.tabel === 'wa_order_notes' && t.op === 'upsert').at(-1)!.isi;
assert.equal(simpan.sender, '8111111111');
assert.deepEqual(simpan.data.barang.map((b: any) => [b.product_id, b.size, b.harga]), [['thobe-navy-karim', 'L', 374000], ['kabak', 'ALL SIZE', 80000]]);

// 2. Invoice tanpa Thobe: tetap keluar (mode mengamati), tapi selisihnya tercatat.
const rekap = (items: any[]) => ({ inbox_id: ID, kota: 'Kota Depok', kecamatan: 'Beji', layanan: 'EZ', items });
c = ctx(c.catatan);
await jalankan('rekap_pesanan', rekap([{ product_id: 'kabak', size: 'ALL SIZE', quantity: 1 }]), c); // penjaga "tanpa baju" menahan sekali
r = await jalankan('rekap_pesanan', rekap([{ product_id: 'kabak', size: 'ALL SIZE', quantity: 1 }]), c);
assert.notEqual(r.isError, true, r.text);
assert.match(r.text, /Rp89\.000/);
const cek = () => tulis.filter((t) => t.tabel === 'wa_order_note_checks').at(-1)!.isi;
assert.equal(cek().hasil, 'beda');
assert.deepEqual(cek().masalah, ['kurang: Thobe Navy Karim size L']);

// 3. Invoice lengkap = cocok; tanpa catatan = tercatat sebagai tanpa_catatan.
await jalankan('rekap_pesanan', rekap([{ product_id: 'thobe-navy-karim', size: 'L', quantity: 1 }, { product_id: 'kabak', size: 'ALL SIZE', quantity: 1 }]), c);
assert.equal(cek().hasil, 'cocok');
await jalankan('rekap_pesanan', rekap([{ product_id: 'thobe-navy-karim', size: 'L', quantity: 1 }]), ctx());
assert.equal(cek().hasil, 'tanpa_catatan');

// 4. Sesudah closing, pesan penutup tidak membuka catatan lagi. Database rusak: balasan tetap terkirim.
const sebelum = tulis.length;
const tutup = { ...ctx(c.catatan), catatanDitutup: true };
await jalankan('kirim_wa', { nomor: NOMOR, inbox_id: ID, pesan: 'Pesanannya saya siapkan ya Ka.', pesanan_customer: { barang: [{ product_id: 'kabak' }] } }, tutup);
assert.equal(tulis.length, sebelum);
dbRusak = true;
const awal = terkirim;
r = await jalankan('kirim_wa', { nomor: NOMOR, inbox_id: ID, pesan: 'Baik Ka.', pesanan_customer: { barang: [{ product_id: 'kabak', size: 'ALL SIZE' }] } }, ctx());
assert.match(r.text, /Terkirim/);
assert.equal(terkirim, awal + 1);
console.log('catatan-alur OK');
