// npx tsx scripts/test-foto-contoh.mts  (kasus nyata 14 Des 2026: foto navy dikirim sebagai "Abu Silver dan Beige")
import assert from 'node:assert/strict';
import { fotoContohBerwarna } from '../supabase/functions/wa-agent/media-pairing.ts';
import { priceRows, wrongPrice } from '../supabase/functions/wa-agent/price-guard.ts';
import { buildAcademyPhotoMap, lookupMedia } from '../supabase/functions/_shared/wa/tools-core.mjs';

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
console.log('OK');
