import { rekapTerakhirDiChat } from './rekap-lengkap.ts';

/**
 * Pagar nominal bukti transfer di `catat_closing` (modul murni, tanpa jaringan, diuji di scripts/test-nominal-guard.mts).
 *
 * Aturan (disetujui 12 Des 2026, kasus lebih bayar Rp300):
 * - Nominal sama dengan total tagihan -> closing dicatat seperti biasa.
 * - Lebih bayar sampai `TOLERANSI_LEBIH_BAYAR` -> closing tetap dicatat dengan nominal = TOTAL TAGIHAN, dan
 *   kelebihannya ditulis sebagai catatan supaya admin memutuskan refund.
 * - Biaya admin bank (mis. BI-FAST Rp2.500): bukti BRI menampilkan "Total Transaksi" = Nominal + biaya admin, dan model
 *   kadang membaca angka total itu. Selisih yang setelah dikurangi biaya admin umum masuk batas tidak ditolak (kasus 19 Des 2026:
 *   tagihan Rp328.400, Nominal Rp329.000, Total Rp331.500).
 * - Lebih bayar di atas batas, atau KURANG bayar berapa pun -> ditolak; model harus eskalasi (teruskan_admin).
 *
 * Total tagihan dibaca dari rekap terakhir bot di chat. Rekap tidak ada / totalnya tidak terbaca = TIDAK ada yang
 * ditolak (fail-open, sama seperti pagar closing lain: closing yang hilang lebih mahal daripada data yang belum diverifikasi).
 */

/** Batas lebih bayar (Rp) yang masih dicatat sebagai closing. Satu-satunya angka batas; persona memuat angka yang sama. */
export const TOLERANSI_LEBIH_BAYAR = 1000;

/** Biaya admin transfer bank yang umum ikut terbaca di bukti: BI-FAST Rp2.500 dan transfer antarbank (SKN/online) Rp6.500. */
export const BIAYA_ADMIN_BANK = [2500, 6500];

/** Alasan baku untuk teruskan_admin; eskalasi dengan alasan ini tampil di menu Perlu Review. */
export const ALASAN_NOMINAL_BEDA = 'nominal bukti transfer beda dengan total pesanan';

const rp = (value: number) => 'Rp' + Math.round(value).toLocaleString('id-ID');

/** Total pada rekap terakhir bot di chat ("Total Rp422.200"); null kalau rekap/totalnya tidak terbaca. */
export function totalRekapTerakhir(chatLines: string[] | undefined): number | null {
  const rekap = rekapTerakhirDiChat(chatLines || []);
  if (!rekap) return null;
  const matches = [...rekap.matchAll(/(?:^|\n)[ \t]*total[ \t]*:?[ \t]*rp[ \t]?(\d[\d.]*)/gi)];
  const last = matches[matches.length - 1];
  if (!last) return null;
  const value = Number(last[1].replace(/\./g, ''));
  return Number.isFinite(value) && value > 0 ? value : null;
}

export type NominalVerdict =
  | { ok: true; nominal: number; lebihBayar: number; biayaAdmin?: number }
  | { ok: false; text: string };

/** `transfer` = angka di bukti; `tagihan` = total rekap (null = tidak diketahui). */
export function cekNominalBayar(
  transfer: number,
  tagihan: number | null,
  batas: number = TOLERANSI_LEBIH_BAYAR,
): NominalVerdict {
  if (!tagihan || tagihan <= 0) return { ok: true, nominal: transfer, lebihBayar: 0 };
  const selisih = Math.round(transfer) - Math.round(tagihan);
  if (selisih === 0) return { ok: true, nominal: tagihan, lebihBayar: 0 };
  if (selisih > 0 && selisih <= batas) return { ok: true, nominal: tagihan, lebihBayar: selisih };
  // Angka di bukti sudah termasuk biaya admin bank: yang benar-benar masuk = transfer dikurangi biaya itu.
  for (const biaya of BIAYA_ADMIN_BANK) {
    const sisa = selisih - biaya;
    if (sisa >= 0 && sisa <= batas) return { ok: true, nominal: tagihan, lebihBayar: sisa, biayaAdmin: biaya };
  }

  const keadaan =
    selisih < 0
      ? `KURANG ${rp(-selisih)} dari tagihan ${rp(tagihan)}`
      : `LEBIH ${rp(selisih)} dari tagihan ${rp(tagihan)} (batas lebih bayar yang masih dicatat ${rp(batas)})`;
  return {
    ok: false,
    text:
      `Nominal bukti ${rp(transfer)} ${keadaan}. Closing BELUM dicatat dan jangan panggil catat_closing lagi untuk bukti ini. ` +
      `Panggil teruskan_admin (alasan: "${ALASAN_NOMINAL_BEDA}"; sebut nominal bukti dan total tagihan), lalu balas customer ` +
      '"Baik Ka, saya catat ya. Admin SAMAQU akan bantu cek." Jangan bilang pembayaran sudah diterima.',
  };
}

/** Catatan lebih bayar untuk admin (ASCII saja): ikut ke rincian pesanan closing, catatan draft, dan WA rekap admin. */
export function catatanLebihBayar(lebihBayar: number, transfer: number, tagihan: number, biayaAdmin = 0): string {
  const biaya = biayaAdmin > 0 ? `, angka bukti sudah termasuk biaya admin bank ${rp(biayaAdmin)}` : '';
  return `Catatan: lebih bayar ${rp(lebihBayar)} (transfer ${rp(transfer)}, tagihan ${rp(tagihan)}${biaya}), admin putuskan refund.`;
}
