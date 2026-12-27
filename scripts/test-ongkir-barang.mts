/** Uji alat cek_ongkir + kirim_wa bot untuk kasus Kota Bima 27 Des 2026 (jaringan dipalsukan). Jalankan: npx tsx scripts/test-ongkir-barang.mts */
import assert from 'node:assert/strict';
(globalThis as any).Deno = { env: { get: (k: string) => (/URL/.test(k) ? 'https://contoh.test' : 'x') } };
const v = (id: string, nama: string, seri: string, gram: number, harga: number, stok: number) => ({ product_id: id, product_name: nama, series_name: seri, color: 'default', price: harga, stock: { XL: stok }, stock_efektif: { XL: stok }, weights: { XL: gram }, prices: { XL: harga }, product_weight: gram });
const items = [v('navy', 'Thobe Navy', 'Imalah', 1100, 374000, 1), v('brown', 'Thobe Coffee Brown', 'Jiharkah', 1300, 369000, 0), v('mint', 'Thobe Mint', 'Jiharkah', 1200, 359000, 5)];
const berat: number[] = [];
globalThis.fetch = (async (url: any, init: any) => {
  const u = String(url);
  let body: any = { access_token: 'x', expires_in: 3600, items: [] };
  if (u.includes('product-variants')) body = { items };
  if (u.includes('jnt-cost')) { const w = JSON.parse(init.body).weight; berat.push(w); body = { data: [{ service: 'EZ', cost: w <= 1300 ? 42000 : w <= 2300 ? 84000 : 126000, etd: '2-4 hari' }] }; }
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}) as any;
const { executeTool } = await import('../supabase/functions/wa-agent/tools.ts');
const ID = 'aaaaaaaa-0000-0000-0000-000000000001', NOMOR = '628111111111';
const c: any = { dry: true, senders: new Map([[ID, NOMOR]]), handled: new Set(), outbox: [] };
const ongkir = (list?: unknown) => executeTool('cek_ongkir', JSON.stringify({ kota: 'Kota Bima', kecamatan: 'Rasanae Barat', berat_gram: 5000, items: list }), c);
const kirim = (pesan: string) => executeTool('kirim_wa', JSON.stringify({ nomor: NOMOR, inbox_id: ID, pesan }), c);
const navy = { product_id: 'navy', size: 'XL', quantity: 1 }, brown = { product_id: 'brown', size: 'XL', quantity: 1 }, mint = { product_id: 'mint', size: 'XL', quantity: 1 };

const a = await ongkir([navy, brown]);
assert.equal(a.isError, true); assert.match(a.text, /Coffee Brown Jiharkah XL \(stok 0/); assert.equal(berat.length, 0, 'ongkir tidak dihitung');
assert.notEqual((await ongkir([navy, { ...brown, preorder: true }])).isError, true); assert.equal(berat.pop(), 2400);
assert.notEqual((await ongkir([navy, mint])).isError, true);
const tolak = await kirim('Ongkirnya J&T EZ Rp84.000, totalnya Rp458.000 Ka.');
assert.equal(tolak.isError, true); assert.match(tolak.text, /Thobe Mint/);
const b = await ongkir([navy]);
assert.match(b.text, /Rp42\.000/); assert.match(b.text, /Total dengan EZ: Rp416\.000/); assert.equal(berat.pop(), 1100, 'berat dari database, berat_gram model diabaikan');
assert.notEqual((await kirim('Ongkirnya J&T EZ Rp42.000, totalnya Rp416.000 Ka.')).isError, true);
const kira = await ongkir();
assert.match(kira.text, /PERKIRAAN/); assert.equal(berat.pop(), 1300);
console.log('ok ongkir barang');
