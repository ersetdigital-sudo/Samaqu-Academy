import assert from 'node:assert/strict';
import { findStockShortages, stockShortageText } from '../supabase/functions/wa-agent/stock-guard.ts';
const variants = [
  { product_id: 'thobe-broken-white-jiharkah', color: 'default', stock_efektif: { XL: 0, XS: 8, M: 0, L: 0, S: 2, XXL: 0 } },
  { product_id: 'thobe-deep-maroon-jiharkah', color: 'default', stock_efektif: { M: 3, S: 4, XS: 6 } },
  { product_id: 'cover-hanger', color: 'Cover Thobe + Hanger', stock_efektif: { 'ALL SIZE': 175 } },
];
const bw = { product_id: 'thobe-broken-white-jiharkah', product_name: 'Thobe Broken White Jiharkah', color: 'default', quantity: 1 };
const dm = { product_id: 'thobe-deep-maroon-jiharkah', color: 'default', quantity: 1 };
const kasus = findStockShortages([{ ...dm, size: 'M' }, { ...bw, size: 'M' }], variants);
assert.equal(kasus.length, 1);
assert.deepEqual(kasus[0].ready, ['XS', 'S']);
assert.match(stockShortageText(kasus), /Broken White Jiharkah size M: HABIS\. Size yang masih ada: XS, S/);
assert.equal(findStockShortages([{ ...bw, size: 'S' }], variants).length, 0);
assert.equal(findStockShortages([{ ...bw, size: 'S', quantity: 3 }], variants)[0].stock, 2);
assert.equal(findStockShortages([{ ...bw, size: 'S' }, { ...bw, size: 'S' }, { ...bw, size: 'S' }], variants).length, 1);
assert.equal(findStockShortages([{ product_id: 'cover-hanger', size: 'ALL SIZE', color: 'Cover Thobe + Hanger', quantity: 1 }], variants).length, 0);
assert.equal(findStockShortages([{ product_id: 'tidak-ada', size: 'M' }], variants).length, 0);
assert.equal(findStockShortages([{ ...bw, size: 'XXXL' }], variants).length, 0);
assert.equal(findStockShortages([{ ...bw, size: 'M' }], []).length, 0);
console.log('stock-guard OK');
assert.match(stockShortageText(kasus, { sudahTransfer: true }), /SUDAH transfer.*teruskan_admin/);
assert.doesNotMatch(stockShortageText(kasus), /SUDAH transfer/);
console.log('stock-guard transfer OK');
