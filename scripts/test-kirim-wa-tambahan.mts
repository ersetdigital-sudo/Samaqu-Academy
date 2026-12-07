/**
 * Uji: bubble tambahan di tool `kirim_wa` (mode dry, tanpa kirim apa pun). Kasus run 33185: inbox_id terpakai di foto
 * pertama, foto kedua dan teks penutup ditolak dengan teks biasa "DRY: ..." sehingga model tidak sadar.
 * Jalankan: npx tsx scripts/test-kirim-wa-tambahan.mts
 */
import assert from 'node:assert/strict';

(globalThis as unknown as { Deno: unknown }).Deno = { env: { get: () => undefined } };

async function main() {
  const { executeTool } = await import('../supabase/functions/wa-agent/tools.ts');
  const NOMOR = '628111111111';
  const ID = 'aaaaaaaa-0000-0000-0000-000000000001';
  const BASE = 'https://samaqu-media.samaqu.workers.dev/katalog/kandora';
  const FOTO1 = `${BASE}/kandora-navy/01_navy_foto.png`;
  const ctx = () => ({ dry: true, senders: new Map<string, string>([[ID, NOMOR]]), handled: new Set<string>(), outbox: [] as any[] });
  const kirim = (c: any, args: Record<string, unknown>) => executeTool('kirim_wa', JSON.stringify({ nomor: NOMOR, ...args }), c);

  let passed = 0;
  const check = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
    catch (error) { console.error(`GAGAL ${name}\n      ${(error as Error).message}`); process.exitCode = 1; }
  };

  await check('inbox_id yang sudah dipakai: ERROR yang menyuruh kirim tanpa inbox_id (bukan teks "DRY:")', async () => {
    const c = ctx();
    const a = await kirim(c, { inbox_id: ID, pesan: 'Bisa Ka, ini fotonya.' });
    assert.notEqual(a.isError, true);
    const b = await kirim(c, { inbox_id: ID, pesan: 'Mau saya siapkan Kandora size L Ka?' });
    assert.equal(b.isError, true);
    assert.match(b.text, /TANPA inbox_id/);
    assert.doesNotMatch(b.text, /^DRY/);
    assert.equal(c.outbox.length, 1);
  });
  await check('setelah error, bubble tambahan TANPA inbox_id terkirim (foto + teks penutup)', async () => {
    const c = ctx();
    await kirim(c, { inbox_id: ID, pesan: 'Bisa Ka, ini fotonya.' });
    const foto = await kirim(c, { pesan: 'Kandora Navy, tanpa kerah dengan tali tarbush.', url: FOTO1 });
    assert.notEqual(foto.isError, true);
    const tutup = await kirim(c, { pesan: 'Mau saya siapkan Kandora Navy size L Ka?' });
    assert.notEqual(tutup.isError, true);
    assert.equal(c.outbox.length, 3);
  });
  await check('urutan benar: foto tanpa inbox_id dulu, teks penutup dengan inbox_id terakhir', async () => {
    const c = ctx();
    await kirim(c, { pesan: 'Kandora Navy, tanpa kerah dengan tali tarbush.', url: FOTO1 });
    const tutup = await kirim(c, { inbox_id: ID, pesan: 'Mau saya siapkan Kandora Navy size L Ka?' });
    assert.notEqual(tutup.isError, true);
    assert.equal(c.outbox.length, 2);
    assert.ok(c.handled.has(ID));
  });
  await check('teks yang sama persis tidak dikirim dua kali', async () => {
    const c = ctx();
    await kirim(c, { pesan: 'Mau saya siapkan Kandora size L Ka?' });
    const lagi = await kirim(c, { pesan: '  mau saya siapkan kandora size L ka?  ' });
    assert.equal(lagi.isError, true);
    assert.equal(c.outbox.length, 1);
  });
  await check('batas 4 bubble per percakapan per run', async () => {
    const c = ctx();
    for (let i = 1; i <= 4; i++) assert.notEqual((await kirim(c, { pesan: `Pesan berbeda nomor ${i}` })).isError, true);
    const kelima = await kirim(c, { pesan: 'Pesan kelima yang berbeda' });
    assert.equal(kelima.isError, true);
    assert.equal(c.outbox.length, 4);
  });
  await check('balasan biasa satu pesan tetap normal (perilaku lama)', async () => {
    const c = ctx();
    const r = await kirim(c, { inbox_id: ID, pesan: 'Size M ready ya Ka.' });
    assert.notEqual(r.isError, true);
    assert.equal(c.outbox.length, 1);
    assert.ok(c.handled.has(ID));
  });
  console.log(`\n${passed} uji lolos`);
}
main();
