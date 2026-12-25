// npx tsx scripts/test-foto-contoh.mts  (kasus nyata 14 Des 2026: foto navy dikirim sebagai "Abu Silver dan Beige")
import assert from 'node:assert/strict';
import { fotoContohBerwarna } from '../supabase/functions/wa-agent/media-pairing.ts';
import { priceRows, wrongPrice } from '../supabase/functions/wa-agent/price-guard.ts';
import { buildAcademyPhotoMap, buildAcademyProductMap, buildAcademyVideoMap, buildProductText, lookupMedia } from '../supabase/functions/_shared/wa/tools-core.mjs';

const URL_CONTOH = 'https://res.cloudinary.com/x/image/upload/v1/imalah.jpg';
assert.match(fotoContohBerwarna(URL_CONTOH, 'ini foto Abu Silver dan Beige size S ya', ['Abu Silver', 'Beige'])!, /DITOLAK/);
assert.equal(fotoContohBerwarna(URL_CONTOH, 'Imalah, kerah kemeja dengan pin collar', ['Abu Silver']), null);
assert.equal(fotoContohBerwarna('https://x/katalog/thobe/thobe-grey-indigo-imalah/02_semua_foto.png', 'Grey Indigo Imalah', ['Grey Indigo']), null);

const map = buildAcademyPhotoMap([{ data: { category: 'Product Series', name: 'Imalah', image: URL_CONTOH } }]);
assert.equal(lookupMedia(map, 'Imalah', 'Abu Silver'), '', 'warna tanpa foto tidak boleh dapat foto contoh');

const rows = priceRows([
  { is_published: true, category: 'Thobe', series: 'Imalah', name: 'Thobe Abu Silver C-01', price: 299000 },
  { is_published: true, category: 'Thobe', series: 'Imalah', name: 'Thobe Soft Grey', price: 369000 },
]);
assert.equal(wrongPrice('Abu Silver Imalah Rp299.000', ['mau lihat soft grey'], rows), null);
assert.match(wrongPrice('Abu Silver Imalah Rp369.000', [], rows)!, /DITOLAK/);
// Koko: Sand Beige pernah memakai foto Black ("beige" thobe C-01 cocok duluan), dan lengan panjang memakai foto lengan pendek (25 Des 2026).
const koko = (name: string, colors: string, image: string, videoUrl = '') => ({ data: { category: 'Koko', name: `Koko Tahsin Series ${name}`, colors, image, videoUrl, fabric: 'A-02' } });
const academy = [
  { data: { category: 'Thobe', name: 'Thobe Beige C-01', series: 'Imron', colors: 'Beige', image: 'thobe-beige.jpg', fabric: 'C-01' } },
  koko('Black Lengan Panjang', 'Black', 'black-panjang.png', 'black.mp4'),
  koko('Sand Beige Lengan Pendek', 'Sand Beige', 'sand-pendek.png'),
  koko('Sand Beige Lengan Panjang', 'Sand Beige', 'sand-panjang.png', 'sand.mp4'),
  { data: { category: 'Kandora', name: 'Kandora Navy', colors: 'Navy', image: 'navy.png' } },
  { data: { category: 'Kandora', name: 'Kandora Sand Beige', colors: 'Sand Beige', image: 'kandora-sand.png' } },
];
const namaKoko = ['Black', 'Black Lengan Pendek', 'Sand Beige', 'Sand Beige Lengan Pendek'];
const items = [
  ...namaKoko.map((n) => ({ id: n, name: `Koko Tahsin Series ${n}`, series: null, category: 'Koko', price: 1, is_published: true, jenis_kain: { name: 'A-02' } })),
  { id: 'kandora', name: 'Kandora Sand Beige', series: null, category: 'Kandora', price: 1, is_published: true },
];
const baris = (cari?: string) => (buildProductText({ produkJson: { items }, varianJson: { items: [] }, cari, limit: 9, academyPhotos: buildAcademyPhotoMap(academy), academyVideos: buildAcademyVideoMap(academy), academyProducts: buildAcademyProductMap(academy) }) as string).split('\n').filter((x) => x.startsWith('•'));
const media = (x: string) => [x.match(/foto: (\S+)/)?.[1] || '', x.match(/video: (\S+)/)?.[1] || ''];
assert.deepEqual(baris().map(media), [['black-panjang.png', 'black.mp4'], ['', ''], ['sand-panjang.png', 'sand.mp4'], ['sand-pendek.png', ''], ['kandora-sand.png', '']]);
assert.deepEqual(baris('koko sand beige').map(media), [['sand-panjang.png', 'sand.mp4'], ['sand-pendek.png', '']]);
console.log('OK');
