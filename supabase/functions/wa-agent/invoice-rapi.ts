/**
 * Invoice ke customer harus teks dari `rekap_pesanan`, bukan ketikan model (kasus 26 Des 2026: model menyalin invoice
 * lama dari riwayat yang sudah diratakan jadi satu baris, sehingga formatnya berantakan). Fungsi murni.
 */
export const berisiInvoice = (pesan: string) => /INVOICE PESANAN/i.test(pesan);

export const PESAN_INVOICE_TANPA_REKAP =
  'Pesan TIDAK dikirim: invoice ini diketik sendiri atau disalin dari riwayat. Panggil rekap_pesanan dulu (isi items, kota, kecamatan, ' +
  'nama, alamat, layanan sesuai chat terakhir), lalu kirim TEKS UNTUK CUSTOMER dari hasilnya lewat kirim_wa.';

/** Kembalikan baris kosong antar bagian. Teks yang sudah rapi tidak berubah. */
export function rapikanInvoice(pesan: string): string {
  if (!berisiInvoice(pesan)) return pesan;
  return pesan
    .replace(/\s*\n\s*\n\s*/g, '\n\n')
    .replace(/[ \t]*\n?[ \t]*(INVOICE PESANAN (?:PRE-ORDER )?SAMAQU)[ \t]*/i, '\n\n$1\n\n')
    .replace(/\n+(?=(?:Nama: |Pesanan:|Bonus |Diskon partai |Ongkir J&T |Total: |Estimasi proses: |Pembayaran via transfer:|Pesanan pre-order tidak |Kalau sudah transfer|Potong panjang |\d+ x ))/g, '\n\n')
    .replace(/^(Pesanan:|Pembayaran via transfer:)\s+/gm, '$1\n')
    .replace(/^((?:\d+ x |Potong panjang ).*\S) (Rp[\d.]+)$/gm, '$1\n$2')
    .replace(/ (a\.n\. )/g, '\n$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Bagian invoice diganti teks resmi; kalimat respons di atasnya dipertahankan. Tanpa teks resmi: dirapikan saja. */
export function pasangInvoice(pesan: string, resmi?: string): string {
  if (!berisiInvoice(pesan)) return pesan;
  if (!resmi) return rapikanInvoice(pesan);
  const mulai = pesan.search(/Ini rinciannya|INVOICE PESANAN/i);
  return [pesan.slice(0, mulai).trim(), resmi].filter(Boolean).join('\n\n');
}
