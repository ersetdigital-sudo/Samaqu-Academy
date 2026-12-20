/**
 * Alur Pre-Order bot WA (20 Des 2026): bot melayani seperti biasa sampai customer transfer, invoice Pre-Order dibuat server
 * (rekap_pesanan dengan preorder:true), lalu data diteruskan ke admin lewat teruskan_admin yang menginput PO di ops.
 *
 * Tiga penggantian SEMPIT (tiap teks lama harus ditemukan tepat satu kali, kalau tidak berhenti):
 *  1. memory_items "Variasi Jawaban: Tanya Restock / Ukuran Kosong": bagian "Kalau customer mau Pre-Order ..."
 *  2. ai_settings.behavior.systemInstructions: butir "Customer MAU Pre-Order: ..."
 *  3. ai_settings.behavior.systemInstructions: daftar oper-admin "Customer sudah mau Pre-Order (catat manual di ops)"
 *
 * Pakai:  node supabase/rollback/20261220_memori_preorder_alur.mjs            (dry-run, tidak menulis apa pun)
 *         node supabase/rollback/20261220_memori_preorder_alur.mjs apply      (cadangan ke folder backups, lalu tulis)
 *         node supabase/rollback/20261220_memori_preorder_alur.mjs rollback   (kembalikan dari cadangan)
 * Kunci dibaca dari tools/mcp-samaqu/.env (tidak pernah dicetak).
 */
import fs from 'node:fs';
import path from 'node:path';

const MODE = process.argv[2] || 'dry';
const ENV_FILE = process.env.LAPORAN_ENV || 'C:/Users/DELL/Downloads/Samaqu/tools/mcp-samaqu/.env';
const BACKUP = 'C:/Users/DELL/Downloads/Samaqu/backups/memori-preorder-2026-12-20.json';
const env = Object.fromEntries(
  fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
  }),
);
const H = { apikey: env.ACADEMY_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.ACADEMY_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
const api = (p, init = {}) => fetch(`${env.ACADEMY_SUPABASE_URL}/rest/v1/${p}`, { headers: { ...H, Prefer: 'return=representation' }, ...init });

// ── teks baru ──
const MEMORI_BARU = `Kalau customer mau Pre-Order (bot melayani seperti biasa sampai customer transfer; admin yang menginput PO di ops):
- Pre-Order BISA untuk thobe Superblack, Broken White, Latte, Deep Maroon (kain B-01/B-02). Jangan pernah bilang "pre-order belum/tidak bisa". Kain C-01 belum termasuk PO. Hasil cari_produk menandai produk yang boleh PO dengan "PRE-ORDER: BISA".
- Kumpulkan data: produk, warna, size, jumlah, nama penerima, alamat lengkap sampai kecamatan. Lalu panggil rekap_pesanan dengan preorder: true pada item PO. Server menghitung total, DP 50% (dari total termasuk ongkir), sisa, dan menyusun INVOICE PESANAN PRE-ORDER lengkap dengan rekening. Kirim persis seperti hasilnya.
- JANGAN panggil catat_closing untuk Pre-Order (stok kosong akan ditolak). Boleh campur barang ready + PO dalam satu pesanan; DP 50% dihitung dari total semuanya.
- Setelah customer transfer dan mengirim bukti: cek nominal = DP 50% atau lunas sesuai invoice. Lalu panggil teruskan_admin dengan alasan "customer mau Pre-Order" berisi: produk/warna/kain/size/jumlah, nama, alamat lengkap + kecamatan/kota/provinsi/kode pos, kurir + ongkir, DP atau lunas + nominal yang ditransfer. Server melampirkan invoice PO ke pesan admin. Setelah itu balas: "Pesanan pre-ordernya saya bantu koordinasikan dengan tim admin ya, nanti dilanjutkan di chat ini."
- Jangan menulis "sudah diteruskan", jangan janji kapan dikabari, dan jangan sebut tanggal kirim selain "21 hari".`;
const PERSONA_PO_BARU = `- Customer MAU Pre-Order: layani seperti biasa sampai invoice Pre-Order (rekap_pesanan dengan preorder: true) dan sampai customer transfer; baru setelah bukti transfer masuk panggil teruskan_admin dan balas "Pesanan pre-ordernya saya bantu koordinasikan dengan tim admin ya, nanti dilanjutkan di chat ini." (aturan PO lengkap di memory "Variasi Jawaban: Tanya Restock / Ukuran Kosong").`;

const ganti = (teks, lama, baru, label) => {
  const n = teks.split(lama).length - 1;
  if (n !== 1) throw new Error(`${label}: teks lama ditemukan ${n}x (harus tepat 1x). Dihentikan, tidak ada yang ditulis.`);
  return teks.replace(lama, () => baru);
};

const mem = (await (await api("memory_items?select=id,title,version,status,content&title=eq.Variasi%20Jawaban%3A%20Tanya%20Restock%20%2F%20Ukuran%20Kosong&status=eq.published")).json());
if (!Array.isArray(mem) || mem.length !== 1) throw new Error('memori Tanya Restock tidak ditemukan tepat satu');
const ai = (await (await api('ai_settings?select=id,behavior&id=eq.1')).json())[0];
if (!ai) throw new Error('ai_settings id=1 tidak ditemukan');

if (MODE === 'rollback') {
  const b = JSON.parse(fs.readFileSync(BACKUP, 'utf8'));
  const r1 = await api(`memory_items?id=eq.${b.memory.id}`, { method: 'PATCH', body: JSON.stringify({ content: b.memory.content }) });
  const r2 = await api('ai_settings?id=eq.1', { method: 'PATCH', body: JSON.stringify({ behavior: b.behavior }) });
  console.log('rollback memori:', r1.status, '| persona:', r2.status);
  process.exit(0);
}

const memLama = mem[0].content;
const iPO = memLama.indexOf('Kalau customer mau Pre-Order (sementara menu PO bot belum ada):');
if (iPO < 0) throw new Error('bagian "Kalau customer mau Pre-Order (sementara menu PO bot belum ada)" tidak ditemukan di memori');
const blokLama = memLama.slice(iPO);
const memBaru = memLama.slice(0, iPO) + MEMORI_BARU + '\n';

const instr = String(ai.behavior?.systemInstructions || '');
// Persona di DB punya pemenggalan baris di tengah kalimat: cocokkan dengan spasi/baris baru yang fleksibel.
const longgar = (kalimat) => new RegExp(kalimat.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'));
const temu = (teks, kalimat, label) => {
  const cocok = teks.match(new RegExp(longgar(kalimat).source, 'g')) || [];
  if (cocok.length !== 1) throw new Error(`${label}: ditemukan ${cocok.length}x (harus tepat 1x). Dihentikan, tidak ada yang ditulis.`);
  return cocok[0];
};
const persona1Lama = temu(
  instr,
  '- Customer MAU Pre-Order: kumpulkan data, panggil teruskan_admin, lalu balas "Pesanan pre-ordernya saya bantu koordinasikan dengan tim admin ya, nanti dilanjutkan di chat ini." (aturan PO lengkap di memory "Variasi Jawaban: Tanya Restock / Ukuran Kosong").',
  'persona butir PO',
);
const persona2Lama = temu(instr, 'Customer sudah mau Pre-Order (catat manual di ops)', 'persona daftar oper admin');
let instrBaru = ganti(instr, persona1Lama, PERSONA_PO_BARU, 'persona butir PO');
instrBaru = ganti(instrBaru, persona2Lama, 'Customer sudah transfer untuk Pre-Order (catat manual di ops)', 'persona daftar oper admin');

const potong = (s, n = 1500) => (s.length > n ? s.slice(0, n) + ` …[+${s.length - n} karakter]` : s);
console.log('=== 1. MEMORI "Tanya Restock / Ukuran Kosong" (v' + mem[0].version + '): bagian yang DIGANTI ===\n' + potong(blokLama));
console.log('\n--- menjadi ---\n' + MEMORI_BARU);
console.log('\n=== 2. PERSONA: butir lama ===\n' + persona1Lama + '\n--- menjadi ---\n' + PERSONA_PO_BARU);
console.log('\n=== 3. PERSONA: "Customer sudah mau Pre-Order (catat manual di ops)" -> "Customer sudah transfer untuk Pre-Order (catat manual di ops)"');
console.log(`\nPanjang memori ${memLama.length} -> ${memBaru.length}; persona ${instr.length} -> ${instrBaru.length} karakter.`);

if (MODE !== 'apply') {
  console.log('\nDRY-RUN: tidak ada yang ditulis. Jalankan dengan argumen "apply" untuk menerapkan.');
  process.exit(0);
}

fs.mkdirSync(path.dirname(BACKUP), { recursive: true });
fs.writeFileSync(BACKUP, JSON.stringify({ at: new Date().toISOString(), memory: { id: mem[0].id, content: memLama }, behavior: ai.behavior }, null, 1));
const r1 = await api(`memory_items?id=eq.${mem[0].id}&version=eq.${mem[0].version}`, { method: 'PATCH', body: JSON.stringify({ content: memBaru }) });
const r2 = await api('ai_settings?id=eq.1', { method: 'PATCH', body: JSON.stringify({ behavior: { ...ai.behavior, systemInstructions: instrBaru } }) });
console.log('DITERAPKAN. Cadangan:', BACKUP, '| memori:', r1.status, '| persona:', r2.status);
