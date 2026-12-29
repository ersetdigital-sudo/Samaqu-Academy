/**
 * Uji akurasi stok bot WA (kasus nyata chat customer, 20 Des 2026).
 * Jalankan: npx tsx scripts/test-akurasi-stok.mts
 */
import assert from 'node:assert/strict';

(globalThis as unknown as { Deno: unknown }).Deno = { env: { get: () => undefined } };

const { buildProductText, buildAcademyPhotoMap, buildAcademyProductMap } = await import('../supabase/functions/_shared/wa/tools-core.mjs');
const { executeTool } = await import('../supabase/functions/wa-agent/tools.ts');
const { ringkasPilihan } = await import('../supabase/functions/wa-agent/pilihan-customer.ts');

const SERIES = ['Jiharkah', 'Imron', 'Bayati', 'Nahawand', 'Karim', 'Imalah'];
const KERAH_BULAT = ['Jiharkah', 'Imron', 'Bayati'];
type Stok = Record<string, number>;
const produk: any[] = [];
const varian: any[] = [];
const tambah = (id: string, name: string, series: string, kain: string, stok: Stok) => {
  produk.push({ id, name, series, category: 'Thobe', price: 359000, is_published: true, jenis_kain: { name: kain }, colors: 'default' });
  varian.push({ product_id: id, color: 'default', stock_efektif: stok, weights: { M: 1100 } });
};
for (const s of SERIES) {
  const bulat = KERAH_BULAT.includes(s);
  const id = (w: string, k = '') => `thobe-${w}${k}-${s.toLowerCase()}`;
  // Superblack B-01 (stok nyata 20 Des): kerah bulat M 10; kerah kemeja M 0
  tambah(id('superblack'), 'Thobe Superblack', s, 'B-01', bulat ? { XXL: 0, L: 0, XS: 16, M: 10, XL: 0, S: 16 } : { XL: 0, S: 9, M: 0, L: 0, XS: 13, XXL: 0 });
  // Superblack C-01: M 4 di semua series (INI baris yang dulu terbaca salah)
  tambah(id('superblack', '-c-01'), 'Thobe Superblack C-01', s, 'C-01', { XS: 2, S: bulat ? 3 : 0, M: 4, L: 1, XL: 0 });
  // Broken White B-01
  const bw: Record<string, Stok> = {
    Jiharkah: { XS: 6 }, Imron: { XS: 6 }, Bayati: { XS: 6 }, Nahawand: { XS: 2, M: 0, S: 0 }, Karim: { S: 1, XS: 2, M: 0 }, Imalah: { XS: 2, S: 0, M: 0 },
  };
  tambah(id('broken-white'), 'Thobe Broken White', s, 'B-01', { M: 0, L: 0, XL: 0, XXL: 0, S: 0, ...bw[s] });
}
const varianJson = { items: varian };
const produkJson = { items: produk };

const cari = (opts: { cari?: string; kain?: string; photos?: Map<string, string>; academy?: Map<string, unknown> }, ctxRows?: any[]) =>
  buildProductText({
    produkJson, varianJson, cari: opts.cari, kategori: 'Thobe', kain: opts.kain, limit: 20,
    academyPhotos: opts.photos, academyVideos: new Map(), academyProducts: opts.academy, onRows: (r: any[]) => ctxRows?.push(...r),
  }) as string;

const NOMOR = '628111111111';
const kirim = (pesan: string, rows: any[], pilihan?: any) =>
  executeTool('kirim_wa', JSON.stringify({ nomor: NOMOR, pesan }), {
    dry: true, senders: new Map(), handled: new Set(), outbox: [] as any[], stokRows: rows, pilihan,
  } as any);

let lulus = 0;
const cek = async (nama: string, fn: () => Promise<void> | void) => {
  try { await fn(); lulus += 1; console.log(`  ok  ${nama}`); } catch (e) { console.error(`GAGAL ${nama}\n      ${(e as Error).message}`); process.exitCode = 1; }
};

const rowsSB: any[] = []; cari({ cari: 'Superblack' }, rowsSB);
const rowsBW: any[] = []; cari({ cari: 'Broken White' }, rowsBW);

// ── lima tes regresi dari tugas ──
await cek('Superblack Nahawand size M (B-01) -> ditolak, bukan "masih ada"', async () => {
  const r = await kirim('Siap Ka, Superblack Nahawand B-01 size M masih ada.', rowsSB, { warna: ['Superblack'], kain: ['B-01'], series: [] });
  assert.equal(r.isError, true); assert.match(r.text, /CEK STOK/); assert.match(r.text, /KOSONG/);
});
await cek('Superblack Nahawand size M tanpa menyebut kain -> ditolak karena B-01 dan C-01 bercampur', async () => {
  const r = await kirim('Superblack Nahawand size M masih ada Ka.', rowsSB, undefined);
  assert.equal(r.isError, true); assert.match(r.text, /B-01 dan C-01|C-01 dan B-01/);
});
await cek('Jiharkah M (B-01) masih ada -> lolos (alternatif yang benar)', async () => {
  const r = await kirim('Superblack B-01 size M masih ada di Jiharkah, Imron, dan Bayati.', rowsSB, { warna: ['Superblack'], kain: ['B-01'], series: [] });
  assert.equal(r.isError, undefined);
});
await cek('pindah series: hasil cari hanya Jiharkah, klaim Nahawand -> ditolak (harus cari ulang)', async () => {
  const rows: any[] = []; cari({ cari: 'Superblack Jiharkah', kain: 'B-01' }, rows);
  const r = await kirim('Superblack Nahawand B-01 size XS masih ada Ka.', rows, { warna: ['Superblack'], kain: ['B-01'], series: ['Nahawand'] });
  assert.equal(r.isError, true); assert.match(r.text, /tidak ada di hasil cari_produk/);
});
await cek('tanpa data cari_produk sama sekali -> ditolak (harus cari dulu)', async () => {
  const r = await kirim('Superblack B-01 size M masih ada Ka.', [], { warna: ['Superblack'], kain: ['B-01'], series: [] });
  assert.equal(r.isError, true); assert.match(r.text, /Belum ada hasil cari_produk/);
});
await cek('Broken White size S: Karim saja yang boleh; "Karim dan Imalah" ditolak', async () => {
  const salah = await kirim('Broken White B-01 size S masih ada di Karim dan Imalah.', rowsBW, { warna: ['Broken White'], kain: ['B-01'], series: [] });
  assert.equal(salah.isError, true); assert.match(salah.text, /Imalah/);
  const benar = await kirim('Broken White B-01 size S masih ada di Karim.', rowsBW, { warna: ['Broken White'], kain: ['B-01'], series: [] });
  assert.equal(benar.isError, undefined);
});
await cek('Broken White Nahawand XS (stok 2) -> "masih ada, tinggal sedikit" lolos', async () => {
  const r = await kirim('Broken White Nahawand B-01 size XS masih ada Ka, tinggal sedikit.', rowsBW, { warna: ['Broken White'], kain: ['B-01'], series: [] });
  assert.equal(r.isError, undefined);
});
await cek('Superblack B-01 size L -> kosong di semua series, klaim ditolak', async () => {
  const r = await kirim('Superblack B-01 size L masih ada Ka.', rowsSB, { warna: ['Superblack'], kain: ['B-01'], series: [] });
  assert.equal(r.isError, true); assert.match(r.text, /KOSONG di semua series|kosong di semua series/);
});
await cek('kalimat "habis" yang sudah menawarkan pre-order tidak dihukum', async () => {
  const r = await kirim('Superblack B-01 size L sudah habis Ka, tapi bisa pre-order. Yang masih ada size M di Jiharkah.', rowsSB, { warna: ['Superblack'], kain: ['B-01'], series: [] });
  assert.equal(r.isError, undefined);
});

// ── pilihan customer (konteks) ──
await cek('pilihan: "B01 yg putih", "Hitamnya", "Xs yg putih" -> warna terbaru Broken White, kain B-01', () => {
  const p = ringkasPilihan(['Pesen B01 yg putih', 'S sama ss', 'Hitamnya ada ga', 'Xs yg putih kk', 'Kode B01']);
  assert.deepEqual(p.warna, ['Superblack', 'Broken White']); assert.deepEqual(p.kain, ['B-01']);
});
await cek('pilihan: huruf O salah ketik "CO1" dibaca C-01', () => assert.deepEqual(ringkasPilihan(['dia pesen CO1']).kain, ['C-01']));

// ── format output cari_produk ──
await cek('output: ukuran urut XS..XXL, ada "ADA:", tanpa berat, kain C-01 diberi sifat lebih tipis', () => {
  const t = cari({ cari: 'Superblack', kain: 'C-01' });
  assert.match(t, /XS 2 · S 3 · M 4 · L 1 · XL 0 => ADA: XS, S, M, L/);
  assert.doesNotMatch(t, /\d+g\b/);
  assert.match(t, /kain C-01 \(lebih tipis dan ringan dibanding B-01\)/);
});
await cek('output: pencarian campur B-01 + C-01 memuat PERHATIAN; filter kain B-01 menghapusnya', () => {
  assert.match(cari({ cari: 'Superblack' }), /PERHATIAN: hasil ini memuat kain B-01 dan C-01/);
  const b = cari({ cari: 'Superblack', kain: 'B-01' });
  assert.doesNotMatch(b, /PERHATIAN/); assert.doesNotMatch(b, /Superblack C-01/);
});
await cek('output: info Academy hanya dari entri yang cocok (nama + series + kain), bukan satu series dipakai semua', () => {
  const academy = buildAcademyProductMap([{ data: { name: 'Thobe Cinnamon C-01', series: 'Jiharkah', fabric: 'C-01', category: 'Thobe', customerPitch: 'warna Cinnamon series Jiharkah dengan kain C-01.' } }]);
  const t = cari({ cari: 'Superblack Jiharkah', academy });
  assert.doesNotMatch(t, /Cinnamon/);
});
await cek('output: foto entri Academy kain C-01 tidak dipasang ke produk B-01', () => {
  const foto = buildAcademyPhotoMap([{ data: { name: 'Thobe Superblack C-01', series: 'Jiharkah', fabric: 'C-01', category: 'Thobe', colors: 'Superblack', image: 'https://x/foto-c01.jpg' } }]);
  const b = cari({ cari: 'Superblack Jiharkah', kain: 'B-01', photos: foto });
  assert.doesNotMatch(b, /foto-c01/);
  const c = cari({ cari: 'Superblack Jiharkah', kain: 'C-01', photos: foto });
  assert.match(c, /foto-c01/);
});

// ── catatan kain C-01 (lebih tipis dari B-01) ──
const kirimC01 = (pesan: string, chatLines: string[] = [], url?: string, tambah = {}) => {
  const c: any = { dry: true, senders: new Map(), handled: new Set(), outbox: [] as any[], chatLines, ...tambah };
  return executeTool('kirim_wa', JSON.stringify({ nomor: NOMOR, pesan, ...(url ? { url } : {}) }), c).then((r) => ({ r, c }));
};
await cek('C-01 ditawarkan: kalimat "lebih tipis dari B-01" disisipkan sebelum pertanyaan penutup, singkat', async () => {
  const { r, c } = await kirimC01('Kalau mau yang ringan buat harian, Maroon Imron kain C-01 paling dekat dengan warna tadi Ka.\n\nMau ambil yang mana?');
  assert.equal(r.isError, undefined);
  assert.equal(c.outbox[0].pesan, 'Kalau mau yang ringan buat harian, Maroon Imron kain C-01 paling dekat dengan warna tadi Ka.\n\nKain C-01 ini lebih tipis dari B-01 ya Ka.\n\nMau ambil yang mana?');
});
await cek('catatan C-01 hanya sekali per chat (riwayat sudah memuatnya)', async () => {
  const { c } = await kirimC01('Maroon Imron kain C-01 ada Ka.', ['Kain C-01 ini lebih tipis dari B-01 ya Ka.']);
  assert.equal(c.outbox[0].pesan, 'Maroon Imron kain C-01 ada Ka.');
});
await cek('tidak ditambah kalau pesan sudah menyebut tipis, invoice, atau caption foto', async () => {
  const a = await kirimC01('C-01 sedikit lebih tipis dari B-01 Ka.'); assert.equal(a.c.outbox[0].pesan, 'C-01 sedikit lebih tipis dari B-01 Ka.');
  const teksInvoice = 'INVOICE PESANAN SAMAQU\n\n1 x Thobe Maroon C-01 Imron\nRp299.000'; const b = await kirimC01(teksInvoice, [], undefined, { rekapWarned: new Set(['invoice-tanpa-rekap']) }); assert.doesNotMatch(b.c.outbox[0].pesan, /lebih tipis/);
  const f = await kirimC01('Maroon Imron kain C-01', [], 'https://samaqu-media.samaqu.workers.dev/katalog/thobe/thobe-maroon-c-01-imron/02_semua_foto.png'); assert.doesNotMatch(f.c.outbox[0]?.pesan ?? '', /lebih tipis/);
});
await cek('pesan tanpa kain C-01 tidak berubah', async () => {
  const { c } = await kirimC01('Superblack B-01 size M ada Ka.\n\nMau ambil?'); assert.equal(c.outbox[0].pesan, 'Superblack B-01 size M ada Ka.\n\nMau ambil?');
});

// ── foto kain + rentang harga (chat "Bahannya apa kak?") ──
await cek('foto Kain C-01 diberi caption "Kain A-02" -> ditolak; caption "Kain C-01" lolos', async () => {
  const FOTO_C01 = 'https://res.cloudinary.com/x/image/upload/WhatsApp_Image_C01.jpg';
  const mk = () => ({ dry: true, senders: new Map(), handled: new Set(), outbox: [] as any[], fotoKain: new Map([[FOTO_C01, 'C-01']]) }) as any;
  const salah = await executeTool('kirim_wa', JSON.stringify({ nomor: NOMOR, pesan: 'Kain A-02, polyester premium, sedikit lebih tipis dari B-01', url: FOTO_C01 }), mk());
  assert.equal(salah.isError, true); assert.match(salah.text, /foto Kain C-01/);
  const benar = await executeTool('kirim_wa', JSON.stringify({ nomor: NOMOR, pesan: 'Kain C-01, polyester, lebih tipis dari B-01', url: FOTO_C01 }), mk());
  assert.notEqual(benar.isError, true);
});
await cek('rentang harga: limit kecil tetap memuat rentang SEMUA produk (C-01 Rp284.000 ikut)', () => {
  const items = [
    { id: 'a', name: 'Thobe Latte', series: 'Imron', category: 'Thobe', price: 374000, is_published: true, jenis_kain: { name: 'B-01' } },
    { id: 'b', name: 'Thobe Deep Maroon', series: 'Imron', category: 'Thobe', price: 414000, is_published: true, jenis_kain: { name: 'B-02' } },
    { id: 'c', name: 'Thobe Navy C-01', series: 'Jiharkah', category: 'Thobe', price: 284000, is_published: true, jenis_kain: { name: 'C-01' } },
  ];
  const t = buildProductText({ produkJson: { items }, varianJson: { items: [] }, kategori: 'Thobe', limit: 2 });
  assert.match(t, /RENTANG HARGA dari SEMUA 3 produk/); assert.match(t, /Thobe Rp284\.000 - Rp414\.000/);
  const lengkap = buildProductText({ produkJson: { items }, varianJson: { items: [] }, kategori: 'Thobe', limit: 5 });
  assert.doesNotMatch(lengkap, /RENTANG HARGA/);
});

// ── Pre-Order: invoice, penanda, penjaga, teruskan admin ──
const { buildRekap } = await import('../supabase/functions/wa-agent/rekap-format.ts');
const REKENING = ['Bank TEST 0000000000', 'a.n. Pemilik Contoh'];
const garisPO = { label: 'Thobe Broken White Jiharkah (kain B-01) L', quantity: 1, amount: 359000, produk: 'Thobe Broken White Jiharkah (kain B-01)', size: 'L', unit: 359000, preorder: true };
const ez = { name: 'EZ', cost: 9000, etd: '2-4', payCost: 0, discount: 9000, promoLabel: 'Promo' };
await cek('invoice Pre-Order persis format yang disetujui (lunas di awal, estimasi 21 hari, tidak bisa dibatalkan)', () => {
  const r = buildRekap({ lines: [garisPO], services: [ez], chosenService: 'EZ', bonus: null, nama: 'Budi Contoh', nomor: '6281200000000', alamat: 'Jl. Contoh No. 1, Kel. Satu, Kec. Dua, Kota Tiga, Provinsi Empat', rekening: REKENING });
  assert.equal(r.final, true);
  assert.equal(r.customerText, [
    'Ini rinciannya ya Ka:', 'INVOICE PESANAN PRE-ORDER SAMAQU',
    'Nama: Budi Contoh\nNo. WA: 081200000000\nAlamat: Jl. Contoh No. 1, Kel. Satu, Kec. Dua, Kota Tiga, Provinsi Empat',
    'Pesanan:\n1 x Thobe Broken White Jiharkah (kain B-01), size L (Pre-Order)\nRp359.000',
    'Ongkir J&T EZ (estimasi 2-4 hari): ~Rp9.000~ Gratis', 'Total: Rp359.000',
    'Estimasi proses: 21 hari, dihitung dari pembayaran masuk sampai barang dikirim.',
    'Pembayaran lunas di awal via transfer:\nBank TEST 0000000000\na.n. Pemilik Contoh',
    'Pesanan pre-order tidak bisa dibatalkan ya Ka.', 'Kalau sudah transfer, kirim bukti transfernya di sini ya.',
  ].join('\n\n'));
});
await cek('Pre-Order + potong panjang: estimasi 28 hari (isian potong_panjang atau barang jasa); tanpa PO tidak ada estimasi', () => {
  const potongPanjang = { label: 'jadi 135 cm', amount: 35000 };
  const jasa = { label: 'Jasa Potong Panjang', quantity: 1, amount: 35000, produk: 'Jasa Potong Panjang', unit: 35000 };
  const dasar = { services: [ez], chosenService: 'EZ', rekening: REKENING };
  for (const input of [{ ...dasar, lines: [garisPO], potongPanjang }, { ...dasar, lines: [garisPO, jasa] }]) {
    const t = buildRekap(input).customerText;
    assert.match(t, /\n\nEstimasi proses: sekitar 28 hari \(pre-order 21 hari \+ potong panjang 7 hari\), dihitung dari pembayaran masuk sampai barang dikirim\.\n\n/);
    assert.equal(t.match(/Estimasi proses/g)?.length, 1);
  }
  assert.doesNotMatch(buildRekap({ ...dasar, lines: [{ ...garisPO, preorder: undefined }], potongPanjang }).customerText, /Estimasi proses|28 hari/);
});
await cek('invoice reguler tidak berubah (tanpa kata Pre-Order, tanpa DP)', () => {
  const r = buildRekap({ lines: [{ ...garisPO, preorder: undefined }], services: [ez], chosenService: 'EZ', rekening: REKENING });
  assert.match(r.customerText, /^Ini rinciannya ya Ka:\n\nINVOICE PESANAN SAMAQU\n/);
  assert.doesNotMatch(r.customerText, /Pre-Order|DP 50%|21 hari/);
});
await cek('invoice campuran (ready + PO): hanya baris PO bertanda, dibayar penuh dari total semua barang + ongkir', () => {
  const ready = { label: 'Thobe Navy Jiharkah M', quantity: 1, amount: 359000, produk: 'Thobe Navy Jiharkah (kain B-01)', size: 'M', unit: 359000 };
  const r = buildRekap({ lines: [ready, garisPO], services: [{ name: 'EZ', cost: 10000, etd: '2-4' }], chosenService: 'EZ', rekening: REKENING });
  assert.match(r.customerText, /size M\nRp359\.000/); assert.match(r.customerText, /size L \(Pre-Order\)/);
  assert.match(r.customerText, /Total: Rp728\.000/); assert.doesNotMatch(r.customerText, /\bDP\b|Sisa/);
});
await cek('cari_produk menandai PRE-ORDER: BISA untuk ukuran habis (Superblack B-01), tidak untuk C-01', () => {
  const t = cari({ cari: 'Superblack Jiharkah' });
  const b01 = t.split('•').find((x) => x.includes('Thobe Superblack (Jiharkah)')) || '';
  const c01 = t.split('•').find((x) => x.includes('Thobe Superblack C-01 (Jiharkah)')) || '';
  assert.match(b01, /PRE-ORDER: BISA untuk ukuran yang habis \(L, XL, XXL\)/);
  assert.doesNotMatch(c01, /PRE-ORDER/);
});
const poCtx = { warna: ['Superblack', 'Broken White'], kain: ['B-01'], series: [] };
await cek('"pre-order belum bisa" untuk warna yang boleh PO -> ditolak', async () => {
  const r = await kirim('Untuk Jiharkah kain B-01 size L memang lagi kosong semua Ka, dan pre-order belum bisa saya buka sekarang.', rowsSB, poCtx);
  assert.equal(r.isError, true); assert.match(r.text, /Pre-Order BISA/);
});
await cek('warna boleh PO kosong di ukuran diminta tapi tidak menawarkan PO -> ditolak; dengan tawaran PO lolos', async () => {
  const salah = await kirim('Superblack Jiharkah size L lagi kosong Ka. Yang size M masih ada Ka, mau?', rowsSB, poCtx);
  assert.equal(salah.isError, true); assert.match(salah.text, /Tawarkan Pre-Order/);
  const benar = await kirim('Superblack Jiharkah size L lagi kosong Ka, tapi bisa pre-order. Prosesnya 21 hari.\n\nMau yang kerah bulat atau kerah kemeja Ka?', rowsSB, poCtx);
  assert.equal(benar.isError, undefined);
});
await cek('"pre-order tidak bisa dibatalkan" bukan klaim PO tidak tersedia -> lolos', async () => {
  const r = await kirim('Baik Ka, Broken White Jiharkah size L lagi kosong, jadi lewat pre-order. Prosesnya 21 hari. Pesanan pre-order tidak bisa dibatalkan ya Ka. Mau saya siapkan pre-order-nya Ka?', rowsSB, poCtx);
  assert.equal(r.isError, undefined);
});
await cek('warna yang tidak boleh PO (Navy) kosong -> tidak dipaksa PO', async () => {
  const rows = [{ id: 'n', name: 'Thobe Navy', series: 'Jiharkah', kain: 'B-01', category: 'Thobe', po: false, ada: ['M'], semua: ['M', 'L'] }];
  const r = await kirim('Navy Jiharkah size L lagi kosong Ka. Yang M masih ada.', rows, { warna: ['Navy'], kain: ['B-01'], series: [] });
  assert.equal(r.isError, undefined);
});
await cek('teruskan_admin untuk Pre-Order membawa invoice PO yang sudah dikirim ke customer', async () => {
  const invoice = 'Ini rinciannya ya Ka:\n\nINVOICE PESANAN PRE-ORDER SAMAQU\n\nNama: Budi\n\nTotal: Rp359.000';
  const c: any = { dry: true, senders: new Map(), handled: new Set(), outbox: [] as any[], chatLines: ['Mau pre-order', invoice, 'sudah transfer'] };
  await executeTool('teruskan_admin', JSON.stringify({ pesan: 'Customer mau Pre-Order Broken White Jiharkah L. Transfer kurang Rp179.500.', alasan: 'customer mau Pre-Order', nama_customer: 'Budi', nomor_customer: '6281200000000' }), c);
  assert.match(c.outbox[0].pesan, /Invoice Pre-Order yang dikirim ke customer/); assert.match(c.outbox[0].pesan, /INVOICE PESANAN PRE-ORDER SAMAQU/);
});

const { cekSeriesFotoTerakhir } = await import('../supabase/functions/wa-agent/reply-guards.ts');
const { historyText } = await import('../supabase/functions/wa-agent/history.ts');
const CAPTION_IMALAH = 'Bisa Ka, ini contoh model kerah kemeja dengan pin besi di kerahnya, series Imalah.';
await cek('guard series foto: bilang foto tadi series Imron padahal captionnya Imalah -> ditolak', async () => {
  const msg = cekSeriesFotoTerakhir('Iya Ka, yang tadi saya kirim itu contoh series Imron, kerah bulat dengan kancing diamond.', CAPTION_IMALAH);
  assert.match(String(msg), /series Imalah/); assert.match(String(msg), /Jangan bilang foto itu series Imron/);
});
await cek('guard series foto: jawaban benar, tanpa caption, atau tanpa klaim series -> lolos', async () => {
  assert.equal(cekSeriesFotoTerakhir('Bukan Ka, yang tadi saya kirim itu series Imalah, kerah kemeja dengan pin besi.', CAPTION_IMALAH), null);
  assert.equal(cekSeriesFotoTerakhir('Iya Ka, yang tadi saya kirim itu series Imron.', undefined), null);
  assert.equal(cekSeriesFotoTerakhir('Series Imron kerahnya bulat Ka.', CAPTION_IMALAH), null);
});
await cek('riwayat menandai balasan foto dan video', async () => {
  const t = historyText({ riwayat: [{ message: 'mau liat', reply_text: CAPTION_IMALAH, reply_media_url: 'https://x/y.png' }, { message: 'video?', reply_text: 'Ini videonya Ka', reply_media_url: 'https://x/v.mp4' }, { message: 'oke', reply_text: 'Siap Ka' }] });
  assert.match(t, /Kami: \[mengirim FOTO\] Bisa Ka/); assert.match(t, /Kami: \[mengirim VIDEO\] Ini videonya/); assert.match(t, /Kami: Siap Ka/);
});

// ── pencarian memuat ukuran / warna sehari-hari, dan hasil yang terpotong limit (MCP Claude, 25 Des 2026) ──
await cek('"broken white S" dan "broken white ukuran S" -> ketemu, Karim ada, Imalah tidak disebut ada', () => {
  for (const q of ['broken white S', 'Broken White ukuran s']) {
    const t = cari({ cari: q });
    assert.match(t, /^6 dari 6 produk/); assert.match(t, /UKURAN S: ADA di Thobe Broken White Karim\. Selain itu kosong\./);
    assert.match(t.split('•')[1], /\(Karim\)/); // yang punya ukuran diminta tampil duluan
  }
});
await cek('"broken white XL" -> bilang kosong, bukan "tidak ada produk"', () => {
  assert.match(cari({ cari: 'broken white xl' }), /UKURAN XL: kosong di semua produk yang cocok/);
});
await cek('"thobe hitam", "thobe putih", "superblack b01" -> ketemu', () => {
  assert.match(cari({ cari: 'thobe hitam' }), /^12 dari 12 produk/);
  assert.match(cari({ cari: 'thobe putih' }), /^6 dari 6 produk/);
  const b = cari({ cari: 'superblack b01' });
  assert.match(b, /^6 dari 6 produk/); assert.doesNotMatch(b, /C-01/);
});
await cek('total = jumlah ukuran yang tampil, termasuk stok khusus series', () => {
  const t = buildProductText({ produkJson: { items: [{ id: 'k', name: 'Thobe Broken White', series: 'Karim', category: 'Thobe', price: 1, is_published: true, stock_efektif: 12 }] }, varianJson: { items: [{ product_id: 'k', color: 'default', stock_efektif: { S: 1, L: 12 } }] }, cari: 'karim' }) as string;
  assert.match(t, /total 13/);
});
await cek('warna yang memang tidak ada tetap "Tidak ada produk yang cocok"', () => assert.equal(cari({ cari: 'thobe ungu L' }), 'Tidak ada produk yang cocok.'));
await cek('hasil terpotong: stok semua produk tetap tertulis dan ikut ke penjaga klaim; tidak terpotong = tanpa ringkasan', () => {
  const items = ['Jiharkah', 'Imron', 'Nahawand'].map((s) => ({ id: s, name: 'Thobe Latte', series: s, category: 'Thobe', price: 1, is_published: true, jenis_kain: { name: 'B-01' }, base_product_id: s === 'Imron' ? 'Jiharkah' : null }));
  items.push({ id: 'k', name: 'Kandora Latte', series: '', category: 'Kandora', price: 1, is_published: true, jenis_kain: { name: 'B-01' }, base_product_id: null });
  const v = [['Jiharkah', { M: 5, XXL: 0 }], ['Imron', { M: 5, XXL: 0 }], ['Nahawand', { M: 0, XXL: 0 }], ['k', { M: 9, XXL: 1 }]].map(([id, stok]) => ({ product_id: id, color: id === 'k' ? 'Latte' : 'default', stock_efektif: stok }));
  const rows: any[] = [];
  const bangun = (limit: number, q = 'latte') => buildProductText({ produkJson: { items }, varianJson: { items: v }, cari: q, limit, onRows: (r: any[]) => rows.push(...r) }) as string;
  const t = bangun(2);
  assert.match(t, /STOK SEMUA 4 produk/); assert.match(t, /- Thobe Latte \(Jiharkah, Imron\): M 5\n- Thobe Latte \(Nahawand\): HABIS SEMUA\n- Kandora Latte: Latte M 9 · XXL 1/);
  assert.match(t, /STOK BARENG .*: Jiharkah\/Imron\./);
  assert.deepEqual(rows.map((r) => r.id), ['Jiharkah', 'Imron', 'Nahawand', 'k']);
  assert.match(bangun(1, 'latte XXL').split('•')[1], /^ Kandora Latte/);
  assert.doesNotMatch(bangun(5), /STOK SEMUA/);
});

console.log(`${lulus} tes lulus${process.exitCode ? ', ADA YANG GAGAL' : ''}`);
