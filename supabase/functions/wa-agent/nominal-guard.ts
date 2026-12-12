import { rekapTerakhirDiChat } from './rekap-lengkap.ts';

/**
 * Pagar nominal bukti transfer di `catat_closing` (modul murni, tanpa jaringan, diuji di scripts/test-nominal-guard.mts).
 *
 * Aturan (disetujui 12 Des 2026, kasus lebih bayar Rp300):
 * - Nominal sama dengan total tagihan -> closing dicatat seperti biasa.
 * - Lebih bayar sampai `TOLERANSI_LEBIH_BAYAR` -> closing tetap dicatat dengan nominal = TOTAL TAGIHAN, dan
 *   kelebihannya ditulis sebagai catatan supaya admin memutuskan refund.
 * - Lebih bayar di atas batas, atau KURANG bayar berapa pun -> ditolak; model harus eskalasi (teruskan_admin).
 *
 * Total tagihan dibaca dari rekap terakhir bot di chat. Rekap tidak ada / totalnya tidak terbaca = TIDAK ada yang
 * ditolak (fail-open, sama seperti pagar closing lain: closing yang hilang lebih mahal daripada data yang belum diverifikasi).
 */

/** Batas lebih bayar (Rp) yang masih dicatat sebagai closing. Satu-satunya angka batas; persona memuat angka yang sama. */
export const TOLERANSI_LEBIH_BAYAR = 1000;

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
  | { ok: true; nominal: number; lebihBayar: number }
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
export function catatanLebihBayar(lebihBayar: number, transfer: number, tagihan: number): string {
  return `Catatan: lebih bayar ${rp(lebihBayar)} (transfer ${rp(transfer)}, tagihan ${rp(tagihan)}), admin putuskan refund.`;
}
