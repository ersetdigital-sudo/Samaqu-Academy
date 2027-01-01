/**
 * Uji sisi bot untuk Promo Ongkir (26 Nov 2026).
 * Jalankan: npx tsx scripts/test-promo-ongkir-bot.mts
 *
 * Bukti utama "saklar OFF = persis seperti sebelum fitur": rekap, teks cek_ongkir, dan blok bonus versi BARU
 * dibandingkan dengan versi LAMA yang diambil dari git (`HEAD`) untuk banyak masukan tanpa field promo.
 * Lalu kasus saklar ON (tabel brief), blok STATUS PROMO, dan bonus cover bot ON/OFF.
 */
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// cover-stock.ts membaca Deno.env saat dimuat.
(globalThis as any).Deno = { env: { get: () => '' } };

const cases: Array<[string, () => Promise<void> | void]> = [];
const test = (name: string, fn: () => Promise<void> | void) => cases.push([name, fn]);

const git = (path: string) => execSync(`git show HEAD:${path}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const tmp = mkdtempSync(join(tmpdir(), 'promo-ongkir-old-'));
const lama = (path: string, nama: string) => {
  const file = join(tmp, nama);
  writeFileSync(file, git(path));
  return pathToFileURL(file).href;
};

const baru = await import('../supabase/functions/wa-agent/rekap-format.ts');
const lamaRekap = await import(lama('supabase/functions/wa-agent/rekap-format.ts', 'rekap-format.ts'));
const baruCore = await import('../supabase/functions/_shared/wa/tools-core.mjs');
const lamaCore = await import(lama('supabase/functions/_shared/wa/tools-core.mjs', 'tools-core.mjs'));
const promo = await import('../supabase/functions/wa-agent/promo-status.ts');
const cover = await import('../supabase/functions/wa-agent/cover-stock.ts');
const lamaCover = await import(lama('supabase/functions/wa-agent/cover-stock.ts', 'cover-stock.ts'));

const lines = [
  { label: 'Thobe Broken White Nahawand (kain B-01) M', quantity: 1, amount: 359000 },
  { label: 'Koko Sand Beige L', quantity: 2, amount: 540000 },
];
const servicesAsli = [
  { name: 'EZ', cost: 11000, etd: '2-4 hari' },
  { name: 'ECO', cost: 8000, etd: '3-7 hari' },
];

test('OFF: tanpa promo ongkir, rekap tanpa coretan; total dan pilihan layanan benar (format invoice 12 Des 2026)', () => {
  const ez = baru.buildRekap({ lines, services: servicesAsli, chosenService: 'ez', nama: 'Ani', alamat: 'Jl. Mawar 1 Depok' });
  assert.equal(ez.final, true);
  assert.match(ez.customerText, /^Ini rinciannya ya Ka:/);
  assert.match(ez.customerText, /Ongkir J&T EZ \(estimasi 2-4 hari\): Rp11\.000/);
  assert.match(ez.customerText, /Total: Rp910\.000/); // 359.000 + 540.000 + 11.000
  assert.doesNotMatch(ez.customerText, /~/);
  const eco = baru.buildRekap({ lines, services: servicesAsli, chosenService: 'ECO', bonus: 'Cover Thobe + Hanger' });
  assert.match(eco.customerText, /Bonus Cover Thobe \+ Hanger \(gratis\)/);
  assert.match(eco.customerText, /Total: Rp907\.000/);
  const pilih = baru.buildRekap({ lines, services: servicesAsli });
  assert.equal(pilih.final, false);
  assert.match(pilih.customerText, /J&T EZ Rp11\.000 \(2-4 hari\), total Rp910\.000/);
  assert.match(pilih.customerText, /Pilih yang mana Ka\?$/);
  const potong = baru.buildRekap({ lines, services: [servicesAsli[0]], potongPanjang: { label: '5 cm', amount: 35000 } });
  assert.match(potong.customerText, /Potong panjang 5 cm\nRp35\.000/);
  assert.match(potong.customerText, /Total: Rp945\.000/);
});

test('OFF: buildOngkirText baru = lama', () => {
  const rows = [
    { service: 'J&T EZ (Reguler)', cost: 11000, etd: '2-4 hari' },
    { serviceCode: 'ECO', cost: 8000 },
  ];
  const k = { rows, kota: 'Kota Bandung', kecamatan: 'Coblong', berat_gram: 1000, configured: undefined };
  assert.equal(baruCore.buildOngkirText(k), lamaCore.buildOngkirText(k));
  assert.equal(baruCore.buildOngkirText({ ...k, rows: [] }), lamaCore.buildOngkirText({ ...k, rows: [] }));
  assert.equal(baruCore.buildOngkirText({ ...k, configured: false }), lamaCore.buildOngkirText({ ...k, configured: false }));
});

test('ON: teks cek_ongkir menyebut tarif asli, dibayar, dan hemat (Bandung 11.000 -> 6.600)', () => {
  const rows = [{ service: 'J&T EZ (Reguler)', cost: 11000, payCost: 6600, discount: 4400, promoLabel: 'Hemat ongkir 40%', etd: '2-4 hari' }];
  const teks = baruCore.buildOngkirText({ rows, kota: 'Kota Bandung', kecamatan: 'Coblong', berat_gram: 1000 });
  assert.match(teks, /tarif J&T Rp11\.000/);
  assert.match(teks, /customer bayar Rp6\.600/);
  assert.match(teks, /hemat Rp4\.400/);
  const gratis = baruCore.buildOngkirText({
    rows: [{ service: 'J&T EZ (Reguler)', cost: 9000, payCost: 0, discount: 9000, promoLabel: 'Free ongkir' }],
    kota: 'Jakarta Selatan', kecamatan: 'Pancoran', berat_gram: 1000,
  });
  assert.match(gratis, /customer bayar Rp0 \(gratis ongkir\)/);
});

test('ON: rekap memakai ongkir setelah promo, tarif asli dicoret, total benar', () => {
  const layanan = [{ name: 'EZ', cost: 11000, etd: '2-4 hari', payCost: 6600, discount: 4400, promoLabel: 'Hemat ongkir 40%' }];
  const r = baru.buildRekap({ lines, services: layanan, chosenService: 'EZ', nama: 'Ani', alamat: 'Bandung' });
  // Cukup harga coret: tanpa kata "hemat" dan tanpa label promo (acc Surya 12 Des 2026).
  assert.match(r.customerText, /Ongkir J&T EZ \(estimasi 2-4 hari\): ~Rp11\.000~ Rp6\.600\n/);
  assert.doesNotMatch(r.customerText, /hemat/i);
  assert.match(r.customerText, /Total: Rp905\.600/); // 359.000 + 540.000 + 6.600
  const gratis = baru.buildRekap({ lines, services: [{ name: 'EZ', cost: 9000, payCost: 0, discount: 9000, promoLabel: 'Free ongkir' }], chosenService: 'EZ' });
  assert.match(gratis.customerText, /~Rp9\.000~ Gratis\n/);
  assert.doesNotMatch(gratis.customerText, /GRATIS|Free ongkir/);
  assert.match(gratis.customerText, /Total: Rp899\.000/);
  const dua = [...layanan, { name: 'ECO', cost: 8000, payCost: 4800, discount: 3200, promoLabel: 'Hemat ongkir 40%' }];
  const pilih = baru.buildRekap({ lines, services: dua });
  assert.equal(pilih.final, false);
  assert.match(pilih.customerText, /J&T EZ ~Rp11.000~ Rp6.600 \(2-4 hari\), total Rp905\.600/);
  assert.match(pilih.customerText, /J&T ECO ~Rp8.000~ Rp4.800.*total Rp903\.800/);
  assert.doesNotMatch(pilih.customerText, /hemat|Kakak/i);
});

test('label baru "Hemat ongkir Rp..." tidak ditulis ganda (rekap dan cek_ongkir)', () => {
  const layanan = [
    { name: 'EZ', cost: 11000, etd: '2-4 hari', payCost: 6600, discount: 4400, promoLabel: 'Hemat ongkir Rp4.400' },
    { name: 'ECO', cost: 72000, payCost: 52000, discount: 20000, promoLabel: 'Hemat ongkir Rp20.000' },
  ];
  const pilih = baru.buildRekap({ lines, services: layanan });
  assert.doesNotMatch(pilih.customerText, /hemat/i);
  assert.match(pilih.customerText, /J&T EZ ~Rp11.000~ Rp6.600 \(2-4 hari\)/);
  const teks = baruCore.buildOngkirText({ rows: [{ service: 'EZ', cost: 72000, payCost: 52000, discount: 20000, promoLabel: 'Hemat ongkir Rp20.000' }], kota: 'Depok', kecamatan: 'Sukmajaya', berat_gram: 1000 });
  assert.doesNotMatch(teks, /hemat Rp20\.000\)/);
  assert.match(teks, /customer bayar Rp52\.000 \(Hemat ongkir Rp20\.000\)/);
  const gratis = baru.buildRekap({ lines, services: [{ name: 'EZ', cost: 9000, payCost: 0, discount: 9000, promoLabel: 'Gratis ongkir' }], chosenService: 'EZ' });
  assert.match(gratis.customerText, /~Rp9\.000~ Gratis\n/);
  assert.doesNotMatch(gratis.customerText, /Gratis ongkir/);
});

test('STATUS PROMO: hanya yang aktif; tidak terbaca = perilaku lama', () => {
  const tak = promo.promoStatusContext(null);
  assert.match(tak, /TIDAK ADA yang berlaku/);
  assert.match(tak, /Free Cover Hanger .*BERLAKU/);
  const semua = promo.promoStatusContext({ today: '2026-11-27', ongkirJabodetabek: true, ongkirLuar: true, ongkirLuarPersen: 40, ongkirJaboMax: 20000, ongkirLuarMax: 40000, fchBot: false });
  assert.match(semua, /Gratis ongkir Jabodetabek s\.d\. Rp20\.000: BERLAKU/);
  assert.match(semua, /Diskon ongkir 40% s\.d\. Rp40\.000 untuk luar Jabodetabek: BERLAKU/);
  assert.match(semua, /maksimal Rp40\.000 per order/);
  assert.match(semua, /Free Cover Hanger .*TIDAK BERLAKU/);
  assert.doesNotMatch(semua, /TIDAK ADA yang berlaku/);
});

test('bonus cover bot: ON = blok lama persis (parameter bawaan), OFF = bonus dilarang', async () => {
  // Tanpa argumen / true: kode lama dan baru harus memberi teks yang sama untuk kasus stok tidak terbaca.
  const [a, b, c] = await Promise.all([cover.bonusStockContext(), cover.bonusStockContext(true), lamaCover.bonusStockContext()]);
  assert.equal(a, c);
  assert.equal(b, c);
  const mati = await cover.bonusStockContext(false);
  assert.match(mati, /TIDAK berlaku/);
  assert.match(mati, /Jangan menawarkan/);
});

test('barisPromoOngkir: hanya menyebut wilayah yang promonya berlaku', () => {
  const s = { today: '2027-01-01', ongkirJabodetabek: false, ongkirLuar: true, ongkirLuarPersen: 40, ongkirJaboMax: 20000, ongkirLuarMax: 40000, fchBot: false };
  const luar = promo.barisPromoOngkir(s);
  assert.match(luar, /luar Jabodetabek dipotong 40%, maksimal Rp40\.000/);
  assert.doesNotMatch(luar, /gratis ongkir/);
  assert.match(promo.barisPromoOngkir({ ...s, ongkirJabodetabek: true }), /gratis ongkir sampai Rp20\.000; luar/);
  assert.match(promo.barisPromoOngkir({ ...s, ongkirLuar: false }), /TIDAK ADA/);
  assert.match(promo.barisPromoOngkir(null), /TIDAK TERBACA/);
});

test('readPromoStatus: gagal = null (perilaku lama), field kosong = bonus tetap nyala', async () => {
  assert.equal(await promo.readPromoStatus(async () => { throw new Error('x'); }), null);
  const s = await promo.readPromoStatus(async () => ({ today: '2026-11-26', ongkirJabodetabek: false, ongkirLuar: false }));
  assert.equal(s?.ongkirJaboMax, 0);
  assert.equal(s?.fchBot, true);
  assert.equal(s?.ongkirLuar, false);
});

test('draft: baris cover-hanger dari bot ditandai berbayar, produk lain tidak berubah', async () => {
  const closing = await import('../supabase/functions/wa-agent/closing.ts');
  const out = closing.draftItems([
    { product_id: 'thobe-x', color: 'Putih', size: 'm', quantity: 1 },
    { product_id: 'cover-hanger', color: 'Cover Thobe + Hanger', size: 'ALL SIZE', quantity: 1, price: 35000 },
  ]);
  assert.equal(out[0].cover_berbayar, undefined);
  assert.equal(out[1].cover_berbayar, true);
  assert.equal(out[1].price, 35000);
  assert.equal(out[0].size, 'M');
});

let gagal = 0;
for (const [name, fn] of cases) {
  try {
    await fn();
    console.log('OK   ', name);
  } catch (error) {
    gagal++;
    console.log('GAGAL', name, '\n      ', (error as Error).message);
  }
}
console.log(`\n${cases.length - gagal}/${cases.length} lulus`);
process.exit(gagal ? 1 : 0);
