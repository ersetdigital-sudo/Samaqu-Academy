/** Uji pagar perawatan kain (chat 27 Des 2026). Jalankan: npx tsx scripts/test-perawatan.mts */
import assert from 'node:assert/strict';
(globalThis as any).Deno = { env: { get: () => undefined } };
const { cekPerawatan } = await import('../supabase/functions/wa-agent/reply-guards.ts');
const { executeTool } = await import('../supabase/functions/wa-agent/tools.ts');
const SALAH = 'Cuci pakai air dingin atau biasa saja.\n\nKalau mau, saya kirimkan video singkat cara perawatannya Ka?';
const BENAR = 'Cukup cuci tangan atau dry clean Ka, jangan diperas terlalu kuat. Jemurnya di tempat teduh, terus setrika pakai suhu sedang ya.';
assert.match(cekPerawatan(SALAH)!, /TIDAK ADA/);
assert.match(cekPerawatan('Kalau dicuci pakai mesin juga boleh yang lembut.')!, /cuci mesin/);
for (const aman of [BENAR, 'Paling aman cuci tangan, jangan pakai mesin Ka.', 'Mau sekalian sama kabaknya Ka? Saya kirim videonya ya Ka kalau mau lihat.', 'Bisa ditukar selama belum dipakai atau dicuci Ka.']) assert.equal(cekPerawatan(aman), null, aman);
const ID = 'aaaaaaaa-0000-0000-0000-000000000001', nomor = '628111111111';
const c: any = { dry: true, senders: new Map([[ID, nomor]]), handled: new Set(), outbox: [] };
const kirim = (pesan: string) => executeTool('kirim_wa', JSON.stringify({ nomor, inbox_id: ID, pesan }), c);
assert.equal((await kirim(SALAH)).isError, true);
assert.notEqual((await kirim(BENAR)).isError, true);
console.log('ok perawatan');
