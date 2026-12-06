import { normalizePhone } from '../_shared/wa/closing-core.mjs';

/**
 * Daftar tunggu restock: customer minta dikabari saat barang ready lagi (sekitar 1 permintaan per hari, Nov-Des 2026).
 * Bot mencatat sendiri lewat tool `daftar_tunggu`; admin lewat form di panel. Penotifnya cron di website.
 */
export const ATURAN_RESTOCK =
  'ATURAN KABARI SAAT READY: kalau customer minta dikabari saat barang ready lagi (mis. "kabari ya kalau udah ready", "nanti kabarin"), ' +
  'panggil daftar_tunggu dengan product_id dari cari_produk, warna, dan size yang ia tunggu. Kalau barang atau size-nya belum jelas, tanya dulu. ' +
  'Boleh tanya nama sekali saja, natural: "Boleh tau nama Kakak siapa, biar nanti saya sapa dengan benar?". Nama opsional: kalau customer tidak mau memberi, tetap catat tanpa nama dan jangan menanyakan lagi. ' +
  'Setelah tercatat, balas singkat bahwa kamu akan mengabari lewat chat ini begitu stoknya masuk. Jangan menjanjikan tanggal ready, dan jangan mencatat kalau stok size itu sebenarnya masih ada.';

export type WaitlistEntry = {
  nomor: string;
  nama: string | null;
  product_id: string;
  produk: string;
  warna: string | null;
  size: string;
  sumber: 'bot' | 'admin';
  inbox_id: string | null;
};

const SIZES = new Set(['XS', 'S', 'M', 'L', 'XL', 'XXL', 'ALL SIZE']);

/** Rapikan argumen tool jadi baris tabel; string = alasan penolakan untuk model. */
export function buildWaitlistEntry(args: any, senderNomor: string): WaitlistEntry | string {
  const nomor = normalizePhone(args?.nomor || senderNomor);
  if (!nomor) return 'nomor customer wajib.';
  const productId = String(args?.product_id || '').trim();
  if (!productId) return 'product_id kosong: ambil id persis dari hasil cari_produk (bagian "id:..."), jangan dikarang.';
  const size = String(args?.size || '').trim().toUpperCase().replace(/^2XL$/, 'XXL');
  if (!SIZES.has(size)) return 'size wajib salah satu: XS, S, M, L, XL, XXL (tanya customer kalau belum jelas).';
  const produk = String(args?.produk || '').trim() || productId;
  const nama = String(args?.nama || '').trim().slice(0, 60);
  const warna = String(args?.warna || '').trim().slice(0, 60);
  return {
    nomor,
    nama: nama || null,
    product_id: productId,
    produk,
    warna: warna || null,
    size,
    sumber: 'bot',
    inbox_id: String(args?.inbox_id || '').trim() || null,
  };
}

/** Simpan; sudah terdaftar (nomor + barang + size, masih menunggu) = tidak dobel, nama diperbarui kalau baru diisi. */
export async function saveWaitlist(service: any, entry: WaitlistEntry): Promise<{ text: string; isError?: boolean }> {
  const { error } = await service.from('restock_waitlist').insert(entry);
  const label = `${entry.produk}${entry.warna ? ` ${entry.warna}` : ''} size ${entry.size}`;
  if (!error) return { text: `Tercatat di daftar tunggu: ${label}. Balas customer bahwa kamu akan mengabari saat stok masuk.` };
  if (String(error.code) === '23505') {
    if (entry.nama) {
      await service
        .from('restock_waitlist')
        .update({ nama: entry.nama })
        .eq('nomor', entry.nomor)
        .eq('product_id', entry.product_id)
        .eq('size', entry.size)
        .eq('status', 'menunggu');
    }
    return { text: `${label} sudah ada di daftar tunggu customer ini. Cukup konfirmasi bahwa akan dikabari.` };
  }
  return { isError: true, text: `Gagal mencatat daftar tunggu: ${error.message}` };
}
