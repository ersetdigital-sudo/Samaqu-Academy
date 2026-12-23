import assert from 'node:assert/strict';
import { pesanMenyuruhBayar, permintaanTerakhir, potongTanpaBaju, rekapMemuat, rekapMemuatTeks, rekapTerakhirDiChat, tanpaBaju } from '../supabase/functions/wa-agent/rekap-lengkap.ts';
import { denganDataLama } from '../supabase/functions/wa-agent/closing-guard.ts';

const chat = [
  'Halo, saya mau pesan produk:\nThobe Deep Maroon - B-02 - Jiharkah - Ukuran M\nHarga: Rp 399.000\nJumlah: 1',
  'Untuk TB 172 BB 50, size M yang paling pas Ka.',
  'Tambah',
];
const p = permintaanTerakhir(chat)!;
assert.deepEqual(p, { name: 'Thobe Deep Maroon', series: 'Jiharkah', size: 'M' });
const products = new Map<string, any>([
  ['thobe-deep-maroon-jiharkah', { name: 'Thobe Deep Maroon', series: 'Jiharkah', category: 'Thobe' }],
  ['cover-hanger', { name: 'Cover & Hanger', series: '', category: 'Cover & Hanger' }],
  ['kabak', { name: 'Kabak', series: 'Kabak', category: 'Kabak' }],
  ['jasa-potong-panjang', { name: 'Jasa Potong Panjang', series: '', category: 'Jasa' }],
]);
assert.equal(rekapMemuat(p, [{ product_id: 'cover-hanger' }], products), false);
assert.equal(rekapMemuat(p, [{ product_id: 'cover-hanger' }, { product_id: 'thobe-deep-maroon-jiharkah' }], products), true);
const cover = { product_id: 'cover-hanger' };
const kabak = { product_id: 'kabak' };
const thobe = { product_id: 'thobe-deep-maroon-jiharkah' };
assert.equal(tanpaBaju([cover], products), true);
assert.equal(tanpaBaju([cover, kabak], products), true);
assert.equal(tanpaBaju([cover, thobe], products), false);
assert.equal(tanpaBaju([{ product_id: 'tidak-dikenal' }], products), false);
// kasus 24 Des 2026: Kabak + potong 8 cm tanpa Thobe
assert.equal(potongTanpaBaju([kabak], products, 'dipotong 8 cm'), true);
assert.equal(potongTanpaBaju([kabak, { product_id: 'jasa-potong-panjang' }], products, ''), true);
assert.equal(potongTanpaBaju([kabak, thobe], products, 'dipotong 8 cm'), false);
assert.equal(potongTanpaBaju([kabak], products, ''), false);
assert.equal(permintaanTerakhir(['halo kak']), null);

const rekapKurang = 'Siap Ka, ini rekap pesanannya:\n\nCover & Hanger ALL SIZE x1 - Rp35.000\nTotal Rp63.500';
const rekapBenar = 'Siap Ka, ini rekap pesanannya:\n\nThobe Deep Maroon Jiharkah (kain B-02) M x1 - Rp399.000\nTotal Rp399.000';
assert.equal(rekapTerakhirDiChat([...chat, rekapKurang]), rekapKurang);
assert.equal(rekapMemuatTeks(p, rekapKurang), false);
assert.equal(rekapMemuatTeks(p, rekapBenar), true);
assert.equal(pesanMenyuruhBayar('Transfer ke BSI 7153280058 a.n. Ardo'), true);
assert.equal(pesanMenyuruhBayar('Totalnya Rp63.500 ya Ka'), true);
assert.equal(pesanMenyuruhBayar('Size M ready ya Ka'), false);

// alamat lama: alamat yang dipakai bot lebih pendek dari alamat tersimpan (kasus Rosi, 6 Des 2026)
const lama = { shipping_address: 'Perum Sakura Regency Jatiasih, Jl Bunga Sakura XVI Blok V1, Jatiasih, Kota Bekasi', customer_name: 'Rosi', shipping_postal_code: '17423' };
const teks = 'Iya betul\nSiaap';
assert.match(denganDataLama(teks, 'Perum Sakura Regency Jatiasih, Jl Bunga Sakura XVI Blok V1, Jatiasih', lama), /17423/);
assert.match(denganDataLama(teks, `${lama.shipping_address}, Jawa Barat, 17423`, lama), /17423/);
assert.doesNotMatch(denganDataLama(teks, 'Perum Sakura Regency Jatiasih, Jl Bunga Sakura XVI Blok V2, Jatiasih', lama), /17423/);
assert.doesNotMatch(denganDataLama(teks, 'Jl Sakura', lama), /17423/);
assert.doesNotMatch(denganDataLama(teks, 'Jl Mawar No 5, Bandung', lama), /17423/);
console.log('rekap-lengkap OK');
