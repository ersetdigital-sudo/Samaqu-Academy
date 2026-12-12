/**
 * Uji diskon partai + invoice rekap (12 Des 2026).
 * Jalankan: npx tsx scripts/test-partai.mts
 */
import assert from 'node:assert/strict';

(globalThis as any).Deno ??= { env: { get: () => undefined } }; // closing.ts -> cover-stock.ts membaca Deno.env saat dimuat

const { TINGKAT_PARTAI, persenPartai, hitungDiskonPartai, barisPartaiDariItems, catatanPartai } = await import('../supabase/functions/wa-agent/partai.ts');
const { buildRekap, nomorTampil } = await import('../supabase/functions/wa-agent/rekap-format.ts');
const { rekapTerakhirDiChat } = await import('../supabase/functions/wa-agent/rekap-lengkap.ts');
const { totalRekapTerakhir, cekNominalBayar } = await import('../supabase/functions/wa-agent/nominal-guard.ts');
const { saveDraft } = await import('../supabase/functions/wa-agent/closing.ts');

const cases: Array<[string, () => Promise<void> | void]> = [];
const test = (name: string, fn: () => Promise<void> | void) => cases.push([name, fn]);

const THOBE = 359000;
const KANDORA = 374000;

test('tingkat: 19 = 0%, 20 dan 99 = 15%, 100 ke atas = 25%', () => {
  assert.deepEqual(TINGKAT_PARTAI.map((t) => [t.min, t.persen]), [[100, 25], [20, 15]]);
  for (const [pcs, persen] of [[1, 0], [19, 0], [20, 15], [50, 15], [99, 15], [100, 25], [250, 25]]) assert.equal(persenPartai(pcs), persen, `${pcs} pcs`);
});

test('hitung: campur thobe + kandora, cover/kabak/jasa tidak ikut', () => {
  const baris = [
    { kategori: 'Thobe', quantity: 12, amount: 12 * THOBE },
    { kategori: 'Kandora', quantity: 8, amount: 8 * KANDORA },
    { kategori: 'Cover & Hanger', quantity: 5, amount: 5 * 35000 },
    { kategori: 'Kabak', quantity: 3, amount: 3 * 80000 },
    { kategori: 'Jasa', quantity: 1, amount: 35000 },
  ];
  const d = hitungDiskonPartai(baris);
  assert.equal(d.pcs, 20);
  assert.equal(d.persen, 15);
  assert.equal(d.diskon, Math.round(0.15 * (12 * THOBE + 8 * KANDORA)));
  // pcs pakaian 19 + banyak cover = tetap tidak berhak
  assert.equal(hitungDiskonPartai([{ kategori: 'Thobe', quantity: 19, amount: 19 * THOBE }, { kategori: 'Cover & Hanger', quantity: 10, amount: 350000 }]).diskon, 0);
  assert.equal(hitungDiskonPartai([{ kategori: 'Koko', quantity: 100, amount: 100 * 239000 }]).persen, 25);
  assert.deepEqual(hitungDiskonPartai([]), { pcs: 0, persen: 0, diskon: 0 });
});

test('barisPartaiDariItems: harga varian per size, cadangan harga produk, produk tak dikenal dilewati', () => {
  const products = new Map<string, any>([['thobe-a', { category: 'Thobe', price: 359000 }], ['kandora-b', { category: 'Kandora', price: 374000 }]]);
  const variants = new Map<string, any>([['thobe-a', { prices: { XL: 389000 } }]]);
  const baris = barisPartaiDariItems(
    [{ product_id: 'thobe-a', size: 'xl', quantity: 2 }, { product_id: 'thobe-a', size: 'M', quantity: 1 }, { product_id: 'kandora-b', size: 'M', quantity: 1 }, { product_id: 'tidak-ada', quantity: 3 }],
    products,
    variants,
  );
  assert.deepEqual(baris.map((b) => b.amount), [2 * 389000, 359000, 374000]);
  assert.equal(baris.length, 3);
});

const invoiceLines = [
  { label: 'Thobe Broken White Jiharkah (kain B-01) M', quantity: 20, amount: 20 * THOBE, produk: 'Thobe Broken White Jiharkah (kain B-01)', size: 'M', unit: THOBE },
  { label: 'Cover & Hanger ALL SIZE', quantity: 1, amount: 35000, produk: 'Cover Thobe + Hanger', size: '', unit: 35000 },
];

test('invoice: format skill, diskon partai masuk total, rekening dan permintaan bukti ada', () => {
  const partai = hitungDiskonPartai([{ kategori: 'Thobe', quantity: 20, amount: 20 * THOBE }, { kategori: 'Cover & Hanger', quantity: 1, amount: 35000 }]);
  const r = buildRekap({
    lines: invoiceLines,
    services: [{ name: 'EZ', cost: 9000, etd: '2-4', payCost: 0, discount: 9000, promoLabel: 'Gratis ongkir' }],
    chosenService: 'EZ',
    diskonPartai: partai,
    nama: 'Budi Santoso',
    nomor: '6281234567890',
    alamat: 'Jl. Sudirman No.123, Kec. Ciracas, Jakarta Timur, DKI Jakarta 13730',
    rekening: ['Bank BSI 7153280058', 'a.n. Ardo Babus Abdullah'],
  });
  const t = r.customerText;
  assert.equal(r.final, true);
  assert.match(t, /^Ini rinciannya ya Ka:\n\nINVOICE PESANAN SAMAQU\n\nNama: Budi Santoso\nNo\. WA: 081234567890\nAlamat: Jl\. Sudirman/);
  assert.match(t, /Pesanan:\n20 x Thobe Broken White Jiharkah \(kain B-01\), size M @Rp359\.000\nRp7\.180\.000\n\n1 x Cover Thobe \+ Hanger\nRp35\.000/);
  assert.match(t, /Diskon partai 15% \(20 pcs\): -Rp1\.077\.000/);
  assert.match(t, /Ongkir J&T EZ \(estimasi 2-4 hari\): ~Rp9\.000~ Gratis/);
  // 7.180.000 + 35.000 - 1.077.000 + 0 (ongkir gratis)
  assert.match(t, /Total: Rp6\.138\.000/);
  assert.match(t, /Pembayaran via transfer:\nBank BSI 7153280058\na\.n\. Ardo Babus Abdullah/);
  assert.match(t, /Kalau sudah transfer, kirim buktinya di sini ya\.$/);
  assert.doesNotMatch(t, /\bkami\b|Kakak|\bKak\b|hemat|Sudah benar semua/i);
  assert.doesNotMatch(t, /GRATIS/); // huruf besar semua = format lama; yang benar "Gratis"
});

test('invoice: tanpa diskon partai (eceran) tidak ada baris diskon; barang 1 pcs tanpa @', () => {
  const r = buildRekap({
    lines: [{ label: 'x', quantity: 1, amount: THOBE, produk: 'Thobe Mint Jiharkah (kain B-01)', size: 'S', unit: THOBE }],
    services: [{ name: 'EZ', cost: 11000, etd: '2-4 hari' }],
    chosenService: 'EZ',
    diskonPartai: hitungDiskonPartai([{ kategori: 'Thobe', quantity: 1, amount: THOBE }]),
    nama: 'Ani',
    rekening: ['Bank BSI 1', 'a.n. X'],
  });
  assert.doesNotMatch(r.customerText, /Diskon partai|@Rp/);
  assert.match(r.customerText, /1 x Thobe Mint Jiharkah \(kain B-01\), size S\nRp359\.000/);
  assert.match(r.customerText, /Ongkir J&T EZ \(estimasi 2-4 hari\): Rp11\.000/);
  assert.match(r.customerText, /Total: Rp370\.000/);
  assert.doesNotMatch(r.customerText, /No\. WA|Alamat:/); // data kosong tidak ditulis
});

test('nomorTampil: 62/8/0 jadi 08, kosong tetap kosong', () => {
  assert.equal(nomorTampil('6281234567890'), '081234567890');
  assert.equal(nomorTampil('81234567890'), '081234567890');
  assert.equal(nomorTampil('081234567890'), '081234567890');
  assert.equal(nomorTampil(''), '');
});

test('pengaman: pembuka baru dikenali, total berformat "Total: Rp" terbaca, pagar nominal jalan', () => {
  const partai = hitungDiskonPartai([{ kategori: 'Thobe', quantity: 20, amount: 20 * THOBE }]);
  const t = buildRekap({ lines: invoiceLines.slice(0, 1), services: [{ name: 'EZ', cost: 9000 }], diskonPartai: partai, nama: 'A', rekening: ['Bank BSI 1', 'a.n. X'] }).customerText;
  const chat = ['halo', `Biar size M-nya pas, ya.\n\n${t}`, 'sudah ya'];
  assert.ok(rekapTerakhirDiChat(chat).includes('INVOICE PESANAN SAMAQU'));
  const total = 20 * THOBE - partai.diskon + 9000;
  assert.equal(totalRekapTerakhir(chat), total);
  assert.equal(cekNominalBayar(total, total).ok, true);
  assert.equal(cekNominalBayar(total - 1, total).ok, false);
  // pembuka lama tetap dikenali
  assert.equal(totalRekapTerakhir(['Siap Ka, ini rekap pesanannya:\n\nThobe x1 - Rp359.000\nTotal Rp370.000']), 370000);
});

test('draft: diskon partai ikut payload.discount (+ promo cover bila bonus), catatan admin, eceran tetap 0', async () => {
  const kirim: any[] = [];
  const buatDeps = (products: any[], variants: any[]) => ({
    opsFetch: async (path: string, init?: any) => {
      if (path.startsWith('/api/ops/product-variants')) return { items: variants };
      if (path.startsWith('/api/ops/products')) return { items: products };
      kirim.push(JSON.parse(init.body));
      return { ok: true };
    },
    adminWa: '628000',
    decideBonus: async () => ({ cover: null, reason: '' }),
    rupiah: (v: unknown) => `Rp${Number(v)}`,
  });
  const products = [{ id: 'thobe-a', category: 'Thobe', price: THOBE }, { id: 'cover-hanger', category: 'Cover & Hanger', price: 35000 }];
  const args = (qty: number) => ({
    nomor: '081234567890', inbox_id: 'i1', nama: 'Budi', alamat: 'Jl. A 1', kecamatan: 'Ciracas', kota: 'Jakarta Timur', provinsi: 'DKI Jakarta', kode_pos: '13730',
    ongkir: 0, kurir: 'J&T EZ', items: [{ product_id: 'thobe-a', size: 'M', quantity: qty }, { product_id: 'cover-hanger', color: 'Cover Thobe + Hanger', size: 'ALL SIZE', quantity: 1 }],
  });
  const hasil = await saveDraft(args(20), '6281234567890', null, buatDeps(products, []) as any);
  assert.equal(hasil.result, 'saved');
  const p = kirim[0].payload;
  assert.equal(p.discount, Math.round(0.15 * 20 * THOBE)); // cover berbayar tidak ikut dasar diskon
  assert.match(p.notes, /Diskon partai 15% \(20 pcs\)/);
  assert.equal(p.items.find((i: any) => i.product_id === 'cover-hanger').cover_berbayar, true);

  const ecer = await saveDraft(args(19), '6281234567890', null, buatDeps(products, []) as any);
  assert.equal(ecer.result, 'saved');
  assert.equal(kirim[1].payload.discount, 0);
  assert.doesNotMatch(kirim[1].payload.notes, /partai/i);

  // bonus cover + partai: dijumlah (server memakai MAX, bukan jumlah)
  const deps = { ...buatDeps(products, []), decideBonus: async () => ({ cover: 'Cover Thobe + Hanger', reason: 'baru' }) };
  await saveDraft(args(100), '6281234567890', null, deps as any);
  assert.equal(kirim[2].payload.discount, Math.round(0.25 * 100 * THOBE) + 35000);

  // gagal membaca produk: tanpa diskon + catatan untuk admin, draft tetap tersimpan
  const rusak = { ...buatDeps(products, []), opsFetch: async (path: string, init?: any) => { if (init?.body) { kirim.push(JSON.parse(init.body)); return { ok: true }; } throw new Error('jaringan'); } };
  const gagal = await saveDraft(args(20), '6281234567890', null, rusak as any);
  assert.equal(gagal.result, 'saved');
  assert.equal(kirim[3].payload.discount, 0);
  assert.match(kirim[3].payload.notes, /Diskon partai tidak terbaca otomatis/);
});

test('catatanPartai: kosong tanpa diskon', () => {
  assert.equal(catatanPartai({ pcs: 5, persen: 0, diskon: 0 }), '');
  assert.equal(catatanPartai({ pcs: 20, persen: 15, diskon: 1077000 }), 'Diskon partai 15% (20 pcs): -Rp1.077.000');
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
