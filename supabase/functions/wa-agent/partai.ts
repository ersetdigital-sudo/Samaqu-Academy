/**
 * Diskon partai (acc Surya 12 Des 2026): 20-99 pcs = 15%, 100 pcs ke atas = 25%, dari HARGA KATALOG tiap item.
 * Boleh campur size, warna, dan series. Eceran (di bawah 20 pcs) tidak ada diskon.
 *
 * Berlaku untuk SEMUA produk (termasuk Cover & Hanger dan Kabak) KECUALI jasa potong panjang (kategori "Jasa").
 * Pesanan yang kena diskon partai TIDAK mendapat bonus free cover + hanger (aturan dipasang di pemanggil:
 * `rekap_pesanan` dan `closing.ts`).
 *
 * Modul murni (tanpa jaringan): dipakai `rekap_pesanan` (tampilan ke customer) dan `closing.ts` (draft Perlu Review)
 * supaya angkanya selalu sama. Diuji di scripts/test-partai.mts.
 */

/** Dari yang terbesar ke terkecil. Satu-satunya tempat angka batas; persona memuat angka yang sama. */
export const TINGKAT_PARTAI = [
  { min: 100, persen: 25 },
  { min: 20, persen: 15 },
] as const;

/** Satu-satunya yang tidak didiskon: jasa potong panjang. Kategori lain (termasuk yang tak terbaca) ikut. */
const KATEGORI_TIDAK_BERHAK = new Set(['jasa']);

export interface BarisPartai {
  kategori?: unknown;
  quantity: number;
  /** Harga katalog satuan x jumlah. */
  amount: number;
}

export interface DiskonPartai {
  /** Jumlah pcs pakaian yang dihitung. */
  pcs: number;
  /** 0 = tidak ada diskon. */
  persen: number;
  /** Rupiah, dibulatkan. 0 = tidak ada diskon. */
  diskon: number;
}

export const persenPartai = (pcs: number): number => TINGKAT_PARTAI.find((t) => pcs >= t.min)?.persen ?? 0;

export function hitungDiskonPartai(baris: BarisPartai[]): DiskonPartai {
  const berhak = (baris || []).filter((b) => !KATEGORI_TIDAK_BERHAK.has(String(b?.kategori ?? '').trim().toLowerCase()));
  const pcs = berhak.reduce((sum, b) => sum + Math.max(0, Math.round(Number(b.quantity) || 0)), 0);
  const persen = persenPartai(pcs);
  const dasar = berhak.reduce((sum, b) => sum + Math.max(0, Number(b.amount) || 0), 0);
  return { pcs, persen, diskon: persen ? Math.round((dasar * persen) / 100) : 0 };
}

/**
 * Baris untuk `hitungDiskonPartai` dari item pesanan. Harga satuan dibaca persis seperti `rekap_pesanan`:
 * harga varian per size, kalau tidak ada pakai harga produk. Produk tidak dikenal dilewati (fail-open: tanpa diskon).
 */
export function barisPartaiDariItems(
  items: any[],
  products: Map<string, any>,
  variants: Map<string, any>,
): BarisPartai[] {
  return (items || []).flatMap((item) => {
    const id = String(item?.product_id || '').trim();
    const product = products.get(id);
    if (!product) return [];
    const size = String(item?.size || '').toUpperCase();
    const price = Number(variants.get(id)?.prices?.[size]) || Number(product.price) || 0;
    const quantity = Math.max(1, Number(item?.quantity) || 1);
    return [{ kategori: product.category, quantity, amount: price * quantity }];
  });
}

/** Satu baris catatan untuk admin/draft; kosong kalau tidak ada diskon. */
export const catatanPartai = (d: DiskonPartai): string =>
  d.diskon > 0 ? `Diskon partai ${d.persen}% (${d.pcs} pcs): -Rp${d.diskon.toLocaleString('id-ID')}` : '';
