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
