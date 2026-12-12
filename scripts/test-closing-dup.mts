import assert from 'node:assert/strict';
import { findRecentSameOrder, catatanDobel, dobelReplyHint } from '../supabase/functions/wa-agent/closing-guard.ts';
import { isStaleProof, collectProofs } from '../supabase/functions/wa-agent/history.ts';
import { normalizePhone } from '../supabase/functions/_shared/wa/closing-core.mjs';
const now = Date.parse('2026-12-06T12:00:00Z');
const orders = [{ order_number: 'OPS-20261201-573', customer_whatsapp: '6282122928307', status: 'selesai', total: 414000, created_at: '2026-12-01T02:09:00Z' }];
const np = (v: unknown) => normalizePhone(v);
// kasus Arif: nomor + total sama, 5 hari lalu
assert.equal(findRecentSameOrder(orders, np, '082122928307', 414000, now)?.order_number, 'OPS-20261201-573');
assert.equal(findRecentSameOrder(orders, np, '082122928307', 374000, now), null); // total beda
assert.equal(findRecentSameOrder(orders, np, '081234567890', 414000, now), null); // nomor beda
assert.equal(findRecentSameOrder(orders, np, '082122928307', 414000, Date.parse('2026-12-20T00:00:00Z')), null); // >14 hari
assert.equal(findRecentSameOrder([{ ...orders[0], status: 'belum_bayar' }], np, '082122928307', 414000, now), null);
assert.match(catatanDobel(orders[0]), /KEMUNGKINAN DOBEL.*OPS-20261201-573/s);
assert.match(dobelReplyHint(orders[0]), /OPS-20261201-573.*admin yang memastikan/s);
// bukti basi
assert.equal(isStaleProof({ created_at: '2026-12-04T01:38:04Z' }, now), true);
assert.equal(isStaleProof({ created_at: '2026-12-06T10:00:00Z' }, now), false);
assert.equal(isStaleProof({}, now), false);
const p = collectProofs([{ id: 'baru', sender: '6282122928307', riwayat: [{ id: 'lama', media_key: 'k', created_at: '2020-01-01T00:00:00Z' }] }] as any);
assert.equal(p.mediaIds.has('lama'), false);
console.log('closing-dup OK');
