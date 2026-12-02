import assert from 'node:assert/strict';
import { adaFotoBukti, mengakuTerimaBukti } from '../supabase/functions/wa-agent/closing-guard.ts';
import { collectProofs, resolveProofInboxId } from '../supabase/functions/wa-agent/history.ts';

const tanpa = collectProofs([{ id: 'a', sender: '6285837801407', message: 'Sudah', riwayat: [{ id: 'b', message: 'ECO' }] }]);
assert.equal(adaFotoBukti(tanpa.mediaIds, resolveProofInboxId({ nomor: '085837801407', inbox_id: 'a' }, tanpa).inbox_id), false);
const ada = collectProofs([{ id: 'a', sender: '6285837801407', message: 'sudah', riwayat: [{ id: 'f', media_key: 'x' }] }]);
assert.equal(adaFotoBukti(ada.mediaIds, resolveProofInboxId({ nomor: '085837801407', inbox_id: 'a' }, ada).inbox_id), true);

assert.equal(mengakuTerimaBukti('Alhamdulillah, bukti transfernya sudah kami terima ya Ka'), true);
assert.equal(mengakuTerimaBukti('Bukti transfer Rp389.600-nya sudah kami terima'), true);
assert.equal(mengakuTerimaBukti('Kirim bukti transfernya ke sini, insyaAllah langsung kami proses.'), false);
assert.equal(mengakuTerimaBukti('Bukti transfernya belum kami terima ya Ka'), false);
console.log('wajib foto: semua lulus');
