/** Kecamatan dari customer ternyata kelurahan (Icha, 1 Jan 2027): alat memberi daftar yang benar, bukan menyuruh oper. npx tsx scripts/test-kecamatan-salah.mts */
import assert from 'node:assert/strict';
(globalThis as any).Deno = { env: { get: (k: string) => (/URL/.test(k) ? 'https://contoh.test' : 'x') } };
const V = { product_id: 'indigo', product_name: 'Thobe Grey Indigo', series_name: 'Jiharkah', color: 'default', price: 359000, stock: { XL: 3 }, stock_efektif: { XL: 3 }, weights: { XL: 1200 }, prices: { XL: 359000 }, product_weight: 1200 };
const P = { id: 'indigo', name: 'Thobe Grey Indigo', series: 'Jiharkah', category: 'Thobe', price: 359000, jenis_kain: { name: 'B-01' } };
let rusak = false;
globalThis.fetch = (async (url: any, init: any) => {
  const u = String(url);
  let body: any = { access_token: 'x', expires_in: 3600, items: [] }, status = 200;
  if (u.includes('/products')) body = { items: [P] };
  if (u.includes('product-variants')) body = { items: [V] };
  if (u.includes('wilayah')) body = { districts: ['Ampenan', 'Mataram', 'Terpencil'] };
  if (u.includes('jnt-cost')) {
    const ok = JSON.parse(init.body).district === 'Mataram';
    if (rusak) { status = 500; body = { error: 'x' }; }
    else if (ok) body = { data: [{ service: 'EZ', cost: 35000, etd: '2-4 hari' }] };
    else { status = 404; body = { error: 'Tidak ada opsi' }; }
  }
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}) as any;
const { executeTool } = await import('../supabase/functions/wa-agent/tools.ts');
const ID = 'aaaaaaaa-0000-0000-0000-000000000001', NOMOR = '628111111111';
const c: any = { dry: true, senders: new Map([[ID, NOMOR]]), handled: new Set(), outbox: [] };
const pakai = (alat: string, kecamatan: string) => executeTool(alat, JSON.stringify({ inbox_id: ID, kota: 'Kota Mataram', kecamatan, layanan: 'EZ', alamat: 'Jl Angklung 3', items: [{ product_id: 'indigo', size: 'XL', quantity: 1 }] }), c);
for (const alat of ['cek_ongkir', 'rekap_pesanan']) {
  const salah = await pakai(alat, 'Mataram Timur');
  assert.equal(salah.isError, true, alat); assert.match(salah.text, /Ampenan, Mataram/); assert.match(salah.text, /JANGAN teruskan ke admin/);
  const benar = await pakai(alat, 'Mataram');
  assert.notEqual(benar.isError, true, benar.text); assert.match(benar.text, /394\.000/);
  assert.match((await pakai(alat, 'Terpencil')).text, /tidak punya layanan/);
  rusak = true; assert.match((await pakai(alat, 'Mataram')).text, /gangguan/); rusak = false;
}
console.log('ok kecamatan salah');
