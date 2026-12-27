/** Jalankan: npx tsx scripts/test-berat-paket.mts */
import assert from 'node:assert/strict';
import { beratSatuan, beratTerberat, cekTotalPesan, hitungBeratPaket, totalOngkir } from '../supabase/functions/_shared/wa/berat-paket.mjs';

const stock = { XS: 1, S: 1, XL: 0, XXL: 0 };
const variants = [
  { product_id: 'maroon', product_name: 'Thobe Deep Maroon', series_name: 'Karim', color: 'default', stock, weights: { XS: 1200, XL: 1300, XXL: 1300 }, product_weight: 1250 },
  { product_id: 'kosong', product_name: 'Tanpa Berat', color: 'default', stock, weights: {}, product_weight: 0 },
  { product_id: 'cover', product_name: 'Cover', color: 'Koko', stock: { 'ALL SIZE': 1 }, weights: { 'ALL SIZE': 90 }, product_weight: 100 },
  { product_id: 'cover', product_name: 'Cover', color: 'Thobe', stock: { 'ALL SIZE': 1 }, weights: { 'ALL SIZE': 100 }, product_weight: 100 },
  { product_id: 'jasa-potong-panjang', product_name: 'Jasa', color: 'Jasa', service: true, stock: { JASA: 0 }, weights: {}, product_weight: 0 },
];
assert.equal(beratSatuan({ product_id: 'maroon', size: 'xs' }, variants), 1200);
assert.equal(beratSatuan({ product_id: 'maroon', size: '2XL' }, variants), 1300);
assert.equal(beratSatuan({ product_id: 'maroon', size: 'S' }, variants), 1250, 'berat ukuran kosong: berat produk');
assert.equal(beratSatuan({ product_id: 'cover', size: 'ALL SIZE', color: 'thobe' }, variants), 100);
assert.equal(beratSatuan({ product_id: 'cover' }, variants), 100);
assert.equal(beratSatuan({ product_id: 'jasa-potong-panjang' }, variants), 0, 'jasa tidak menambah berat');
assert.equal(beratSatuan({ product_id: 'kosong', size: 'S' }, variants), null);
assert.equal(beratSatuan({ product_id: 'x' }, [], { weight: 700 }), 700);

const paket = hitungBeratPaket([{ product_id: 'maroon', size: 'XL', quantity: 3 }, { product_id: 'cover', quantity: 2 }, { product_id: 'jasa-potong-panjang' }], variants);
assert.equal(paket.gram, 4100);
assert.match(paket.rincian![0], /Deep Maroon Karim XL: 1300 g x 3/);
assert.match(hitungBeratPaket([{ product_id: 'maroon' }], variants).rincian![0], /ukuran belum disebut/);
for (const [items, pola] of [
  [[{ product_id: 'x' }], /tidak ditemukan/],
  [[{ product_id: 'maroon', size: '5XL' }], /tidak punya ukuran/],
  [[{ product_id: 'kosong', size: 'S' }], /belum diisi/],
  [[{ product_id: 'jasa-potong-panjang' }], /Belum ada barang/],
] as const) assert.match(hitungBeratPaket(items as any, variants).error!, pola);
// Kasus 27 Des 2026: Navy Imalah (jadi dibeli) + Coffee Brown (dari form lama, stok kosong) ke Kota Bima.
const bima = [
  { product_id: 'navy', product_name: 'Thobe Navy', series_name: 'Imalah', color: 'default', price: 374000, stock: { XL: 0 }, stock_efektif: { XL: 1 }, weights: { XL: 1100 }, prices: { XL: 374000 }, product_weight: 1100 },
  { product_id: 'brown', product_name: 'Thobe Coffee Brown', series_name: 'Jiharkah', color: 'default', price: 369000, stock: { XL: 0 }, stock_efektif: { XL: 0 }, weights: { XL: 1300 }, prices: { XL: 369000 }, product_weight: 1300 },
];
const navy = { product_id: 'navy', size: 'XL', quantity: 1 }, brown = { product_id: 'brown', size: 'XL', quantity: 1 };
const dua = hitungBeratPaket([navy, brown], bima), satu = hitungBeratPaket([navy], bima);
assert.equal(dua.gram, 2400);
assert.deepEqual(dua.kosong!.map((k: any) => k.nama), ['Thobe Coffee Brown Jiharkah XL']);
assert.deepEqual([satu.gram, satu.subtotal, satu.kosong!.length], [1100, 374000, 0]);
assert.equal(beratTerberat(bima), 1300);
const h2 = totalOngkir(dua, [{ service: 'EZ', cost: 126000 }]), h1 = totalOngkir(satu, [{ service: 'EZ', cost: 42000 }]);
const SALAH = 'Untuk alamat ini ongkirnya J&T EZ Rp126.000 (2-4 hari), totalnya Rp500.000.';
assert.match(cekTotalPesan(SALAH, h2)!, /DITOLAK.*Coffee Brown/);
assert.equal(cekTotalPesan('Ongkir J&T EZ Rp42.000, totalnya Rp416.000 Ka.', h1), null);
assert.equal(cekTotalPesan('Ongkirnya Rp42.000 ke Kota Bima Ka.', h1), null, 'tanpa total: lolos');
assert.equal(cekTotalPesan('Ongkir ~Rp42.000~ Rp22.000, total Rp396.000', totalOngkir(satu, [{ service: 'EZ', cost: 42000, payCost: 22000 }])), null, 'promo ongkir');
assert.equal(cekTotalPesan('DP 50% dulu Rp208.000, ongkir Rp42.000, total Rp1.000.000', h1), null, 'DP punya hitungan sendiri');
assert.equal(cekTotalPesan(SALAH, null), null);
console.log('OK');
