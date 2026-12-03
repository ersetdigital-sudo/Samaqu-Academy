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
console.log('harga: semua lulus');
