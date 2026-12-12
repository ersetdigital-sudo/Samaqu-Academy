/**
 * Persona bot: toleransi lebih bayar sampai Rp1.000 (12 Des 2026).
 *
 * Kode pagarnya ada di `wa-agent/nominal-guard.ts` (batas = TOLERANSI_LEBIH_BAYAR). Persona produksi (DB) harus
 * selaras: lebih bayar sampai Rp1.000 = catat closing; di atas itu / kurang bayar = teruskan_admin.
 *
 * PENGGANTIAN SEMPIT: tiga potongan di "## Gambar & bukti transfer"; sisa persona tidak disentuh.
 * Tiap potongan lama HARUS ada tepat satu kali, kalau tidak skrip berhenti tanpa menulis.
 *
 *   node supabase/rollback/20261212_persona_lebih_bayar.mjs dry        # tampilkan diff, TIDAK menulis
 *   node supabase/rollback/20261212_persona_lebih_bayar.mjs apply      # simpan cadangan lalu tulis
 *   node supabase/rollback/20261212_persona_lebih_bayar.mjs rollback   # kembalikan potongan ke teks lama
 *
 * Kredensial dibaca dari env ACADEMY_SUPABASE_URL + ACADEMY_SERVICE_ROLE_KEY (atau dari file env di
 * ENV_FILE=... bila ada). Cadangan persona lengkap (mode apply) ditulis ke BACKUP_FILE=... (simpan DI LUAR repo).
 * JANGAN menjalankan scripts/sync-wa-knowledge.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const mode = process.argv[2] || 'dry';
if (!['dry', 'apply', 'rollback'].includes(mode)) throw new Error('mode: dry | apply | rollback');

function loadEnv() {
  const env = { ...process.env };
  const file = process.env.ENV_FILE;
  if (file && fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const i = line.indexOf('=');
      env[line.slice(0, i)] ??= line.slice(i + 1).replace(/^"|"$/g, '');
    }
  }
  return env;
}
const env = loadEnv();
const base = String(env.ACADEMY_SUPABASE_URL || '').replace(/\/+$/, '');
const key = String(env.ACADEMY_SERVICE_ROLE_KEY || '');
if (!base || !key) throw new Error('ACADEMY_SUPABASE_URL / ACADEMY_SERVICE_ROLE_KEY belum diisi');
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

// Teks ASCII saja (tanpa tanda kutip melengkung, panah, atau simbol) supaya persona tidak berisi karakter aneh.
const NL = String.fromCharCode(10);
const SWAPS = [
  {
    // Urutan wajib langkah 1: syarat bukti valid.
    lama: '1. Bukti valid (nominal SAMA dengan total terakhir, rekening tujuan BSI 7153280058) DAN data',
    baru: '1. Bukti valid (nominal SAMA dengan total terakhir, atau lebih bayar SAMPAI Rp1.000; rekening tujuan BSI 7153280058) DAN data',
  },
  {
    // Kapan memakai kalimat "sudah kami terima".
    lama: 'Bukti transfer, nominal SAMA dengan total terakhir dan rekening tujuan BSI 7153280058.',
    baru: 'Bukti transfer, nominal SAMA dengan total terakhir (atau lebih bayar SAMPAI Rp1.000) dan rekening tujuan BSI 7153280058.',
  },
  {
    // Nominal beda: dipecah jadi lebih bayar kecil (closing) vs di atas batas / kurang bayar (eskalasi).
    lama: [
      'Nominal beda / rekening lain / tidak terbaca -> "Terima kasih Ka. Biar tidak salah, nominal di',
      'buktinya saya bantu koordinasikan dengan tim admin kami ya." dan JANGAN catat closing.',
    ].join(NL),
    baru: [
      'Lebih bayar SAMPAI Rp1.000 dari total terakhir (rekening tujuan benar): perlakukan seperti nominal SAMA.',
      'Panggil `catat_closing` dengan nominal = angka di bukti APA ADANYA (sistem mencatat total pesanan dan menandai',
      'lebih bayar untuk admin), lalu balas dengan kalimat "sudah kami terima" di atas. Jangan membahas kelebihannya.',
      'Lebih bayar DI ATAS Rp1.000, KURANG bayar berapa pun, rekening lain, atau tidak terbaca -> "Terima kasih Ka. Biar tidak salah, nominal di',
      'buktinya saya bantu koordinasikan dengan tim admin kami ya." dan JANGAN catat closing: panggil `teruskan_admin`',
      '(alasan: "nominal bukti transfer beda dengan total pesanan", sebut nominal bukti dan total tagihan).',
    ].join(NL),
  },
];

const md5 = (text) => crypto.createHash('md5').update(text).digest('hex');
const count = (text, needle) => text.split(needle).length - 1;

const res = await fetch(`${base}/rest/v1/ai_settings?select=behavior,updated_at&id=eq.1`, { headers });
const rows = await res.json();
const behavior = rows?.[0]?.behavior;
const persona = behavior?.systemInstructions;
if (typeof persona !== 'string') throw new Error('persona tidak terbaca');
console.log(`persona sekarang: ${persona.length} karakter, md5 ${md5(persona)}, updated_at ${rows[0].updated_at}`);

const dari = mode === 'rollback' ? 'baru' : 'lama';
const ke = mode === 'rollback' ? 'lama' : 'baru';
let next = persona;
for (const [i, swap] of SWAPS.entries()) {
  const n = count(next, swap[dari]);
  if (n !== 1) {
    console.log(`BERHENTI: potongan ${i + 1} (${dari}) ditemukan ${n} kali, harus tepat 1. Tidak ada yang ditulis.`);
    process.exit(2);
  }
  next = next.replace(swap[dari], () => swap[ke]);
}
if (/[^\x00-\x7F]/.test(SWAPS.map((s) => s.baru).join(''))) throw new Error('teks pengganti memuat karakter non-ASCII');

console.log(`persona sesudah: ${next.length} karakter (${next.length - persona.length >= 0 ? '+' : ''}${next.length - persona.length}), md5 ${md5(next)}`);
for (const [i, swap] of SWAPS.entries()) {
  console.log(`\n--- potongan ${i + 1} ---\n- ${swap[dari].replace(/\n/g, '\n- ')}\n+ ${swap[ke].replace(/\n/g, '\n+ ')}`);
}

if (mode === 'dry') {
  console.log('\nDRY-RUN: tidak ada yang ditulis.');
  process.exit(0);
}

if (mode === 'apply') {
  // Cadangan berisi persona lengkap: simpan di luar repo (repo publik). Atur lewat BACKUP_FILE=...
  const backup = path.resolve(process.env.BACKUP_FILE || '20261212_persona_lebih_bayar_backup.json');
  fs.writeFileSync(backup, JSON.stringify({ md5: md5(persona), updated_at: rows[0].updated_at, systemInstructions: persona }, null, 2));
  console.log(`\ncadangan persona lama: ${backup}`);
}

const patch = await fetch(`${base}/rest/v1/ai_settings?id=eq.1`, {
  method: 'PATCH',
  headers: { ...headers, Prefer: 'return=representation' },
  body: JSON.stringify({ behavior: { ...behavior, systemInstructions: next }, updated_at: new Date().toISOString() }),
});
const out = await patch.json();
if (!patch.ok) throw new Error(`gagal menulis: HTTP ${patch.status} ${JSON.stringify(out).slice(0, 300)}`);
const verify = out?.[0]?.behavior?.systemInstructions;
console.log(`\nterverifikasi di DB: ${verify === next ? 'SAMA dengan yang ditulis' : 'BEDA!'} (${verify?.length} karakter, md5 ${md5(String(verify))})`);
console.log(/Ã|Â|�/.test(String(verify)) ? 'PERINGATAN: ada karakter aneh' : 'tidak ada karakter aneh (Ã / Â)');
