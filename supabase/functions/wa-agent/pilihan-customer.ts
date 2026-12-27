/**
 * Catatan "pilihan customer saat ini" yang dibuat KODE dari tulisan customer (bukan oleh model).
 * Tujuannya: warna, kain, dan series yang sedang dibahas tidak hilang saat customer menjawab singkat
 * ("Xs yg putih", "Yg M B01"). Murni (tanpa jaringan) supaya bisa diuji.
 */

export interface Pilihan {
  /** Warna yang paling baru disebut (terbaru di belakang). */
  warna: string[];
  /** Kain yang paling baru disebut, mis. "B-01". Biasanya satu. */
  kain: string[];
  series: string[];
}

const WARNA: Array<[RegExp, string]> = [
  [/\b(?:putih|broken white|white)(?:nya)?\b/i, 'Broken White'],
  [/\b(?:hitam|superblack|super black)(?:nya)?\b/i, 'Superblack'],
  [/\bnavy\b|\bbiru dongker\b/i, 'Navy'],
  [/\bdeep maroon\b/i, 'Deep Maroon'],
  [/\bmaroon\b|\bmarun\b/i, 'Maroon'],
  [/\bcinnamon\b/i, 'Cinnamon'],
  [/\bbeige\b|\bkrem\b|\bcream\b/i, 'Beige'],
  [/\babu silver\b|\bsilver\b/i, 'Abu Silver'],
  [/\bsoft grey\b/i, 'Soft Grey'],
  [/\bcharcoal\b/i, 'Charcoal Grey'],
  [/\bcoffee brown\b|\bcoklat\b|\bcokelat\b/i, 'Coffee Brown'],
  [/\bgrey indigo\b|\bindigo\b/i, 'Grey Indigo'],
  [/\blatte\b/i, 'Latte'],
];

const SERIES = ['Jiharkah', 'Imron', 'Bayati', 'Nahawand', 'Karim', 'Imalah'];

/** B01, b-01, C 01, CO1 (huruf O salah ketik), A02 -> "B-01" dst. */
export function kainDariTeks(text: string): string[] {
  const hasil: string[] = [];
  for (const m of String(text || '').matchAll(/\b([abc])[\s-]?[0o]([12])\b/gi)) {
    hasil.push(`${m[1].toUpperCase()}-0${m[2]}`);
  }
  return hasil;
}

function urutan(text: string): Array<{ pos: number; jenis: 'warna' | 'series'; nilai: string }> {
  const out: Array<{ pos: number; jenis: 'warna' | 'series'; nilai: string }> = [];
  for (const [re, nama] of WARNA) {
    const m = re.exec(text);
    if (m) out.push({ pos: m.index, jenis: 'warna', nilai: nama });
  }
  for (const nama of SERIES) {
    const m = new RegExp(`\\b${nama}\\b`, 'i').exec(text);
    if (m) out.push({ pos: m.index, jenis: 'series', nilai: nama });
  }
  return out.sort((a, b) => a.pos - b.pos);
}

/** `pesanCustomer` urut lama -> baru. Sebutan terbaru menggeser yang lama (maksimal 2 warna, 1 kain, 2 series). */
export function ringkasPilihan(pesanCustomer: string[]): Pilihan {
  const warna: string[] = [];
  const kain: string[] = [];
  const series: string[] = [];
  const dorong = (list: string[], nilai: string, maks: number) => {
    const i = list.indexOf(nilai);
    if (i >= 0) list.splice(i, 1);
    list.push(nilai);
    while (list.length > maks) list.shift();
  };
  for (const teks of pesanCustomer) {
    for (const item of urutan(String(teks || ''))) dorong(item.jenis === 'warna' ? warna : series, item.nilai, 2);
    for (const k of kainDariTeks(teks)) dorong(kain, k, 1);
  }
  return { warna, kain, series };
}

const TUNJUK = /\b(?:yg|yang|mau|ambil)\s+(?:ini|itu|tadi)\b|^(?:ini|itu)\s+(?:aja|saja)\b/i;

export interface BalasanKami {
  teks: string;
  foto: boolean;
}

/**
 * Customer menjawab "yg ini aja" padahal lebih dari satu series/warna sedang dibahas. Fonnte tidak mengirim info kutipan,
 * jadi bot tidak tahu foto mana yang dikutip: harus bertanya, bukan menebak (27 Des 2026: Imalah dijawab Nahawand).
 * `balasan` urut lama -> baru. Hasil: daftar pilihan yang membingungkan, atau kosong kalau jelas.
 */
export function pilihanKabur(pesan: string, balasan: BalasanKami[]): string[] {
  const teks = String(pesan || '').trim();
  if (!TUNJUK.test(teks) || teks.split(/\s+/).length > 8 || urutan(teks).length) return [];
  const series = (t: string) => SERIES.filter((s) => new RegExp(`\\b${s}\\b`, 'i').test(t));
  const warna = (t: string) => [...new Set(WARNA.filter(([re]) => re.test(t)).map(([, n]) => n))];
  const terakhir = balasan[balasan.length - 1];
  // Baru saja dikirimi satu foto dan hanya itu yang disebut: "yg ini" jelas.
  if (terakhir?.foto && series(terakhir.teks).length === 1 && warna(terakhir.teks).length <= 1) return [];
  const dekat = balasan.slice(-6);
  const semuaSeries = [...new Set(dekat.flatMap((b) => series(b.teks)))];
  if (semuaSeries.length > 1) return semuaSeries;
  const semuaWarna = [...new Set(dekat.filter((b) => b.foto).flatMap((b) => warna(b.teks)))];
  return semuaWarna.length > 1 ? semuaWarna : [];
}

/** Balasan yang memastikan pilihan: menyebut minimal dua kandidat, atau bertanya "yang mana". */
export function sudahMemastikan(balasan: string, kandidat: string[]): boolean {
  const kecil = balasan.toLowerCase();
  return /(?:yang|yg) mana/i.test(balasan) || kandidat.filter((k) => kecil.includes(k.toLowerCase())).length > 1;
}

export const pesanPilihanKabur = (kandidat: string[]) =>
  `[PILIHAN BELUM JELAS] Customer menjawab "yang ini", tapi yang sedang dibahas lebih dari satu: ${kandidat.join(', ')}. ` +
  'Mungkin ia mengutip foto yang tidak terlihat olehmu. JANGAN menebak dan jangan menyiapkan pesanan atau menawarkan barang lain dulu. ' +
  'Balas SATU pertanyaan singkat yang menyebut pilihannya beserta cirinya, mis. "Biar nggak salah, yang Kaka pilih Navy Imalah yang ada pin besinya atau Navy Nahawand yang polos Ka?"';

/** Customer sendiri bilang pernah belanja (mungkin lewat nomor lain): jangan sebut "pembelian pertama". */
export function mengakuPernahBeli(pesanCustomer: string[]): boolean {
  return pesanCustomer.some((t) =>
    /(?<!(?:belum|belom|blm|gak|ga|nggak|ngga|ndak|tidak|tdk)\s)\b(?:pernah|sering)\s+(?:beli|belanja|order|pesan)\b|\b(?:udah|sudah|udh|sdh)\s+\d+\s*(?:x|kali)\b/i.test(String(t || '')),
  );
}

export const PESAN_PERNAH_BELI =
  '[BUKAN PEMBELIAN PERTAMA] Customer ini bilang sudah pernah belanja. Jangan menyebut "pembelian pertama" atau menjanjikan free Cover + Hanger. Tulis ulang tanpa itu.';

export function pilihanSebagaiTeks(p?: Pilihan): string {
  if (!p) return '';
  const bagian = [
    p.warna.length ? `warna=${p.warna.join(' / ')}` : '',
    p.kain.length ? `kain=${p.kain.join(' / ')}` : '',
    p.series.length ? `series=${p.series.join(' / ')}` : '',
  ].filter(Boolean);
  if (!bagian.length) return '';
  return (
    `PILIHAN CUSTOMER SAAT INI (dibaca kode dari chat, sebutan terbaru menang): ${bagian.join('; ')}. ` +
    'Setiap cek stok/ketersediaan WAJIB memakai warna dan kain ini (isi parameter cari dan kain di cari_produk). ' +
    'Warna "putih" = Broken White, "hitam" = Superblack. Kalau customer menyebut warna/kain baru, yang baru yang berlaku. ' +
    'Kalau warna atau kain belum jelas, tanya dulu, jangan menebak.'
  );
}
