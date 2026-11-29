/**
 * Uji tool bot `catat_hasil_followup` (30 Nov 2026).
 * Jalankan: npx tsx scripts/test-catat-hasil-followup.mts
 *
 * Menjalankan `executeTool` yang ASLI dari wa-agent/tools.ts. Hanya jaringan yang diganti jawaban palsu
 * (login, cari lead, simpan hasil), jadi tidak ada data produksi yang tersentuh.
 */
import assert from 'node:assert/strict';

const ENV: Record<string, string> = {
  SAMAQU_BASE_URL: 'https://situs.test',
  SAMAQU_SUPABASE_URL: 'https://supa.test',
  SAMAQU_SUPABASE_ANON_KEY: 'anon',
  SAMAQU_ADMIN_EMAIL: 'bot@test',
  SAMAQU_ADMIN_PASSWORD: 'x',
};
(globalThis as unknown as { Deno: unknown }).Deno = { env: { get: (k: string) => ENV[k] } };

const LEADS = [
  { id: 'L1', kontak: '081111111111', pic: 'Agent', followup_status: 'dijadwalkan', do_not_contact: false },
  { id: 'L2', kontak: '082222222222', pic: 'Agent', followup_status: 'baru', do_not_contact: false },
  { id: 'L3', kontak: '082222222222', pic: 'Agent', followup_status: 'baru', do_not_contact: false },
  { id: 'L4', kontak: '083333333333', pic: 'Lea', followup_status: 'dijadwalkan', do_not_contact: false },
  { id: 'L5', kontak: '084444444444', pic: 'Agent', followup_status: 'dnd', do_not_contact: true },
  { id: 'L6', kontak: '085555555555', pic: 'Agent', followup_status: 'selesai', do_not_contact: false },
];

const posts: any[] = [];
let fetchCalls = 0;
globalThis.fetch = (async (input: any, init: any = {}) => {
  fetchCalls += 1;
  const url = String(input);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.includes('/auth/v1/token')) return json({ access_token: 't', expires_in: 3600 });
  if (url.includes('/api/ops/leads?')) {
    const q = decodeURIComponent(new URL(url).searchParams.get('search') || '');
    return json({ items: LEADS.filter((l) => l.kontak.includes(q)) });
  }
  if (url.endsWith('/api/ops/followups') && init.method === 'POST') {
    posts.push(JSON.parse(init.body));
    return json({ ok: true });
  }
  return json({ error: `tidak diharapkan: ${url}` }, 500);
}) as typeof fetch;

const { executeTool, WA_TOOLS } = await import('../supabase/functions/wa-agent/tools.ts');
const ctx = (dry = false) => ({ dry, senders: new Map<string, string>(), handled: new Set<string>(), outbox: [] as any[] });
const call = (args: Record<string, unknown>, dry = false) => executeTool('catat_hasil_followup', JSON.stringify(args), ctx(dry));

let passed = 0;
const check = async (name: string, fn: () => Promise<void>) => {
  posts.length = 0;
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`GAGAL ${name}\n      ${(e as Error).message}`);
    process.exitCode = 1;
  }
};

await check('tool terdaftar di WA_TOOLS dengan enum hasil yang benar', async () => {
  const t = WA_TOOLS.find((x: any) => x.function.name === 'catat_hasil_followup') as any;
  assert.ok(t);
  assert.deepEqual(t.function.parameters.properties.hasil.enum, ['replied', 'interested', 'not_interested', 'stop']);
  assert.deepEqual(t.function.parameters.required, ['kontak', 'hasil']);
  assert.equal(WA_TOOLS.filter((x: any) => x.function.name === 'catat_lead').length, 1);
});

for (const hasil of ['replied', 'interested']) {
  await check(`${hasil}: tersimpan lewat aksi record + jadwal 2 hari lagi jam 10.00 WIB`, async () => {
    const r = await call({ kontak: '6281111111111', hasil, catatan: 'minta foto' });
    assert.notEqual(r.isError, true, r.text);
    assert.equal(posts.length, 1);
    const p = posts[0];
    assert.equal(p.action, 'record');
    assert.equal(p.leadId, 'L1');
    assert.equal(p.outcome, hasil);
    assert.equal(p.note, 'minta foto');
    const d = new Date(p.nextSchedule);
    assert.equal(d.getUTCHours(), 3); // 10.00 WIB
    const sehari = 86400000;
    const selisih = d.getTime() - Date.now();
    assert.ok(selisih > sehari && selisih < 3 * sehari, `jadwal di luar 1-3 hari: ${selisih}`);
  });
}

await check('stop: tanpa jadwal baru', async () => {
  const r = await call({ kontak: '081111111111', hasil: 'stop' });
  assert.notEqual(r.isError, true, r.text);
  assert.equal(posts[0].outcome, 'stop');
  assert.equal(posts[0].nextSchedule, undefined);
});

await check('not_interested + alasan: tersimpan dengan lostReason', async () => {
  const r = await call({ kontak: '081111111111', hasil: 'not_interested', alasan: 'Harga tidak sesuai' });
  assert.notEqual(r.isError, true, r.text);
  assert.equal(posts[0].lostReason, 'Harga tidak sesuai');
  assert.equal(posts[0].nextSchedule, undefined);
});

await check('not_interested tanpa alasan: ditolak, tidak menyimpan', async () => {
  const r = await call({ kontak: '081111111111', hasil: 'not_interested' });
  assert.equal(r.isError, true);
  assert.equal(posts.length, 0);
});

await check('hasil buy / ngawur: ditolak (closing bukan lewat tool ini)', async () => {
  for (const hasil of ['buy', 'no_reply', 'apa-saja']) {
    const r = await call({ kontak: '081111111111', hasil });
    assert.equal(r.isError, true, hasil);
  }
  assert.equal(posts.length, 0);
});

await check('nomor tidak ada: ditolak', async () => {
  const r = await call({ kontak: '080000000000', hasil: 'replied' });
  assert.equal(r.isError, true);
  assert.equal(posts.length, 0);
});

await check('nomor cocok dua lead Agent: ditolak', async () => {
  const r = await call({ kontak: '082222222222', hasil: 'replied' });
  assert.equal(r.isError, true);
  assert.match(r.text, /lebih dari satu/);
  assert.equal(posts.length, 0);
});

await check('lead PIC bukan Agent, dnd, atau sudah selesai: ditolak', async () => {
  for (const kontak of ['083333333333', '084444444444', '085555555555']) {
    const r = await call({ kontak, hasil: 'replied' });
    assert.equal(r.isError, true, kontak);
  }
  assert.equal(posts.length, 0);
});

await check('mode dry: tidak ada panggilan jaringan sama sekali', async () => {
  const sebelum = fetchCalls;
  const r = await call({ kontak: '081111111111', hasil: 'replied' }, true);
  assert.notEqual(r.isError, true);
  assert.equal(fetchCalls, sebelum);
  assert.equal(posts.length, 0);
});

console.log(`\n${passed} lulus`);
