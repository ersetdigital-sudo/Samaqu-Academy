/**
 * Uji pengecekan product_id sebelum closing dicatat. Jalankan: npx tsx scripts/test-closing-product-check.mts
 * Tanpa database/jaringan: opsFetch dan service diganti tiruan.
 */
import assert from 'node:assert/strict';
(globalThis as any).Deno ??= { env: { get: () => undefined } }; // closing.ts -> cover-stock.ts membaca env Deno
const { findUnknownProductIds, runClosing } = await import('../supabase/functions/wa-agent/closing');
type ClosingDeps = Parameters<typeof runClosing>[2];

const known = new Set(['thobe-deep-maroon-nahawand', 'cover-hanger', 'kabak']);
assert.deepEqual(findUnknownProductIds([{ product_id: 'thobe-nahawand-deep-maroon' }], known), ['thobe-nahawand-deep-maroon']);
assert.deepEqual(findUnknownProductIds([{ product_id: 'thobe-deep-maroon-nahawand' }, { product_id: 'cover-hanger' }], known), []);
assert.deepEqual(findUnknownProductIds([{ product_id: 'kabak-04' }, { product_id: 'Kabak_7' }], known), []);

const args = {
  nama: 'Muh. Izhar', nomor: '082246813908', alamat: 'Jl. Made Sabara 77', kecamatan: 'Mandonga', kota: 'Kendari',
  provinsi: 'Sulawesi Tenggara', kode_pos: '93461', pesanan: 'Thobe S x1', nominal: 425700, inbox_id: 'inbox-1',
  items: [{ product_id: 'thobe-nahawand-deep-maroon', color: 'default', size: 'S', quantity: 1 }],
};
const deps = (fetchImpl: () => Promise<any>): ClosingDeps => ({
  opsFetch: fetchImpl, adminWa: '0800', decideBonus: async () => ({ cover: null, reason: '' }), rupiah: String,
});
const katalog = async () => ({ items: [{ id: 'thobe-deep-maroon-nahawand' }] });

// id karangan: ditolak SEBELUM menyentuh database (service sengaja kosong -> kalau lolos, pesannya beda)
const salah = await runClosing(args, { dry: false }, deps(katalog));
assert.equal(salah.isError, true);
assert.match(salah.text, /tidak ada di katalog.*BELUM dicatat/s);

// id benar: lolos pengecekan (berhenti di "Database Academy tidak tersedia" karena service kosong)
const benar = await runClosing({ ...args, items: [{ ...args.items[0], product_id: 'thobe-deep-maroon-nahawand' }] }, { dry: false }, deps(katalog));
assert.match(benar.text, /Database Academy tidak tersedia/);

// katalog gagal diambil: fail-open, closing tidak ikut terblokir
const gagal = await runClosing(args, { dry: false }, deps(async () => { throw new Error('jaringan'); }));
assert.match(gagal.text, /Database Academy tidak tersedia/);

console.log('closing product check: semua lulus');
