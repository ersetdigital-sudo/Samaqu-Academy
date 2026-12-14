// npx tsx scripts/test-cover-warna.mts
import assert from 'node:assert/strict';
(globalThis as any).Deno ??= { env: { get: () => '' } };
const { betulkanWarnaCover } = await import('../supabase/functions/wa-agent/closing.ts');

const warna = (items: any[]) => betulkanWarnaCover(items).find((i) => i.product_id === 'cover-hanger')!.color;
const cover = (color?: string) => ({ product_id: 'cover-hanger', color });
assert.equal(warna([{ product_id: 'thobe-navy-jiharkah' }, cover('Cover & Hanger')]), 'Cover Thobe + Hanger');
assert.equal(warna([{ product_id: 'koko-putih' }, cover('default')]), 'Cover Koko + Hanger');
assert.equal(warna([{ product_id: 'koko-putih' }, { product_id: 'thobe-x' }, cover()]), 'Cover Thobe + Hanger');
assert.equal(warna([{ product_id: 'thobe-x' }, cover('Cover Koko + Hanger')]), 'Cover Koko + Hanger');
console.log('OK');
