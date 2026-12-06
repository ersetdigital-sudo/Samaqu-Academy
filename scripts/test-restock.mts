import assert from 'node:assert/strict';
import { buildWaitlistEntry, saveWaitlist, ATURAN_RESTOCK } from '../supabase/functions/wa-agent/restock.ts';
const ok = buildWaitlistEntry({ product_id: 'thobe-broken-white-jiharkah', produk: 'Thobe Jiharkah', warna: 'Broken White', size: 'xl', nama: ' Budi ' }, '6281284829809');
assert.ok(typeof ok === 'object');
if (typeof ok === 'object') { assert.equal(ok.nomor, '081284829809'); assert.equal(ok.size, 'XL'); assert.equal(ok.nama, 'Budi'); assert.equal(ok.sumber, 'bot'); }
assert.equal(typeof buildWaitlistEntry({ size: 'M' }, '0812'), 'string');            // product_id kosong
assert.equal(typeof buildWaitlistEntry({ product_id: 'x', size: '3XL' }, '0812'), 'string'); // size salah
assert.equal(typeof buildWaitlistEntry({ product_id: 'x', size: 'M' }, ''), 'string');       // nomor kosong
const nama = buildWaitlistEntry({ product_id: 'x', size: '2XL' }, '0812');
assert.ok(typeof nama === 'object' && nama.size === 'XXL' && nama.nama === null);
const fake = (error: any) => ({ from: () => ({ insert: async () => ({ error }), update: () => ({ eq: function () { return this; } }) }) });
assert.match((await saveWaitlist(fake(null), ok as any)).text, /Tercatat/);
assert.match((await saveWaitlist(fake({ code: '23505' }), ok as any)).text, /sudah ada/);
assert.equal((await saveWaitlist(fake({ code: 'x', message: 'boom' }), ok as any)).isError, true);
assert.match(ATURAN_RESTOCK, /daftar_tunggu/);
console.log('restock OK');
