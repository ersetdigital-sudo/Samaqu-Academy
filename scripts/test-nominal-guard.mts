import assert from 'node:assert/strict';
import {
  ALASAN_NOMINAL_BEDA,
  TOLERANSI_LEBIH_BAYAR,
  catatanLebihBayar,
  cekNominalBayar,
  totalRekapTerakhir,
} from '../supabase/functions/wa-agent/nominal-guard.ts';

const rekap = (total: string) =>
  `Siap Ka, ini rekap pesanannya:\n\nThobe Mint Jiharkah (kain B-01) S x1 - Rp359.000\nCover & Hanger ALL SIZE x1 - Rp35.000\nOngkir J&T EZ (Reguler) (2-4 hari) Rp28.200\nTotal ${total}\n\nDikirim ke Andi, Makassar.\n\nSudah benar semua Ka?`;

// total dibaca dari rekap TERAKHIR
assert.equal(totalRekapTerakhir(['halo', rekap('Rp422.200')]), 422200);
assert.equal(totalRekapTerakhir([rekap('Rp412.600'), 'ok', rekap('Rp422.200'), 'iya']), 422200);
assert.equal(totalRekapTerakhir(['halo', 'transfer ya']), null); // tanpa rekap = fail-open
assert.equal(totalRekapTerakhir(['Siap Ka, ini rekap pesanannya:\nTotal belum ada']), null);
assert.equal(totalRekapTerakhir(undefined), null);

// batas satu konstanta
assert.equal(TOLERANSI_LEBIH_BAYAR, 1000);

// pas = closing biasa
assert.deepEqual(cekNominalBayar(422200, 422200), { ok: true, nominal: 422200, lebihBayar: 0 });
// lebih sampai batas = dicatat dengan nominal TOTAL TAGIHAN + selisih
assert.deepEqual(cekNominalBayar(422500, 422200), { ok: true, nominal: 422200, lebihBayar: 300 });
assert.deepEqual(cekNominalBayar(423200, 422200), { ok: true, nominal: 422200, lebihBayar: 1000 });
// lebih di atas batas = ditolak, suruh eskalasi
const atas = cekNominalBayar(423201, 422200);
assert.equal(atas.ok, false);
if (!atas.ok) assert.match(atas.text, new RegExp(`teruskan_admin.*${ALASAN_NOMINAL_BEDA}`, 's'));
// kurang berapa pun = ditolak
for (const kurang of [422199, 422000, 100000]) assert.equal(cekNominalBayar(kurang, 422200).ok, false);
const k = cekNominalBayar(422199, 422200);
if (!k.ok) assert.match(k.text, /KURANG Rp1 /);
// biaya admin bank ikut terbaca (kasus 19 Des 2026: tagihan 328.400, Nominal 329.000, Total Transaksi 331.500)
assert.deepEqual(cekNominalBayar(331500, 328400), { ok: true, nominal: 328400, lebihBayar: 600, biayaAdmin: 2500 });
assert.deepEqual(cekNominalBayar(330900, 328400), { ok: true, nominal: 328400, lebihBayar: 0, biayaAdmin: 2500 });
assert.deepEqual(cekNominalBayar(334900, 328400), { ok: true, nominal: 328400, lebihBayar: 0, biayaAdmin: 6500 });
// biaya admin tidak menutup kurang bayar maupun lebih bayar besar
assert.equal(cekNominalBayar(332000, 328400).ok, false); // 3.600 - 2.500 = 1.100 > batas
assert.equal(cekNominalBayar(330000, 328400).ok, false); // 1.600 bukan biaya admin yang dikenal dan di atas batas
assert.equal(cekNominalBayar(327000, 328400).ok, false); // kurang bayar tetap ditolak
assert.match(catatanLebihBayar(600, 331500, 328400, 2500), /biaya admin bank Rp2\.500/);
// total tagihan tidak diketahui = tidak menolak (fail-open), nominal apa adanya
assert.deepEqual(cekNominalBayar(422500, null), { ok: true, nominal: 422500, lebihBayar: 0 });
// batas bisa diganti lewat argumen
assert.equal(cekNominalBayar(423000, 422200, 500).ok, false);

// catatan untuk admin: ASCII saja
const catatan = catatanLebihBayar(300, 422500, 422200);
assert.match(catatan, /lebih bayar Rp300.*transfer Rp422\.500.*tagihan Rp422\.200.*refund/);
assert.doesNotMatch(catatan, /[^\x20-\x7E]/);

// integrasi runClosing (dependensi palsu, tanpa database): pagar jalan sebelum ada yang ditulis
(globalThis as any).Deno ??= { env: { get: () => undefined } }; // closing.ts -> cover-stock.ts membaca Deno.env saat dimuat
const { runClosing } = await import('../supabase/functions/wa-agent/closing.ts');
const deps = {
  opsFetch: async (path: string) => (path.includes('product-variants') ? { items: [] } : { items: [{ id: 'thobe-mint-jiharkah' }, { id: 'cover-hanger' }] }),
  adminWa: '628000',
  decideBonus: async () => ({ cover: null, reason: '' }),
  rupiah: (v: unknown) => `Rp${Number(v)}`,
};
const args = (nominal: number) => ({
  nomor: '081242221567', nominal, inbox_id: 'x1', nama: 'Andi', alamat: 'Jl. A 1', kecamatan: 'Makassar', kota: 'Makassar',
  provinsi: 'Sulawesi Selatan', kode_pos: '90144', pesanan: 'Thobe S x1 - Rp359.000',
  items: [{ product_id: 'thobe-mint-jiharkah', color: 'default', size: 'S', quantity: 1 }],
});
const ctx = { dry: false, chatLines: ['halo', rekap('Rp422.200')] }; // tanpa service: lolos pagar = berhenti di "Database Academy tidak tersedia"
const tolak = await runClosing(args(427200), ctx, deps);
assert.equal(tolak.isError, true);
assert.match(tolak.text, /LEBIH Rp5\.000.*teruskan_admin/s);
const kurang = await runClosing(args(400000), ctx, deps);
assert.match(kurang.text, /KURANG/);
for (const lolos of [422200, 422500, 423200]) {
  const hasil = await runClosing(args(lolos), ctx, deps);
  assert.equal(hasil.text, 'Database Academy tidak tersedia.', `nominal ${lolos} harus lolos pagar`);
}
const tanpaRekap = await runClosing(args(999999), { dry: false, chatLines: ['halo'] }, deps);
assert.equal(tanpaRekap.text, 'Database Academy tidak tersedia.'); // tanpa rekap = fail-open

console.log('nominal-guard OK');
