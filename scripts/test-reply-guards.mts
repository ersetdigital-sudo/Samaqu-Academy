import assert from 'node:assert/strict';
import { dropRepeatGreeting, isRepeatPhoto, laporanInternal } from '../supabase/functions/wa-agent/reply-guards.ts';
const now = Date.parse('2026-12-04T13:39:00Z');
const url = 'https://x/katalog/thobe/a/02.png';
const recent = { incoming: 'Ada beberapa foto nya', replies: [{ text: "Wa'alaikumussalam Ka", media: url, at: '2026-12-04T12:25:00Z' }] };
assert.equal(dropRepeatGreeting("Wa'alaikumussalam Ka. Siap, ini modelnya ya.", recent, now), 'Siap, ini modelnya ya.');
assert.equal(dropRepeatGreeting("Wa'alaikumussalam Warahmatullahi Wabarakaatuh Ka. alhamdulillah.", recent, now), 'Alhamdulillah.');
assert.equal(dropRepeatGreeting("Wa'alaikumussalam Ka.", recent, now), "Wa'alaikumussalam Ka.");
assert.equal(dropRepeatGreeting("Wa'alaikumussalam Ka. Siap.", { ...recent, incoming: "Assalamu'alaikum min" }, now), "Wa'alaikumussalam Ka. Siap.");
assert.equal(dropRepeatGreeting("Wa'alaikumussalam Ka. Siap.", { incoming: 'halo', replies: [] }, now), "Wa'alaikumussalam Ka. Siap.");
assert.equal(dropRepeatGreeting('Siap Ka.', recent, now), 'Siap Ka.');
assert.equal(isRepeatPhoto(url, recent), true);
assert.equal(isRepeatPhoto(url + 'x', recent), false);
assert.equal(isRepeatPhoto(url + 'x', recent, [url + 'x']), true);
assert.equal(isRepeatPhoto(url, { ...recent, incoming: 'kirim lagi dong fotonya' }), false);
assert.equal(isRepeatPhoto(url, { ...recent, incoming: 'ada foto lagi?' }), false);
// Laporan internal yang pernah sampai ke customer: semuanya harus ketahan.
for (const bocor of [
  'Sudah terkirim ke Donny: konfirmasi produk Deep Maroon Jiharkah, rekomendasi size M, dan satu pertanyaan penutup.',
  'Sudah terkirim ke Budi: info stok dan harga.',
  'Balasan rekap sudah terkirim ke inbox_id. Menunggu persetujuan customer sebelum mengirim nomor rekening.',
  'Balasan sudah disiapkan, tapi pengiriman gagal karena inbox_id pesan ini tidak terdaftar di run aktif.',
  'Siap Ka, size L ya.\n\nkirim_wa pesan di atas dengan inbox_id, nomor 628000.',
]) assert.equal(laporanInternal(bocor), true, bocor);
// Balasan normal yang mirip: harus tetap lolos.
for (const normal of [
  'Pesanannya sudah dikirim ya Ka, resinya JX000.',
  'Sudah dikirim ke alamat Kaka: Jl. Contoh No. 1.',
  'Sudah terkirim ke Bandung Ka, estimasi sampai besok.',
  'Foto Jiharkah sudah saya kirim di atas ya Ka.',
  'Siap Ka. Rekap pesannya sudah terkirim ya, kalau datanya sudah oke tinggal konfirmasi saja.',
  'Untuk TB 170 BB 70, size M yang paling pas Ka.\n\nMau ambil pre-order size M-nya Ka?',
]) assert.equal(laporanInternal(normal), false, normal);
console.log('reply-guards OK');
