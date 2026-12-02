import assert from 'node:assert/strict';
import { alamatTerakhir } from '../supabase/functions/_shared/wa/tools-core.mjs';

const base = { status: 'selesai', customer_name: 'Contoh', shipping_address: 'Jl. Uji 1 36129', shipping_city: 'Kota Baru, Jambi', shipping_province: 'Jambi' };
const hasil = alamatTerakhir([
  { ...base, order_number: 'BATAL', status: 'dibatalkan' },
  { ...base, order_number: 'RESELLER', reseller_id: 'r1' },
  { ...base, order_number: 'PAKAI', order_items: [{ product_name: 'Thobe', color: 'default', size: 'M' }] },
]);
assert.match(hasil, /dari PAKAI/);
assert.match(hasil, /Kecamatan Kota Baru, Jambi, Jambi, 36129/);
assert.match(hasil, /Terakhir beli: Thobe M/);
assert.doesNotMatch(hasil, /Belum ada/);
assert.match(alamatTerakhir([{ ...base, order_number: 'X', shipping_address: 'Jl. Uji', shipping_province: '' }]), /Belum ada: provinsi, kode pos/);
assert.equal(alamatTerakhir([{ ...base, status: 'pending' }]), '');
assert.equal(alamatTerakhir([]), '');
console.log('alamat terakhir: semua lulus');
