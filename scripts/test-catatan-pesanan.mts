import assert from 'node:assert/strict';
import { bandingInvoice, catatanSebagaiTeks, gabungCatatan, masihBerlaku, pesananBaruDitutup, type BarisCatatan } from '../supabase/functions/wa-agent/catatan-pesanan.ts';

const produk = [
  { id: 'thobe-dm-jiharkah', name: 'Thobe Deep Maroon', series: 'Jiharkah', price: 399000 },
  { id: 'thobe-navy-karim', name: 'Thobe Navy', series: 'Karim', price: 374000 },
  { id: 'kabak', name: 'Kabak', series: 'Kabak', price: 80000 },
];
const varian = [
  { product_id: 'thobe-dm-jiharkah', color: 'default', stock_efektif: { XS: 5, M: 0 }, prices: {} },
  { product_id: 'thobe-navy-karim', color: 'default', stock_efektif: { M: 3, L: 2 }, prices: { L: 380000 } },
  { product_id: 'kabak', color: 'Kabak 01', stock_efektif: { 'ALL SIZE': 3 }, prices: {} },
  { product_id: 'kabak', color: 'Kabak 04', stock_efektif: { 'ALL SIZE': 23 }, prices: {} },
];
const g = (lama: any, masuk: any) => gabungCatatan(lama, masuk, produk, varian);
const thobe = (size: string, extra = {}) => ({ product_id: 'thobe-dm-jiharkah', size, ...extra });

// Kasus Hair: M -> XS (ganti ukuran), tambah kabak tanpa menyebut thobe, lalu invoice tanpa thobe.
let c = g(null, { barang: [thobe('M', { preorder: true })] });
c = g(c, { barang: [thobe('XS', { preorder: true })], potong_panjang: 'potong 8 cm' });
assert.deepEqual(c.barang.map((b) => [b.size, b.harga]), [['XS', 399000]], 'ganti ukuran, bukan dobel');
c = g(c, { barang: [{ product_id: 'kabak', color: 'kabak 04', size: 'ALL SIZE' }] });
assert.deepEqual(c.barang.map((b) => b.nama), ['Thobe Deep Maroon Jiharkah', 'Kabak'], 'thobe tidak hilang');
assert.equal(c.barang[1].color, 'Kabak 04');
c = g(c, { potong_panjang: 'jadi 124 cm', layanan: 'EZ' });
assert.equal(c.barang.length, 2);
const invoiceHair = bandingInvoice(c, [{ product_id: 'kabak', quantity: 1 }], 'dipotong 8 cm', varian);
assert.ok(invoiceHair.includes('kurang: Thobe Deep Maroon Jiharkah size XS'));
assert.ok(invoiceHair.includes('pre-order padahal ready: Thobe Deep Maroon Jiharkah size XS'));

// Invoice lengkap = cocok.
const siap = g(c, { barang: [thobe('XS')] });
assert.deepEqual(bandingInvoice(siap, [{ product_id: 'thobe-dm-jiharkah', size: 'xs' }, { product_id: 'kabak' }], '124 cm', varian), []);

// Dua baju diketik manual, lalu ganti warna (yang lama batal).
let d = g(null, { barang: [thobe('XS'), { product_id: 'thobe-navy-karim', size: 'L', quantity: 2 }] });
assert.equal(d.barang[1].harga, 380000, 'harga per ukuran dari data toko');
assert.deepEqual(bandingInvoice(d, [{ product_id: 'thobe-dm-jiharkah', size: 'XS' }, { product_id: 'thobe-navy-karim', size: 'L' }], '', varian), ['jumlah kurang: Thobe Navy Karim, catatan 2, invoice 1']);
d = g(d, { barang: [thobe('XS', { batal: true })] });
assert.deepEqual(d.barang.map((b) => b.product_id), ['thobe-navy-karim']);
assert.deepEqual(bandingInvoice(d, [{ product_id: 'thobe-navy-karim', size: 'M', quantity: 2 }], '', varian), ['ukuran beda: Thobe Navy Karim size L']);

// Satu produk dua ukuran; produk ngawur dari model diabaikan; potong dibatalkan.
assert.equal(g(null, { barang: [thobe('XS'), thobe('M')] }).barang.length, 2);
assert.equal(g(null, { barang: [{ product_id: 'thobe-khayalan', size: 'M' }] }).barang.length, 0);
assert.equal(g(c, { potong_panjang: 'batal' }).potong_panjang, '');
assert.equal(g(c, {}).barang.length, 2, 'kiriman kosong tidak menghapus');

// Teks, kedaluwarsa, ditangani admin, sudah closing.
const now = Date.now();
const row = (data: any, extra: Partial<BarisCatatan> = {}): BarisCatatan => ({ data, updated_at: new Date(now - 3600_000).toISOString(), closed_at: null, ...extra });
assert.match(catatanSebagaiTeks(row(c)), /Thobe Deep Maroon Jiharkah size XS, 1 pcs, Rp399\.000, Pre-Order \(id:thobe-dm-jiharkah\)/);
assert.doesNotMatch(catatanSebagaiTeks(row(c)), /ditangani admin/);
assert.match(catatanSebagaiTeks(row(c), new Date(now).toISOString()), /ditangani admin/);
assert.equal(masihBerlaku(row(c, { updated_at: new Date(now - 8 * 86400_000).toISOString() })), false);
assert.equal(catatanSebagaiTeks(row(c, { closed_at: new Date(now).toISOString() })), '');
assert.equal(pesananBaruDitutup(row(c, { closed_at: new Date(now).toISOString() }), siap), true);
assert.equal(pesananBaruDitutup(row(c, { closed_at: new Date(now).toISOString() }), d), false, 'pesanan baru tetap dicatat');
console.log('catatan-pesanan OK');
