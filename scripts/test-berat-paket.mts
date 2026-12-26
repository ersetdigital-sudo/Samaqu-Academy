/** Jalankan: npx tsx scripts/test-berat-paket.mts */
import assert from 'node:assert/strict';
import { beratSatuan, hitungBeratPaket } from '../supabase/functions/_shared/wa/berat-paket.mjs';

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
console.log('OK');
