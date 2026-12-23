/**
 * Rekap harus memuat barang yang customer minta (kasus 6 Des 2026: thobe dari tombol pesan hilang, rekap hanya
 * Cover & Hanger Rp63.500, customer sudah transfer). Fungsi murni supaya bisa diuji. Fail-open: kalau permintaan
 * tidak bisa dibaca dari chat, tidak ada yang ditolak.
 */
export type Permintaan = { name: string; series: string; size: string };

const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Permintaan TERAKHIR dari pesan tombol "Halo, saya mau pesan produk:\nThobe X - B-02 - Jiharkah - Ukuran M". */
export function permintaanTerakhir(chatLines: string[]): Permintaan | null {
  for (let i = (chatLines || []).length - 1; i >= 0; i--) {
    const m = /saya mau pesan produk:\s*\n?\s*([^\n]+)/i.exec(String(chatLines[i] || ''));
    if (!m) continue;
    const parts = m[1].split(' - ').map((s) => s.trim());
    if (parts.length < 3) continue;
    const size = /ukuran\s+(\S+)/i.exec(parts[parts.length - 1])?.[1] || '';
    return { name: parts[0], series: parts.length >= 4 ? parts[2] : '', size: size.toUpperCase() };
  }
  return null;
}

/** Ada item rekap untuk produk permintaan itu? */
export function rekapMemuat(p: Permintaan, items: any[], products: Map<string, any>): boolean {
  return (items || []).some((item) => {
    const prod = products.get(String(item?.product_id || ''));
    return prod && norm(prod.name) === norm(p.name) && (!p.series || norm(prod.series) === norm(p.series));
  });
}

const KATEGORI_BAJU = ['thobe', 'kandora', 'koko', 'vest'];

/** Semua item rekap hanya tambahan (cover, kabak, jasa), tanpa baju. Produk tak dikenal dianggap baju (fail-open). */
export const tanpaBaju = (items: any[], products: Map<string, any>): boolean =>
  (items || []).length > 0 && items.every((i) => {
    const prod = products.get(String(i?.product_id || ''));
    return Boolean(prod) && !KATEGORI_BAJU.includes(norm(prod.category));
  });

/** Potong panjang tanpa baju di rekap = baju yang dipotong hilang (kasus 24 Des 2026: Thobe Rp399.000 tidak tertagih). */
export const potongTanpaBaju = (items: any[], products: Map<string, any>, potongPanjang: unknown): boolean =>
  tanpaBaju(items, products) &&
  (Boolean(String(potongPanjang || '').trim()) || items.some((i) => String(i?.product_id || '') === 'jasa-potong-panjang'));

/** Teks rekap terakhir yang pernah dikirim bot di chat. Pembuka lama ("ini rekap pesanannya") dan baru ("ini rinciannya ya Ka") dikenali. */
export const PEMBUKA_REKAP = /ini rekap pesanannya|ini rinciannya ya/i;
export function rekapTerakhirDiChat(chatLines: string[]): string {
  for (let i = (chatLines || []).length - 1; i >= 0; i--) if (PEMBUKA_REKAP.test(String(chatLines[i]))) return String(chatLines[i]);
  return '';
}

export const pesanMenyuruhBayar = (pesan: string): boolean =>
  /transfer ke|rekening|bsi\s*7153/i.test(pesan) || /\btotal(nya)?\b[^\n]{0,25}rp\s?\d/i.test(pesan);

export const rekapMemuatTeks = (p: Permintaan, teksRekap: string): boolean =>
  norm(teksRekap).includes(norm(p.name).replace(/^(thobe|kandora|koko|vest|kabak) /, '')) &&
  (!p.series || norm(teksRekap).includes(norm(p.series)));

export const labelPermintaan = (p: Permintaan) => [p.name, p.series, p.size ? `size ${p.size}` : ''].filter(Boolean).join(' ');

export const pesanRekapKurang = (p: Permintaan) =>
  `Customer tadi meminta "${labelPermintaan(p)}" lewat pesan pesanan, tetapi rekap/tagihan ini tidak memuatnya. ` +
  'Kalau customer masih menginginkannya, masukkan ke items dan susun ulang rekap. ' +
  'Kalau customer sudah mengganti atau membatalkannya, ulangi panggilan dan sebut perubahannya dengan jelas ke customer. Jangan menyuruh transfer dengan total yang tidak memuat barang utamanya.';

export const pesanTanpaBaju =
  'Rekap ini hanya berisi barang tambahan (Cover & Hanger, Kabak, atau jasa), tanpa baju. Baca lagi chatnya: kalau customer juga ' +
  'memesan baju (thobe/kandora/koko/vest), masukkan ke items. Kalau belum jelas, tanyakan barang utamanya dulu. ' +
  'Kalau customer memang hanya ingin barang tambahan ini, ulangi panggilan dan tulis jelas isi pesanannya ke customer.';

export const pesanPotongTanpaBaju =
  'DITOLAK: ada potong panjang tetapi tidak ada baju di items, jadi baju yang dipotong belum tertagih. ' +
  'Baca lagi chatnya dan masukkan bajunya (thobe/kandora/koko/vest) ke items. Kalau tidak yakin baju dan ukurannya yang mana, ' +
  'tanyakan ke customer. Kalau customer hanya ingin jasa potong untuk baju yang sudah dibeli, panggil teruskan_admin. ' +
  'Jangan mengirim total atau rekening dulu.';
