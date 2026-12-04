/**
 * Konfirmasi bayar pesanan WEBSITE (SMQ-). Datanya sudah ada di sistem, jadi bot tidak boleh menanyakan nama/alamat
 * lagi atau mencatat closing chat (kejadian 4 Des 2026). Fungsi murni supaya bisa diuji.
 */
const WINDOW_MS = 3 * 24 * 3600_000;

export function pendingWebsiteOrder(orders: any[], now = Date.now()): any {
  return (orders || []).find((o) =>
    String(o?.order_number || '').startsWith('SMQ-') &&
    o.payment_status !== 'paid' &&
    !/batal/i.test(String(o.status || '')) &&
    now - new Date(o.created_at).getTime() < WINDOW_MS);
}

export function websiteOrderNote(o: any): string {
  const nama = String(o.customer_name || '').trim().split(/\s+/)[0];
  const total = `Rp${Number(o.total || 0).toLocaleString('id-ID')}`;
  return [
    `CATATAN SISTEM: customer ini punya pesanan WEBSITE ${o.order_number} (belum terverifikasi bayar, total ${total}). Nama dan alamat SUDAH ada di sistem.`,
    'Kalau pesan ini berisi gambar bukti transfer:',
    `1. Balas HANYA satu kalimat ini: "Terima kasih Ka ${nama}, bukti transfer untuk pesanan ${o.order_number} sudah saya terima, nominalnya ${total}." Kalau nominal di bukti BEDA, tulis nominal yang terbaca di bukti.`,
    `2. Panggil teruskan_admin: konfirmasi pembayaran pesanan website ${o.order_number}, total pesanan ${total}, sebut nominal yang terbaca di bukti, minta dicek mutasi.`,
    'DILARANG: menanyakan nama, alamat, atau kode pos; memanggil catat_closing atau rekap_pesanan; menyebut lunas atau pesanan diproses.',
    'Kalau bukan bukti transfer, abaikan catatan ini.',
  ].join('\n');
}
