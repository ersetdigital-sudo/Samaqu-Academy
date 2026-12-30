import assert from 'node:assert/strict';
import { priceRows, priceTable, wrongPrice } from '../supabase/functions/wa-agent/price-guard.ts';

const p = (color: string, series: string, price: number, kain: string) => ({ is_published: true, category: 'Thobe', name: `Thobe ${color}`, series, price, jenis_kain: { name: kain } });
const rows = priceRows([p('Deep Maroon', 'Karim', 414000, 'B-02'), p('Deep Maroon', 'Nahawand', 399000, 'B-02'), p('Deep Maroon', 'Jiharkah', 399000, 'B-02'), p('Navy', 'Karim', 374000, 'B-01'), p('Navy', 'Nahawand', 359000, 'B-01')]);

const salah = 'Beda Ka, yang Karim kain B-02 Rp399.000, kalau Jiharkah atau Nahawand kain B-01 Rp359.000.\n\nUntuk Deep Maroon, dua-duanya ready.';
assert.match(wrongPrice(salah, [], rows)!, /414\.000/);
assert.equal(wrongPrice('Untuk Deep Maroon, Karim kain B-02 Rp414.000, Jiharkah atau Nahawand kain B-02 Rp399.000.', [], rows), null);
assert.ok(wrongPrice('Nahawand Rp359.000 Ka', ['mau deep maroon'], rows)); // warna dari chat
assert.equal(wrongPrice('Nahawand Rp359.000 Ka', ['deep maroon', 'kalau navy?'], rows), null); // warna terbaru
assert.equal(wrongPrice('Navy Karim Rp374.000, Deep Maroon Karim Rp414.000', [], rows), null);
assert.equal(wrongPrice('Nahawand Rp359.000', [], rows), null); // warna tidak jelas
assert.equal(wrongPrice('Thobe Deep Maroon Karim (kain B-02) M x2 - Rp828.000', [], rows), null);
assert.equal(wrongPrice('Deep Maroon Karim total Rp829.000', [], rows), null);
assert.match(priceTable(rows), /Thobe Deep Maroon: Karim Rp414\.000 kain B-02; Nahawand\/Jiharkah Rp399\.000 kain B-02/);
assert.equal(wrongPrice('Navy Nahawand size 3XL Rp394.000 Ka', [], rows), null); // 3XL punya harga sendiri
assert.equal(wrongPrice('Yang Nahawand Rp394.000 Ka', ['navy ukuran 3XL'], rows), null); // 3XL disebut di chat
import { ukuranTidakDijual } from '../supabase/functions/wa-agent/stock-guard.ts';
const vr = [{ product_id: 'sb', color: 'default', stock_efektif: { L: 1, XXL: 0, '3XL': 0 } }, { product_id: 'bw', color: 'default', stock_efektif: { L: 1, XXL: 0 } }, { product_id: 'cv', color: 'x', stock_efektif: { 'ALL SIZE': 3 } }];
assert.equal(ukuranTidakDijual([{ product_id: 'sb', size: '3XL' }, { product_id: 'bw', size: '2XL' }, { product_id: 'cv', size: '' }, { product_id: 'cv', size: 'ALL SIZE' }, { product_id: 'baru', size: 'M' }], vr), null);
assert.match(ukuranTidakDijual([{ product_id: 'bw', product_name: 'Thobe Broken White', size: '3XL' }], vr)!, /Broken White tidak punya ukuran 3XL/);
import { buildProductText } from '../supabase/functions/_shared/wa/tools-core.mjs';
const daftar = buildProductText({
  produkJson: { items: [{ id: 'sb', is_published: true, category: 'Thobe', name: 'Thobe Superblack', series: 'Jiharkah', price: 359000, jenis_kain: { name: 'B-01' } }] },
  varianJson: { items: [{ product_id: 'sb', color: 'default', stock_efektif: { L: 13, '3XL': 0 }, prices: { L: 359000, '3XL': 394000 } }] },
  cari: 'superblack',
});
assert.match(daftar, /Rp359\.000 \(KECUALI ukuran 3XL Rp394\.000\)/);
assert.match(daftar, /PRE-ORDER: BISA untuk ukuran yang habis \(3XL\)/);
import { isPreorderEligible } from '../supabase/functions/_shared/wa/tools-core.mjs';
import { cekPreorder } from '../supabase/functions/wa-agent/stok-guard.ts';
assert.equal(isPreorderEligible({ category: 'Thobe', name: 'Thobe Grey Indigo', jenis_kain: { name: 'B-01' } }), true);
assert.equal(isPreorderEligible({ category: 'Kandora', name: 'Kandora Grey Indigo', jenis_kain: { name: 'B-01' } }), false);
assert.equal(isPreorderEligible({ category: 'Thobe', name: 'Thobe Navy', jenis_kain: { name: 'B-01' } }), false);
assert.equal(cekPreorder('Grey Indigo belum bisa pre-order Ka.', [], undefined).ok, false);
console.log('harga: semua lulus');
