/** Bot tidak boleh menyebut Pre-Order untuk ukuran yang ada. Kalimat diambil dari pesan bot asli. Jalankan: npx tsx scripts/test-po-ready.mts */
import assert from 'node:assert/strict';
import { poPadahalReady, type StokRow } from '../supabase/functions/wa-agent/stok-guard.ts';

const row = (name: string, series: string, ada: string[], extra: Partial<StokRow> = {}): StokRow =>
  ({ po: true, id: `${name}-${series}`, name, series, kain: 'B-01', category: 'Thobe', ada, semua: ['XS', 'S', 'M', 'L', 'XL', 'XXL'], ...extra });
const stok = [
  row('Thobe Deep Maroon', 'Jiharkah', ['XS', 'L'], { kain: 'B-02' }),
  row('Thobe Deep Maroon', 'Karim', ['M'], { kain: 'B-02' }),
  row('Thobe Superblack', 'Imalah', ['S', 'L']),
  row('Thobe Superblack C-01', 'Imalah', ['M'], { kain: 'C-01', po: false }),
];
const ditahan = (t: string, rows: StokRow[] | undefined = stok) => Boolean(poPadahalReady(t, rows));

// Kasus Hair.
assert.equal(ditahan('Thobe Deep Maroon Jiharkah size XS pre-order Rp399.000\nPotong panjang Rp35.000'), true);
assert.equal(ditahan('Mau saya siapkan Pre-Order Superblack Imalah size L ya Ka?'), true);
// Pre-Order yang benar tetap lolos.
for (const t of [
  'Siap Ka, Thobe Deep Maroon Jiharkah size M saya siapkan pre-order ya.',
  'Thobe Superblack Imalah kain B-01 size M-nya lagi kosong Ka, yang masih ada size S dan L. Mau ambil size L atau pre-order size M Ka?',
  '1 x Thobe Superblack Imalah kain B-01 size M (Pre-Order) Rp374.000',
  'Size M-nya lagi kosong, tapi bisa pre-order, prosesnya 21 hari. Mau saya siapkan size M pre-order ya Ka?',
  'Superblack Imalah size L ready Ka, bukan pre-order.',
  'Thobe Superblack Imalah C-01 size L pre-order ya Ka.',
  'Pre-order prosesnya 21 hari Ka.',
]) assert.equal(ditahan(t), false, t);
// Series tidak disebut dan stoknya beda antar series: tidak pasti, jangan ditahan. Tanpa data stok: lolos.
assert.equal(ditahan('Deep Maroon size XS pre-order ya Ka.'), false);
assert.equal(ditahan('Thobe Deep Maroon Jiharkah size XS pre-order', []), false);
console.log('po-ready OK');
