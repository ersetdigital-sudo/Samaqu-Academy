/**
 * Uji: opsi `kutip` di tool `kirim_wa` (mode dry, tanpa kirim apa pun).
 * Jalankan: npx tsx scripts/test-kutip.mts
 */
import assert from 'node:assert/strict';

(globalThis as unknown as { Deno: unknown }).Deno = { env: { get: () => undefined } };

async function main() {
  const { executeTool, WA_TOOLS } = await import('../supabase/functions/wa-agent/tools.ts');

  const NOMOR = '628111111111';
  const ID = 'aaaaaaaa-0000-0000-0000-000000000001';
  const ctx = () => ({
    dry: true,
    senders: new Map<string, string>([[ID, NOMOR]]),
    handled: new Set<string>(),
    outbox: [] as any[],
  });
  const send = async (args: Record<string, unknown>) => {
    const c = ctx();
    const res = await executeTool('kirim_wa', JSON.stringify({ nomor: NOMOR, pesan: 'Size M ready ya Ka.', ...args }), c);
    return { res, c };
  };

  let passed = 0;
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (error) {
      console.error(`GAGAL ${name}\n      ${(error as Error).message}`);
      process.exitCode = 1;
    }
  };

  await check('kutip true + inbox_id: tercatat di outbox', async () => {
    const { res, c } = await send({ inbox_id: ID, kutip: true });
    assert.notEqual(res.isError, true);
    assert.equal(c.outbox.length, 1);
    assert.equal(c.outbox[0].kutip, true);
  });
  await check('tanpa kutip: outbox tidak memuat kutip (perilaku lama)', async () => {
    const { c } = await send({ inbox_id: ID });
    assert.equal(c.outbox.length, 1);
    assert.equal('kutip' in c.outbox[0], false);
  });
  await check('kutip true tanpa inbox_id: diabaikan', async () => {
    const { res, c } = await send({ kutip: true });
    assert.notEqual(res.isError, true);
    assert.equal('kutip' in c.outbox[0], false);
  });
  await check('kutip bukan boolean true (teks "true"): diabaikan', async () => {
    const { c } = await send({ inbox_id: ID, kutip: 'true' });
    assert.equal('kutip' in c.outbox[0], false);
  });
  await check('skema kirim_wa punya parameter kutip dan tetap hanya nomor+pesan wajib', async () => {
    const tool = WA_TOOLS.find((t: any) => t.function.name === 'kirim_wa') as any;
    assert.equal(tool.function.parameters.properties.kutip.type, 'boolean');
    assert.deepEqual(tool.function.parameters.required, ['nomor', 'pesan']);
  });

  console.log(`\n${passed} uji lolos`);
}

main();
