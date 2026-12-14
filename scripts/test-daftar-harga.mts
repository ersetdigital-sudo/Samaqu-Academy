// npx tsx scripts/test-daftar-harga.mts
import assert from 'node:assert/strict';
import { daftarHargaKepanjangan as k } from '../supabase/functions/wa-agent/price-guard.ts';

assert.match(k('Navy Jiharkah Rp359.000, Nahawand Rp359.000, Imron Rp374.000, Bayati Rp374.000, Karim Rp374.000.')!, /DITOLAK/);
assert.equal(k('B-01: Rp359.000 - 374.000\nC-01: Rp284.000 - 299.000\nMau yang mana Ka?'), null);
assert.equal(k('J&T EZ Rp12.600, ECO Rp9.000, HBO Rp30.000, Cargo Rp40.000, Gosend Rp25.000'), null);
assert.equal(k('INVOICE PESANAN SAMAQU\nRp374.000\nRp374.000\nRp359.000\nRp359.000\nRp299.000'), null);
assert.equal(k('2 x Thobe x1 - Rp374.000\nRp374.000 Rp374.000 Rp374.000 Rp374.000 Rp374.000'), null);
console.log('OK');
