import assert from 'node:assert/strict';
import { buildWaitlistEntry, saveWaitlist, ATURAN_RESTOCK, cekProdukWarna, cekKatalog } from '../supabase/functions/wa-agent/restock.ts';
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
// Cocokkan dengan katalog (tiruan baris /api/ops/product-variants?for=sale)
const V = [
  { product_id: 'koko-sand-beige', product_name: 'Koko Tahsin Series Sand Beige', color: 'Sand Beige' },
  { product_id: 'koko-navy', product_name: 'Koko Tahsin Series Navy', color: 'Navy' },
  { product_id: 'thobe-soft-grey-imalah', product_name: 'Thobe Soft Grey', color: 'default' },
  { product_id: 'thobe-charcoal-grey-imalah', product_name: 'Thobe Charcoal Grey', color: 'default' },
  { product_id: 'kabak', product_name: 'Kabak', color: 'Kabak 04' },
  { product_id: 'kabak', product_name: 'Kabak', color: 'Kabak 12' },
  { product_id: 'cover-hanger', product_name: 'Cover & Hanger', color: 'Cover Koko + Hanger' },
  { product_id: 'cover-hanger', product_name: 'Cover & Hanger', color: 'Cover Thobe + Hanger' },
];
const cek = (product_id: string, warna: string | null) => cekProdukWarna({ product_id, warna }, V);
const ditolak = (r: string | null) => { assert.equal(typeof r, 'string'); assert.match(r as string, /cari_produk/); };
assert.equal(cek('koko-sand-beige', 'Sand Beige'), null);                 // 1
assert.equal(cek('koko-sand-beige', 'sand  beige '), null);               // 2
ditolak(cek('koko-sand-beige', 'Putih'));                                 // 3 kasus 10 Des
assert.match(cek('koko-sand-beige', 'Putih') as string, /Sand Beige/);
assert.equal(cek('thobe-soft-grey-imalah', 'Soft Grey'), null);           // 4 varian default, warna di nama
ditolak(cek('thobe-soft-grey-imalah', 'Charcoal Grey'));                  // 5
assert.equal(cek('thobe-soft-grey-imalah', ''), null);                    // 6
assert.equal(cek('thobe-soft-grey-imalah', null), null);
assert.equal(cek('kabak', 'Kabak 04'), null);                             // 7
assert.equal(cek('cover-hanger', 'Cover Koko + Hanger'), null);           // 8
ditolak(cek('koko-putih', 'Putih'));                                      // 9 id tidak dikenal
assert.equal(cek('kabak-04', 'Kabak 04'), null);                          // alias kabak-NN tetap boleh
assert.equal(cek('thobe-soft-grey-imalah', 'Maroon'), null);              // warna tak dikenal di produk default: longgar
// 10 katalog gagal/kosong = fail-open
const e = (product_id: string, warna: string) => ({ ...(ok as any), product_id, warna, produk: 'karangan model' });
assert.deepEqual(await cekKatalog(e('koko-sand-beige', 'Putih'), async () => { throw new Error('HTTP 500'); }), { produk: null });
assert.deepEqual(await cekKatalog(e('koko-sand-beige', 'Putih'), async () => ({ items: [] })), { produk: null });
assert.deepEqual(await cekKatalog(e('koko-sand-beige', 'Putih'), async () => null), { produk: null });
// 11 id salah ditolak (tidak disimpan), id benar disimpan dengan nama dari katalog
let inserted: any[] = [];
const svc = { from: () => ({ insert: async (row: any) => { inserted.push(row); return { error: null }; } }) };
const coba = async (product_id: string, warna: string) => {
  const entry = e(product_id, warna);
  const k = await cekKatalog(entry, async () => ({ items: V }));
  if ('tolak' in k) return { isError: true, text: k.tolak };
  if (k.produk) entry.produk = k.produk;
  return saveWaitlist(svc, entry);
};
const r1 = await coba('koko-sand-beige', 'Putih');
assert.equal(r1.isError, true); assert.match(r1.text, /cari_produk/); assert.equal(inserted.length, 0);
const r2 = await coba('koko-navy', 'Navy');
assert.match(r2.text, /Tercatat/); assert.equal(inserted.length, 1);
assert.equal(inserted[0].product_id, 'koko-navy'); assert.equal(inserted[0].produk, 'Koko Tahsin Series Navy');
assert.match(ATURAN_RESTOCK, /teruskan_admin/);
// 12 sudah terdaftar (12 Des 2026): tidak dobel; nama hanya mengisi baris lama yang kosong, tidak menimpa; warna beda tidak dibilang "sudah ada"
const dobel = (lama: any) => {
  const diperbarui: any[] = [];
  const rantai: any = { eq: () => rantai, limit: async () => ({ data: lama ? [lama] : [] }) };
  const upd: any = { eq: () => upd };
  return { diperbarui, from: () => ({ insert: async () => ({ error: { code: '23505' } }), select: () => rantai, update: (v: any) => { diperbarui.push(v); return upd; } }) };
};
const baru = { ...(ok as any), nama: 'Budi', warna: 'Superblack' };
const a = dobel({ id: '1', nama: null, warna: 'Superblack' });
assert.match((await saveWaitlist(a, baru)).text, /sudah ada/); assert.deepEqual(a.diperbarui, [{ nama: 'Budi' }]);      // nama kosong diisi
const b = dobel({ id: '1', nama: 'Ani', warna: 'Superblack' });
assert.match((await saveWaitlist(b, baru)).text, /sudah ada/); assert.equal(b.diperbarui.length, 0);                    // nama lama tidak ditimpa
const c = dobel({ id: '1', nama: null, warna: 'Navy' });
const beda = await saveWaitlist(c, baru);
assert.equal(beda.isError, true); assert.match(beda.text, /teruskan_admin/); assert.equal(c.diperbarui.length, 0);       // warna beda
const d = dobel({ id: '1', nama: null, warna: 'null' });
assert.match((await saveWaitlist(d, baru)).text, /sudah ada/);                                                          // warna lama "null" (data admin lama) tidak dianggap beda
console.log('restock OK');
