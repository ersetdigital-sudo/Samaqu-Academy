/**
 * Pengaman versi saat menyimpan Perilaku AI (`ai_settings.behavior`, termasuk persona bot WA).
 *
 * Halaman Behavior mengirim `expectedUpdatedAt` = `updated_at` baris `ai_settings` saat halaman dimuat. Server hanya
 * menulis kalau nilai itu MASIH sama dengan di database (satu UPDATE ... WHERE updated_at = expected), jadi tab lama
 * tidak bisa menimpa persona yang sudah diganti (kasus 12 Des 2026: persona bot diganti lewat skrip saat halaman
 * Behavior masih terbuka dengan versi lama). Permintaan TANPA versi (tab lama yang masih menjalankan JS lama) juga ditolak.
 *
 * `updated_at` selalu naik di setiap update lewat trigger `ai_settings_touch_updated_at` (migrasi 0003).
 */

/** Kode galat yang dibaca halaman Behavior; harus sama dengan `STALE_SETTINGS_CODE` di `lib/ai/admin.ts`. */
export const STALE_SETTINGS_CODE = 'stale_settings';

export const STALE_SETTINGS_MESSAGE =
  'Perilaku AI sudah diubah sejak halaman ini dibuka, jadi perubahan tidak disimpan supaya versi terbaru tidak tertimpa. ' +
  'Salin dulu teks yang sedang diedit, muat ulang halaman, lalu simpan lagi.';

/** Versi (updated_at) yang dikirim halaman; string kosong kalau tidak ada. */
export function expectedVersionOf(body: Record<string, unknown>): string {
  return typeof body.expectedUpdatedAt === 'string' ? body.expectedUpdatedAt.trim() : '';
}
