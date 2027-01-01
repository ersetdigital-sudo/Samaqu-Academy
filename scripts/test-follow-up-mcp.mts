import assert from 'node:assert/strict';
import { alasanTutup, drafAktif, susunDaftar, type Aktivitas, type Lead } from '../supabase/functions/mcp-samaqu/follow-up.ts';

const now = Date.parse('2027-01-01T05:00:00Z');
const d = (n: number) => new Date(now + n * 86_400_000).toISOString();
const L = (id: string, x: Partial<Lead> = {}): Lead => ({ id, kontak: `08120000000${id}`, pic: 'Agent', status: 'belum_closing', followup_status: 'dijadwalkan', next_followup_at: d(0), ...x });
const A = (leadId: string, action: string, h: number, note = 'x'): Aktivitas => ({ leadId, action, note, createdAt: d(h) });
const semua = { jalur: 'semua' as const, jumlah: 50, termasukLama: false };

const leads = [
  L('1'), L('2', { outcome: 'replied', next_followup_at: d(-3), pic: 'Lea' }), L('3', { produk: 'Thobe' }),
  L('4', { next_followup_at: d(1) }), L('5', { next_followup_at: d(-9) }), L('6', { status: 'closing' }), L('7', { do_not_contact: true }),
  L('8'), L('9', { last_contact_at: d(-0.05) }), { ...L('10'), kontak: '@budi' }, { ...L('11'), kontak: '081299999999' },
];
const t = susunDaftar(leads, [A('8', 'result', -2), A('8', 'open_wa', -4), A('1', 'result', -2)], [A('11', 'draft_saved', -1)], semua, now);
const urut = [...t.matchAll(/^\d+\. 62812000000(\d+)/gm)].map((m) => m[1]);
assert.deepEqual(urut, ['02', '03', '01']);
assert.match(t, /^3 customer siap/);
assert.match(t, /1 sudah ada draf.*1 lewat jadwal.*1 sudah di-follow-up 2 kali.*1 sudah dihubungi hari ini.*1 kontaknya bukan nomor/);
assert.match(t, /Admin \(PIC Lea\).*terlambat/);
assert.match(susunDaftar(leads, [], [], { ...semua, jalur: 'admin' }, now), /^1 customer/);
assert.match(susunDaftar([L('1'), L('1', { id: 'b', kontak: '6281200000001' })], [], [], semua, now), /^1 customer/); // nomor sama, format beda

assert.equal(alasanTutup(L('1')), null);
assert.equal(alasanTutup(L('1', { outcome: 'not_interested' })), 'tidak berminat');
// draf terbaru menang; simpanan kosong = dihapus; draf yang lebih tua dari kontak terakhir dianggap terpakai di dua jalur
assert.equal(drafAktif(L('1'), [A('1', 'agent_draft', -2, 'lama'), A('1', 'draft_saved', -1, 'baru')]), 'baru');
assert.equal(drafAktif(L('1'), [A('1', 'agent_draft', -2, 'lama'), A('1', 'draft_saved', -1, '')]), null);
assert.equal(drafAktif(L('1', { pic: 'Lea', last_contact_at: d(-0.5) }), [A('1', 'draft_saved', -1, 'lama')]), null);
assert.equal(drafAktif(L('1', { last_contact_at: d(-0.5) }), [A('1', 'draft_saved', -1, 'lama')]), null);
console.log('follow-up-mcp: lulus');
