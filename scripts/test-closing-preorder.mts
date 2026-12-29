/** Bot mencatat Pre-Order lunas sebagai draft Perlu Review. Jalankan: npx tsx scripts/test-closing-preorder.mts (tanpa jaringan). */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
(globalThis as any).Deno ??= { env: { get: () => undefined } };
const { runClosing } = await import('../supabase/functions/wa-agent/closing.ts');

const products = [
  { id: 'bw', name: 'Thobe Broken White', series: 'Jiharkah', category: 'Thobe', kain: 'B-01', price: 359000 },
  { id: 'jasa-potong-panjang', name: 'Jasa Potong Panjang', series: '', category: 'Jasa', price: 35000 },
  { id: 'navy', name: 'Thobe Navy', series: 'Jiharkah', category: 'Thobe', kain: 'B-01', price: 359000 },
];
const variants = [
  { product_id: 'bw', color: 'default', stock_efektif: { M: 0, L: 5 } },
  { product_id: 'navy', color: 'default', stock_efektif: { M: 3, XL: 0 } },
  { product_id: 'jasa-potong-panjang', color: 'Jasa', service: true, stock: { JASA: 0 }, stock_efektif: { JASA: 0 } },
];
const service = {
  from: () => {
    const q: any = { data: [], error: null, maybeSingle: async () => ({ data: null, error: null }) };
    for (const k of ['select', 'eq', 'gte', 'limit', 'insert', 'update']) q[k] = () => q;
    return q;
  },
};
const PO = 'Ini rinciannya ya Ka:\n\nINVOICE PESANAN PRE-ORDER SAMAQU\n\nTotal: Rp368.000';
const BIASA = 'Ini rinciannya ya Ka:\n\nINVOICE PESANAN SAMAQU\n\nTotal: Rp368.000';
const bw = { product_id: 'bw', color: 'default', size: 'M', quantity: 1 };
async function jalan(items: any[], nominal: number, invoice: string, katalogMati = false, tambahan: Record<string, unknown> = {}) {
  let draft: any = null; let wa = ''; let panggilProduk = 0;
  const opsFetch = async (path: string, init?: any) => {
    if (path === '/api/ops/products') { panggilProduk += 1; if (katalogMati) throw new Error('mati'); return { items: products }; }
    if (path === '/api/ops/product-variants') return { items: variants };
    if (path === '/api/ops/perlu-review') { draft = JSON.parse(init.body).payload; return {}; }
    if (path === '/api/ops/wa-inbox') wa = JSON.parse(init.body).message;
    return {};
  };
  const hasil = await runClosing({
    nomor: '081200000000', nominal, inbox_id: 'x1', nama: 'Budi', alamat: 'Jl. A 1', kecamatan: 'Dua', kota: 'Tiga', provinsi: 'Empat',
    kode_pos: '16434', pesanan: 'Thobe M x1 - Rp359.000', kurir: 'J&T EZ', ongkir: 9000, items, ...tambahan,
  }, { dry: false, service, chatLines: [invoice] }, { opsFetch, adminWa: '0800', decideBonus: async () => ({ cover: null, reason: '' }), rupiah: (v) => `Rp${v}` });
  return { hasil, draft, wa };
}

const lunas = await jalan([{ ...bw, preorder: true }], 368000, PO);
assert.equal(lunas.hasil.isError, undefined, lunas.hasil.text);
assert.match(lunas.hasil.text, /PRE-ORDER.*21 hari/s);
assert.match(lunas.wa, /^Closing PRE-ORDER baru dari AI, draft sudah masuk/);
assert.equal(lunas.draft.is_preorder, true);
assert.equal(lunas.draft.preorder_nominal, 368000);
assert.match(lunas.draft.preorder_deadline, /^\d{4}-\d\d-\d\d$/);
assert.equal(lunas.draft.items[0].is_preorder_item, true);
assert.ok(!('preorder_dp' in lunas.draft));

// Potong panjang menambah 7 hari di luar 21 hari: dari isian, dari barang jasa, atau dari invoice terakhir di chat.
assert.doesNotMatch(lunas.hasil.text, /28 hari/);
const PO28 = PO.replace('Total:', 'Estimasi proses: sekitar 28 hari (pre-order 21 hari + potong panjang 7 hari), dihitung dari pembayaran masuk sampai barang dikirim.\n\nTotal:');
const jasa = { product_id: 'jasa-potong-panjang', color: 'Jasa', size: '', quantity: 1 };
for (const [items, invoice, tambahan] of [[[bw], PO, { potong_panjang: 'jadi 135 cm' }], [[bw, jasa], PO, {}], [[bw], PO28, {}]] as const) {
  const r = await jalan([...items], 368000, invoice, false, tambahan);
  assert.equal(r.hasil.isError, undefined, r.hasil.text);
  assert.match(r.hasil.text, /estimasinya sekitar 28 hari sudah termasuk potong panjang\. Nanti saya kabari/);
}

// Model lupa menandai: invoice Pre-Order di chat sudah cukup. Tanpa keduanya, barang kosong tetap ditolak.
assert.equal((await jalan([bw], 368000, PO)).draft?.is_preorder, true);
const kosong = await jalan([bw], 368000, BIASA);
assert.equal(kosong.hasil.isError, true); assert.match(kosong.hasil.text, /Stok tidak cukup/); assert.equal(kosong.draft, null);

// Transfer setengah (invoice DP lama) = tidak dicatat, dioper ke admin.
const dp = await jalan([{ ...bw, preorder: true }], 184000, PO);
assert.equal(dp.hasil.isError, true); assert.match(dp.hasil.text, /KURANG.*teruskan_admin/s); assert.equal(dp.draft, null);

// Warna yang tidak boleh PO ditolak walau ditandai; katalog mati = ditolak juga.
assert.equal((await jalan([{ product_id: 'navy', color: 'default', size: 'XL', quantity: 1, preorder: true }], 368000, PO)).draft, null);
assert.equal((await jalan([{ ...bw, preorder: true }], 368000, PO, true)).draft, null);

// Campur ready + PO: hanya barang kosong yang bertanda, walau model menandai semuanya.
const campur = await jalan([{ ...bw, preorder: true }, { product_id: 'navy', color: 'default', size: 'M', quantity: 1, preorder: true }], 368000, PO);
assert.deepEqual(campur.draft.items.map((i: any) => i.is_preorder_item === true), [true, false]);

// Pesanan biasa tidak berubah, juga kalau stok PO ternyata sudah datang.
for (const items of [[{ product_id: 'navy', color: 'default', size: 'M', quantity: 1 }], [{ ...bw, size: 'L', preorder: true }]]) {
  const biasa = await jalan(items, 368000, items[0].product_id === 'bw' ? PO : BIASA);
  assert.ok(biasa.draft && !('is_preorder' in biasa.draft) && !('is_preorder_item' in biasa.draft.items[0]));
  assert.match(biasa.wa, /^Closing baru dari AI/); assert.doesNotMatch(biasa.hasil.text, /PRE-ORDER/);
}
if (process.env.DUMP) writeFileSync(process.env.DUMP, JSON.stringify([lunas.draft, campur.draft]));
console.log('closing pre-order OK');
