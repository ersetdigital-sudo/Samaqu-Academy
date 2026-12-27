/**
 * Uji: "yg ini aja" saat lebih dari satu series dibahas, dan customer yang bilang pernah beli (chat 26-27 Des 2026).
 * Jalankan: npx tsx scripts/test-pilihan-kabur.mts
 */
import assert from 'node:assert/strict';
(globalThis as unknown as { Deno: unknown }).Deno = { env: { get: () => undefined } };
const { pilihanKabur, mengakuPernahBeli, sudahMemastikan } = await import('../supabase/functions/wa-agent/pilihan-customer.ts');
const { cekSeriesFotoTerakhir } = await import('../supabase/functions/wa-agent/reply-guards.ts');
const { executeTool } = await import('../supabase/functions/wa-agent/tools.ts');

const chat = [
  { teks: 'Ini Thobe Navy Nahawand Ka, kerah kemeja dengan plaket polos.', foto: true },
  { teks: 'Thobe Navy Nahawand size XL Rp359.000 Ka. Kalau yang Imalah size XL juga ada, Rp374.000.', foto: false },
  { teks: 'Karim itu kerah kemeja. Mau saya siapkan Navy Karim size XL, atau tetap Nahawand Ka?', foto: true },
];
const kandidat = pilihanKabur('Yg ini aja', chat);
assert.deepEqual([...kandidat].sort(), ['Imalah', 'Karim', 'Nahawand']);
assert.deepEqual(pilihanKabur('Yg Imalah aja', chat), []);
assert.deepEqual(pilihanKabur('Ok', chat), []);
assert.deepEqual(pilihanKabur('alamat saya yang ini jalan melati nomor 5 rt 2 rw 3', chat), []);
assert.deepEqual(pilihanKabur('Mau yg ini ka', [...chat, { teks: 'Ini Thobe Navy Imalah Ka, pin collar.', foto: true }]), []);
assert.deepEqual(pilihanKabur('yg ini', [{ teks: 'Thobe Navy Imalah', foto: true }, { teks: 'Mau yang ini Ka?', foto: false }]), []);

assert.equal(mengakuPernahBeli(['Saya pernah beli yg ukuran xl']), true);
assert.equal(mengakuPernahBeli(['Udah 2 kali saya belanja bu']), true);
assert.equal(mengakuPernahBeli(['saya belum pernah beli', 'Mau order ka']), false);

const SALAH = 'Siap Ka, Thobe Navy Nahawand size XL saya siapkan ya. Mau sekalian sama kabaknya Ka?';
const BENAR = 'Biar nggak salah, yang Kaka pilih Navy Imalah yang ada pin besinya atau Navy Nahawand yang polos Ka?';
assert.equal(sudahMemastikan(SALAH, kandidat), false);
assert.equal(sudahMemastikan(BENAR, kandidat), true);

const ID = 'aaaaaaaa-0000-0000-0000-000000000001', NOMOR = '628111111111';
const ctx = (x: object) => ({ dry: true, senders: new Map([[ID, NOMOR]]), handled: new Set<string>(), outbox: [] as any[], ...x }) as any;
const kirim = (c: any, pesan: string) => executeTool('kirim_wa', JSON.stringify({ nomor: NOMOR, inbox_id: ID, pesan }), c);
const c = ctx({ pilihanKabur: kandidat });
const tolak = await kirim(c, SALAH);
assert.equal(tolak.isError, true);
assert.match(tolak.text, /PILIHAN BELUM JELAS/);
assert.notEqual((await kirim(c, BENAR)).isError, true);
assert.equal((await kirim(ctx({ pernahBeli: true }), 'Pembelian pertama juga dapat free Cover + Hanger.')).isError, true);
assert.notEqual((await kirim(ctx({}), 'Pembelian pertama juga dapat free Cover + Hanger.')).isError, true);

const DUA = '[foto] Thobe series Imalah\n\nThobe series Imron';
assert.equal(cekSeriesFotoTerakhir('Yang tadi saya kirim itu series Imalah.', DUA), null);
assert.ok(cekSeriesFotoTerakhir('Yang tadi saya kirim itu series Karim.', DUA));
console.log('ok pilihan kabur');
