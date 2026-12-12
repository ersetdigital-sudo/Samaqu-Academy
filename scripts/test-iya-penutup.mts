import assert from 'node:assert/strict';
import { iyaSesudahPenutup } from '../supabase/functions/wa-agent/closing-guard.ts';

const penutup = [{ reply_text: 'Alhamdulillah, bukti transfernya sudah kami terima ya Ka, insyaAllah segera kami proses.' }, {}];
const cek = (message: string, riwayat: any[] = penutup, lain = {}) => iyaSesudahPenutup({ message, riwayat, ...lain });

for (const m of ['Oke kak', 'Di tunggu pesanan ya kak', 'baik kak', 'Okey kak']) assert.equal(cek(m), true, m);
for (const m of ['Oke kak, resinya kapan', 'ditunggu ya?', 'Oke, tambah 1 lagi', 'makasih kak', '[lampiran]']) assert.equal(cek(m), false, m);
assert.equal(cek('oke', penutup, { media_key: 'x' }), false);
assert.equal(cek('oke', []), false);
// Ucapan penutup versi baru: "Alhamdulillah, pembayarannya sudah masuk Ka..." juga dikenali sebagai penutup.
const penutupBaru = [{ reply_text: 'Alhamdulillah, pembayarannya sudah masuk Ka. Makasih ya sudah belanja di SAMAQU.\n\nPesanannya langsung saya siapkan.' }, {}];
assert.equal(cek('Oke kak', penutupBaru), true);
assert.equal(cek('Oke kak, resinya kapan', penutupBaru), false);
assert.equal(cek('oke', [{ reply_text: 'Kirim bukti transfernya ke sini, insyaAllah langsung kami proses.' }]), false);
assert.equal(cek('iya', [{ reply_text: 'Bukti sudah kami terima. Nama penerimanya siapa ya?' }]), false);
console.log('iya sesudah penutup: semua lulus');
