import assert from 'node:assert/strict';
import { denganDataLama, findUngroundedClosingData } from '../supabase/functions/wa-agent/closing-guard.ts';

const lama = { shipping_address: 'Perumahan Contoh Indah RT 07, Kenali Besar', customer_name: 'Budi Santoso', shipping_postal_code: '36129' };
const chat = 'yg alamat kemarin aja';
const cek = (alamat: string, teks = chat) => findUngroundedClosingData({ nama: 'Budi Santoso', kode_pos: '36129' }, denganDataLama(teks, alamat, lama));

assert.deepEqual(cek('Perumahan Contoh Indah RT 07, Kenali Besar, Kota Baru, Jambi'), []);
assert.equal(cek('Jalan Lain No 5 Bandung').length, 2); // alamat baru tidak meminjam data lama
assert.equal(denganDataLama('', lama.shipping_address, lama), ''); // fail-open tetap
assert.equal(denganDataLama(chat, 'x', null), chat);
console.log('alamat lama: semua lulus');
