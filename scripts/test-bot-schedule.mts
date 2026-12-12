import assert from 'node:assert/strict';
import { parseBotSchedule, readBotSchedule } from '../supabase/functions/wa-agent/bot-schedule.ts';

const ok = {
  bot_active: false,
  admin_windows: [{ from: '2026-12-14T01:00:00.000Z', to: '2026-12-14T09:35:00.000Z' }],
  status: { label: 'Bot diam (jam admin) sampai 16.30' },
};

// respons yang benar dibaca apa adanya
assert.deepEqual(parseBotSchedule(ok), {
  botActive: false,
  adminWindows: [{ from: '2026-12-14T01:00:00.000Z', to: '2026-12-14T09:35:00.000Z' }],
  label: 'Bot diam (jam admin) sampai 16.30',
});
assert.equal(parseBotSchedule({ ...ok, bot_active: true })?.botActive, true);
assert.deepEqual(parseBotSchedule({ bot_active: true, admin_windows: [] })?.adminWindows, []); // mode libur: tidak ada rentang

// respons yang tidak sesuai = null (bot memakai jadwal lama)
for (const bad of [null, undefined, {}, { bot_active: 'ya', admin_windows: [] }, { bot_active: true }, { bot_active: true, admin_windows: [{ from: 'x', to: 'y' }] }, { error: 'x' }]) {
  assert.equal(parseBotSchedule(bad as any), null);
}

// readBotSchedule: sukses, galat, dan tidak pernah melempar
assert.equal((await readBotSchedule(async () => ok))?.botActive, false);
assert.equal(await readBotSchedule(async () => { throw new Error('HTTP 503'); }), null);
assert.equal(await readBotSchedule(async () => ({ junk: true })), null);
let dipanggil = '';
await readBotSchedule(async (path: string, init?: RequestInit) => { dipanggil = `${path}|${init?.signal ? 'timeout' : 'tanpa-timeout'}`; return ok; });
assert.equal(dipanggil, '/api/admin/wa-bot-schedule|timeout');

console.log('bot-schedule OK');
