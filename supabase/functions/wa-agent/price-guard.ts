/**
 * Pengaman harga (3 Des 2026): bot menulis "Karim B-02 Rp399.000, Nahawand B-01 Rp359.000" untuk Deep Maroon, padahal
 * 414.000 dan 399.000 (harga warna lain terbawa). Dua lapis: tabel harga per warna di konteks, dan pengecekan sebelum kirim.
 *
 * Batas: yang dicek hanya "series ... Rp" saat warnanya jelas. Harga tanpa nama series, atau series ditulis SESUDAH
 * angkanya, lolos. Warna tidak jelas = lolos (jangan memblokir balasan benar).
 */
export interface PriceRow {
  category: string;
  color: string;
  series: string;
  kain: string;
  price: number;
}

export function priceRows(items: any[]): PriceRow[] {
  return (items || []).flatMap((p) => {
    const category = String(p?.category || '').trim();
    const series = String(p?.series || '').trim();
    const name = String(p?.name || '').trim();
    const price = Number(p?.price) || 0;
    if (!p?.is_published || !series || !price || !category) return [];
    // Kode kain di nama ("Abu Silver C-01") dibuang: customer dan bot cuma menyebut warnanya (14 Des 2026).
    const color = name.replace(new RegExp(`^${category}\\s+`, 'i'), '').replace(new RegExp(`\\s+\\(?${series}\\)?$`, 'i'), '').replace(/\s+[A-Z]-\d{2}$/i, '').trim();
    return color ? [{ category, color, series, kain: String(p?.jenis_kain?.name || p?.kain || '').trim(), price }] : [];
  });
}

const rp = (n: number) => `Rp${n.toLocaleString('id-ID')}`;

export function priceTable(rows: PriceRow[]): string {
  const colors = new Map<string, Map<string, string[]>>();
  for (const r of rows) {
    const key = `${r.category} ${r.color}`;
    const label = `${rp(r.price)}${r.kain ? ` kain ${r.kain}` : ''}`;
    if (!colors.has(key)) colors.set(key, new Map());
    const group = colors.get(key)!;
    group.set(label, [...(group.get(label) || []), r.series]);
  }
  if (!colors.size) return '';
  const lines = [...colors].map(([key, group]) => `${key}: ${[...group].map(([label, s]) => `${s.join('/')} ${label}`).join('; ')}`);
  return `DAFTAR HARGA RESMI HARI INI (harga BERBEDA per warna dan series; pakai persis dari baris warnanya, jangan dari warna lain):\n${lines.join('\n')}`;
}

const has = (text: string, word: string) => new RegExp(`(?<![a-z])${word.toLowerCase()}(?![a-z])`).test(text);

/**
 * Balasan yang mendaftar harga satu per varian (kasus 14 Des 2026: 12 harga dalam satu pesan) ditolak.
 * Hanya harga produk (>= Rp200.000) yang dihitung, jadi daftar ongkir lolos; invoice/rekap juga lolos.
 */
export function daftarHargaKepanjangan(message: string): string | null {
  const text = String(message || '');
  if (/invoice|^\s*total\b|\sx\d+\b/im.test(text)) return null;
  const harga = [...text.matchAll(/rp\s?(\d{1,3}(?:\.\d{3})+)/gi)].filter((m) => Number(m[1].replace(/\./g, '')) >= 200000);
  return harga.length > 4
    ? 'DITOLAK: balasan terlalu panjang, jangan mendaftar harga satu per model. Ringkas jadi rentang per kain (mis. "B-01: Rp359.000 - 374.000"), maksimal 4 harga, lalu SATU pertanyaan pilihan. Harga per model disebut setelah customer memilih.'
    : null;
}

/** null = aman. Selain itu kalimat galat untuk model, berisi harga yang benar. `chat` urut lama → baru. */
export function wrongPrice(message: string, chat: string[], rows: PriceRow[]): string | null {
  const colors = [...new Set(rows.map((r) => r.color))];
  const colorsIn = (t: string) => colors.filter((c) => has(t, c));
  const text = String(message || '').toLowerCase().replace(/~[^~\n]*~/g, ' ');
  // shortcut: 3XL punya harga sendiri yang tidak ada di tabel ini; cek per ukuran kalau ukuran lain ikut punya harga khusus.
  if (/\b(?:3xl|xxxl)\b/i.test([text, ...chat.slice(-6)].join('\n'))) return null;
  const own = colorsIn(text);
  const earlier = [...chat].reverse().map((l) => colorsIn(l.toLowerCase())).find((c) => c.length) || [];

  for (const line of text.split('\n')) {
    if (/\sx\d+\b/.test(line)) continue; // baris rekap: harga x jumlah, dihitung server
    let from = 0;
    for (const m of line.matchAll(/rp\s?(\d{1,3}(?:\.\d{3})+)/g)) {
      const part = line.slice(from, m.index);
      from = m.index! + m[0].length;
      const price = Number(m[1].replace(/\./g, ''));
      if (price < 200000 || /total|ongkir|selisih|diskon|hemat|potong|transfer|refund|kurang/.test(part)) continue;
      const inPart = colorsIn(part);
      const scope = inPart.length ? inPart : own.length ? own : earlier;
      if (scope.length !== 1) continue;
      const kain = part.match(/\b[ab]-0\d\b/g) || [];
      for (const series of new Set(rows.map((r) => r.series))) {
        if (!has(part, series)) continue;
        const match = rows.filter((r) => r.color === scope[0] && r.series === series && (!has(text, 'kandora') || r.category === 'Kandora'));
        if (!match.length) continue;
        const priceOk = match.some((r) => r.price === price);
        const kainOk = kain.length !== 1 || match.some((r) => !r.kain || r.kain.toLowerCase() === kain[0]);
        if (!priceOk || !kainOk) {
          const right = match.map((r) => `${r.category} ${r.color} ${r.series} ${rp(r.price)} kain ${r.kain}`).join(' atau ');
          return `DITOLAK: harga/kain salah di pesanmu. Yang benar: ${right}. Perbaiki SEMUA harga dari DAFTAR HARGA RESMI untuk warna ${scope[0]}, lalu kirim ulang.`;
        }
      }
    }
  }
  return null;
}
