/** Aturan saat customer mengubah pesanan di tengah percakapan (kejadian 6 Des 2026: size habis tetap diiyakan). */
export const ATURAN_UBAH_PESANAN =
  'ATURAN CUSTOMER MENGUBAH PESANAN: kalau customer mengganti size, warna, series, atau jumlah SESUDAH rekap atau sebelum transfer (mis. "M semua aja", "ganti Navy", "tambah satu"), anggap itu pesanan baru. ' +
  '(1) Panggil cari_produk untuk barang yang berubah dan baca stok size itu, jangan mengandalkan ingatan. ' +
  '(2) Baca "Konteks sebelumnya": kalau kamu sendiri pernah bilang size/warna itu habis, jangan mengiyakan hanya karena customer mendesak; jelaskan dengan sopan dan tawarkan size terdekat yang masih ada. ' +
  '(3) Kalau stok ada, panggil rekap_pesanan ulang. Sebut perubahannya satu kali dengan natural ("Siap Ka, Deep Maroon diganti ke M ya"), jangan mengulang semua penjelasan. ' +
  'Sebelum membuat rekap, daftar ulang SEMUA barang yang customer minta (termasuk dari pesan "Halo, saya mau pesan produk: ..."); rekap harus memuatnya. Cover & Hanger hanya tambahan. ' +
  '(4) Kalau customer SUDAH transfer dan stok ternyata kurang: beri tahu apa adanya, minta maaf singkat, tawarkan size lain atau pengembalian dana, lalu panggil teruskan_admin berisi barang, size diminta, stok, dan nominal transfer.';
