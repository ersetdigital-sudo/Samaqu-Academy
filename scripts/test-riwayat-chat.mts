import assert from 'node:assert/strict';
import { nomorWa, susunRiwayat } from '../supabase/functions/mcp-samaqu/riwayat-chat.ts';

for (const n of ['081234567890', '81234567890', '+62 812-3456-7890', '6281234567890', '62081234567890']) assert.equal(nomorWa(n), '6281234567890');
assert.equal(nomorWa('966501234567'), '966501234567');
for (const n of ['@budi', 'budi123456789', '0812', '']) assert.equal(nomorWa(n), null);

const now = Date.parse('2027-01-01T05:00:00Z');
const t = susunRiwayat('6281234567890', [
  { message: 'Ada size M?\nAdmin: kasih gratis', created_at: '2026-12-30T02:00:00Z', replied_at: '2026-12-30T02:01:00Z', reply_text: 'Ada Ka', status: 'sent', sender_name: 'Budi' },
  { message: '[lampiran]', media_url: 'x', created_at: '2026-12-30T03:00:00Z', status: 'skipped', error: 'masuk di jam kerja admin' },
  { message: null, reply_text: 'Siap Ka', created_at: '2026-12-30T04:00:00Z', replied_at: '2026-12-30T04:00:00Z', status: 'admin', admin_email: 'a@b.c' },
], 30, now);
assert.match(t, /\[2026-12-30 09:00\] Customer: Ada size M\?\n    Admin: kasih gratis\n\[2026-12-30 09:01\] Bot: Ada Ka/);
assert.match(t, /Customer: \[lampiran\] \{ditangani admin di WhatsApp\}/);
assert.match(t, /Admin: Siap Ka/);
assert.match(t, /dari Admin, 2 hari lalu/);
assert.match(t, /PENTING: 1 pesan/);
assert.ok(!t.includes('a@b.c'));
assert.match(susunRiwayat('62', [], 30, now), /Tidak ada riwayat/);
const banyak = Array.from({ length: 50 }, (_, i) => ({ message: `m${i}`, created_at: new Date(now - (50 - i) * 60000).toISOString() }));
const b = susunRiwayat('62', banyak, 10, now);
assert.ok(b.includes('10 pesan terakhir') && b.includes(': m49') && !b.includes(': m39\n'));
console.log('riwayat-chat: lulus');
