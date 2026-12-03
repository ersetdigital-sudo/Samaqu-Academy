import assert from 'node:assert/strict';
import { pelangganDariNama } from '../supabase/functions/_shared/wa/tools-core.mjs';

const n = (v: unknown) => String(v || '').replace(/\D/g, '').replace(/^(62|0)/, '0');
const o = (customer_name: string, customer_whatsapp: string, extra = {}) => ({ customer_name, customer_whatsapp, shipping_city: 'Kalideres, Jakarta Barat', created_at: '2026-12-03', ...extra });
const orders = [o('Sadam Husain Wahid', '087800000001'), o('SADAM', '+62 878-0000-0001'), o('Sadam Putra', '081200000002'), o('Sadam Toko', '081200000003', { reseller_id: 'x' })];
assert.equal(pelangganDariNama(orders, 'sadam', n).length, 2);
assert.deepEqual(pelangganDariNama(orders, 'wahid sadam', n).map((x) => x.kota), ['Jakarta Barat']);
assert.equal(pelangganDariNama(orders, 'budi', n).length, 0);
assert.equal(pelangganDariNama(orders, '', n).length, 0);
console.log('cari nama: semua lulus');
