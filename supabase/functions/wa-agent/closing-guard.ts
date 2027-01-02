/**
 * Pagar data closing: kode pos dan nama penerima HARUS berasal dari tulisan customer.
 *
 * Latar belakang: model cepat (mis. DeepSeek) kadang mengisi data yang kosong dari ingatan
 * (kode pos tebakan "20124", nama "-" atau "Customer") lalu memanggil `catat_closing`, sehingga
 * draft Perlu Review berisi alamat palsu. Aturan di persona saja tidak cukup (uji 26 Nov 2026:
 * 3 dari 3 run tetap menebak), jadi dicek di server.
 *
 * Prinsip fail-open: kalau teks chat customer tidak tersedia (kosong), TIDAK ada yang ditolak.
 * Closing yang hilang lebih mahal daripada data yang belum terverifikasi.
 *
 * Murni (tanpa Deno/jaringan) supaya bisa diuji: npx tsx scripts/test-closing-guard.mts
 */

/** Kata yang bukan nama orang; model memakainya saat nama tidak diketahui. */
const PLACEHOLDER_NAMA = new Set([
  '-', '--', 'customer', 'pelanggan', 'penerima', 'pembeli', 'kak', 'ka', 'kakak', 'bapak', 'ibu',
  'pak', 'bu', 'anonim', 'unknown', 'n/a', 'na', 'tidak ada', 'tanpa nama', 'belum ada',
]);

/** Ambil huruf kecil tanpa tanda baca/aksen; spasi dirapikan. */
function normalisasi(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Kumpulkan teks yang DITULIS CUSTOMER dari batch run ini + riwayatnya.
 * Balasan kami (`reply_text`) sengaja tidak ikut: kalau model pernah menebak, tebakan itu tidak
 * boleh "membenarkan" dirinya sendiri.
 */
export function customerTextFrom(items: Array<{ message?: unknown; riwayat?: Array<{ message?: unknown }> }>): string {
  const parts: string[] = [];
  for (const item of items || []) {
    for (const h of Array.isArray(item?.riwayat) ? item.riwayat! : []) {
      const text = String(h?.message ?? '').trim();
      if (text) parts.push(text);
    }
    const now = String(item?.message ?? '').trim();
    if (now) parts.push(now);
  }
  return parts.join('\n');
}

/**
 * Daftar masalah (kosong = lolos). Setiap entri berupa kalimat siap tampil ke model.
 * `customerText` kosong => fail-open.
 */
export function findUngroundedClosingData(
  args: { nama?: unknown; kode_pos?: unknown },
  customerText: string,
  /** Customer pernah mengirim gambar SELAIN bukti transfer (mis. screenshot alamat): isinya tidak ada di teks. */
  adaGambarLain = false,
): string[] {
  const text = String(customerText || '');
  if (!text.trim()) return [];
  const problems: string[] = [];

  // Kode pos: persis 5 angka, dan angka itu berdiri sendiri di tulisan customer
  // (bukan potongan nomor HP atau nominal yang lebih panjang).
  const kodePos = String(args?.kode_pos ?? '').trim();
  const kodePosOk = /^\d{5}$/.test(kodePos) && (adaGambarLain || new RegExp(`(?<!\\d)${kodePos}(?!\\d)`).test(text));
  if (!kodePosOk) {
    problems.push(
      kodePos && /^\d{5}$/.test(kodePos)
        ? `kode pos ${kodePos} tidak ada di tulisan customer`
        : 'kode pos belum ada di tulisan customer',
    );
  }

  // Nama penerima: bukan kata pengganti, dan minimal satu kata namanya (>= 3 huruf) tertulis oleh customer.
  const nama = normalisasi(args?.nama);
  if (!nama || PLACEHOLDER_NAMA.has(nama)) {
    problems.push('nama penerima belum ada di tulisan customer');
  } else {
    const kata = nama.split(' ').filter((k) => k.length >= 3 && !PLACEHOLDER_NAMA.has(k));
    if (kata.length && !adaGambarLain) {
      const teks = normalisasi(text);
      if (!kata.some((k) => teks.includes(k))) problems.push(`nama "${String(args?.nama).trim()}" tidak ada di tulisan customer`);
    }
  }
  return problems;
}

/**
 * Tambahkan nama dan kode pos pesanan lama ke teks pembanding, HANYA bila alamat yang dipakai memuat alamat pesanan itu
 * (customer memilih "alamat kemarin"). Alamat baru tidak boleh meminjam data lama. Teks kosong dibiarkan (fail-open).
 */
export function denganDataLama(
  customerText: string,
  alamat: unknown,
  lama: { shipping_address?: unknown; customer_name?: unknown; shipping_postal_code?: unknown } | null | undefined,
): string {
  const rapat = (v: unknown) => normalisasi(v).replace(/[^a-z0-9]/g, '');
  const jalanLama = rapat(lama?.shipping_address);
  const dipakai = rapat(alamat);
  // Dua arah: alamat yang dipakai bot bisa lebih pendek (tanpa ", Kota Bekasi") atau lebih panjang dari yang tersimpan.
  const cocok = dipakai.includes(jalanLama) || (dipakai.length >= 15 && jalanLama.includes(dipakai));
  if (!String(customerText || '').trim() || jalanLama.length < 10 || !cocok) return customerText;
  const kodePos = String(lama?.shipping_postal_code || '').trim() || String(lama?.shipping_address || '').match(/(?<!\d)\d{5}(?!\d)/)?.[0] || '';
  return `${customerText}\n${String(lama?.customer_name || '')}\n${kodePos}`;
}

/**
 * Pengaman 2 Des 2026: customer membalas "Sudah" (tanpa foto) tapi bot mencatat closing dan membalas "bukti sudah kami
 * terima". Tanpa satu pun foto di percakapan, keduanya ditolak server. Foto yang BUKAN bukti tetap lolos (cek mutasi admin).
 */
export const PESAN_TANPA_FOTO =
  'DITOLAK: belum ada FOTO bukti transfer di chat ini. Teks seperti "sudah" atau "ok" BUKAN bukti. Closing tidak dicatat dan ' +
  'JANGAN menulis bukti sudah diterima. Kalau customer bilang sudah transfer, minta: "Boleh kirim foto bukti transfernya Ka?"';

export const adaFotoBukti = (mediaIds: Set<string> | undefined, inboxId: unknown): boolean =>
  Boolean(mediaIds?.has(String(inboxId ?? '').trim()));

/** Kalimat konfirmasi pembayaran versi baru (12 Des 2026): "Alhamdulillah, pembayarannya sudah masuk Ka." */
const KONFIRMASI_MASUK = /pembayaran\w*[^\n]{0,40}?(sudah|sdh)\s+masuk/i;

export const mengakuTerimaBukti = (pesan: unknown): boolean =>
  /bukti\s+(transfer|pembayaran|ongkir)[^\n]{0,70}?(sudah|sdh|saya)\s+(kami\s+|saya\s+)?terima/i.test(String(pesan ?? '')) ||
  KONFIRMASI_MASUK.test(String(pesan ?? ''));

/**
 * Pengaman 3 Des 2026: sesudah ucapan penutup, "Oke kak" lalu "Di tunggu pesanan ya kak" dibalas ucapan serupa dua kali.
 * Balasan yang isinya HANYA kata iya/tunggu sesudah ucapan penutup tidak perlu dijawab. Pertanyaan apa pun tetap dibalas.
 */
const KATA_IYA = new Set('oke ok okey okay oka baik siap sip ya iya yaa kak ka kakak di tunggu ditunggu pesanan pesanannya nya'.split(' '));
const UCAPAN_PENUTUP =
  /sudah\s+(kami\s+|saya\s+)?terima|pembayaran\w*[^\n]{0,40}?(sudah|sdh)\s+masuk|resinya[^.?\n]{0,30}kami kabari|pesanannya[^.?\n]{0,20}kami (siapkan|proses)/i;

export function iyaSesudahPenutup(item: {
  message?: unknown;
  media_key?: unknown;
  media_url?: unknown;
  riwayat?: Array<{ reply_text?: unknown }>;
}): boolean {
  const pesan = String(item?.message ?? '');
  if (item?.media_key || item?.media_url || pesan.includes('?')) return false;
  const kata = normalisasi(pesan).split(' ').filter(Boolean);
  if (!kata.length || !kata.every((k) => KATA_IYA.has(k))) return false;
  const terakhir = [...(item?.riwayat || [])].reverse().find((h) => String(h?.reply_text ?? '').trim());
  const balasan = String(terakhir?.reply_text ?? '');
  return !balasan.includes('?') && UCAPAN_PENUTUP.test(balasan);
}

/** Kami sudah pernah menanyakan kelurahan/desa di chat ini. */
const SUDAH_TANYA_KELURAHAN = /\b(?:kelurahan|desa)\b[^\n?]{0,40}\?/i;

/** Alamat tanpa kelurahan: lebih mudah dijawab customer daripada kode pos. Cukup ditanya sekali. */
export const perluTanyaKelurahan = (customerText: string, semuaChat: string): boolean =>
  !/\b(?:desa|kelurahan|kel|ds)\b/i.test(customerText) && !SUDAH_TANYA_KELURAHAN.test(semuaChat);

/**
 * Customer tidak menulis kode pos: cari dari kecamatan, lalu kelurahan. null = biarkan pagar bekerja seperti biasa.
 * Syarat: wilayahnya memang tertulis di chat DAN hasil carinya tepat SATU kode pos.
 */
export async function lengkapiKodePos(
  args: Record<string, any>,
  customerText: string,
  adaGambarLain: boolean,
  cari: (city: string, district: string, village: string) => Promise<unknown>,
  /** Seluruh isi chat (customer + kami). Dipakai untuk tahu apakah kode hasil cari sudah ditanyakan ke customer. */
  semuaChat = '',
): Promise<{ kodePos: string; customerText: string; perluKonfirmasi: boolean; sumber: 'kecamatan' | 'kelurahan' } | null> {
  const text = String(customerText || '');
  const model = String(args?.kode_pos ?? '').trim();
  if (/^\d{5}$/.test(model) && (adaGambarLain || !text.trim() || new RegExp(`(?<!\\d)${model}(?!\\d)`).test(text))) return null;

  // Satu kecamatan satu kode pos (81% kecamatan): pasti benar apa pun kelurahannya, jadi customer tidak perlu ditanya.
  // Kalau customer menulis angka 5 digit sendiri, jangan ditimpa.
  const kecamatan = String(args?.kecamatan ?? '').trim();
  const kataKecamatan = normalisasi(kecamatan.replace(/^(kecamatan|kec\.?)\s+/i, '')).replace(/\//g, ' ').split(' ').filter(Boolean);
  const kecamatanTertulis = !text.trim() || new RegExp(`\\b${kataKecamatan.join('\\s*')}\\b`).test(normalisasi(`${text}\n${semuaChat}`));
  if (kataKecamatan.length && kecamatanTertulis && !/(?<!\d)\d{5}(?!\d)/.test(text)) {
    const hasil = await cari(String(args.kota || ''), kecamatan, '').catch(() => null);
    if (Array.isArray(hasil) && hasil.length === 1 && /^\d{5}$/.test(String(hasil[0]))) {
      const kodePos = String(hasil[0]);
      return { kodePos, customerText: text.trim() ? `${text}\n${kodePos}` : text, perluKonfirmasi: false, sumber: 'kecamatan' };
    }
  }

  // Model sering lupa mengisi kelurahan: ambil dari tulisan alamat customer ("desa Keling, kecamatan ...").
  const dariTeks = text.match(/\b(?:desa|kelurahan|kel|ds)\.?\s*:?\s*([a-z0-9' ]+?)(?=\s*(?:[,\n;]|\bkec\b|\bkecamatan\b|\brt\b|\brw\b|$))/i)?.[1]?.trim() || '';
  const kelurahan = String(args?.kelurahan ?? '').trim() || dariTeks;
  const kata = normalisasi(kelurahan.replace(/^(desa|kelurahan|kel\.?|ds\.?)\s+/i, '')).replace(/\//g, ' ').split(' ').filter(Boolean);
  if (!kata.length) return null;
  // Gambar (screenshot alamat) tidak terbaca sebagai teks, jadi kelurahan dari gambar ikut sah.
  if (text.trim() && !adaGambarLain && !new RegExp(`\\b${kata.join('\\s*')}\\b`).test(normalisasi(text))) return null;

  try {
    const hasil = await cari(String(args.kota || ''), String(args.kecamatan || ''), kelurahan);
    if (!Array.isArray(hasil) || hasil.length !== 1 || !/^\d{5}$/.test(String(hasil[0]))) return null;
    const kodePos = String(hasil[0]);
    // Teks kosong tetap kosong (fail-open); selain itu kode hasil cari dianggap sah oleh pagar.
    // Customer tidak bilang "tidak tahu" dan kode ini belum pernah kami tanyakan: bot wajib bertanya dulu.
    const tidakTahu = /\b(?:ngga|nggak|gak|ga|gk|g|tidak|tdk|nda|belum)\s*(?:(?:tau|tahu|ingat|hafal|hapal)\b|pernah[^\n]{0,15}kode ?pos)/i.test(text);
    const perluKonfirmasi = text.trim() !== '' && !tidakTahu && !SUDAH_TANYA_KELURAHAN.test(semuaChat) && !new RegExp(`(?<!\\d)${kodePos}(?!\\d)`).test(semuaChat);
    return { kodePos, customerText: text.trim() ? `${text}\n${kodePos}` : text, perluKonfirmasi, sumber: 'kelurahan' };
  } catch {
    return null;
  }
}

/** Kalimat galat untuk model. */
export function ungroundedMessage(problems: string[], tanyaKelurahan = false): string {
  // Kalimat contoh mengikuti data yang kurang. Model cenderung meniru contoh, jadi contoh inilah
  // yang menggantikan kebiasaan menulis "bukti sudah kami terima" padahal closing belum tercatat.
  const perluKodePos = problems.some((p) => /kode pos/i.test(p));
  const perluNama = problems.some((p) => /nama/i.test(p));
  const contoh = [
    perluKodePos ? (tanyaKelurahan ? '"Ka, alamatnya masuk kelurahan atau desa apa ya?"' : '"Ka, untuk kode posnya berapa ya?"') : '',
    perluNama ? '"Ka, nama penerima paketnya siapa ya?"' : '',
  ].filter(Boolean).join(' dan ');
  return (
    `Data closing belum bisa dicatat: ${problems.join('; ')}. ` +
    'Closing BELUM tercatat, jadi JANGAN menulis "sudah kami terima", "sudah diterima", "pembayarannya sudah masuk", "kami proses", ' +
    'atau kalimat sejenis. Jangan menebak atau mengisi dari ingatan. ' +
    `Balas customer hanya dengan pertanyaan untuk data yang kurang itu${contoh ? `, mis. ${contoh}` : ''}. ` +
    '(Kalau customer sudah menulisnya di "Konteks sebelumnya", pakai persis tulisannya.) ' +
    (perluKodePos && tanyaKelurahan ? 'JANGAN menanyakan kode pos: tanya kelurahannya saja, server yang mencarikan kode posnya. ' : '') +
    'Kalau customer menjawab kelurahannya atau tidak tahu kode posnya, panggil catat_closing lagi dengan kode_pos "tidak tahu" dan kelurahan diisi (server mencarikan kode posnya). Kalau masih ditolak soal kode pos, atau customer tidak mau memberi, JANGAN mengisi tebakan dan JANGAN diam: panggil teruskan_admin berisi data pesanan + alamat lengkap + inbox_id bukti, lalu balas customer bahwa admin akan melengkapi kode posnya. ' +
    'Setelah customer menjawab, panggil catat_closing lagi, dan baru setelah berhasil balas bahwa bukti sudah diterima.'
  );
}

/**
 * Pesanan yang sama persis (nomor + total) dalam 14 hari = hampir pasti proses TUKAR/RETUR atau closing
 * yang sudah diinput, bukan order baru (kejadian 6 Des 2026: customer membalas pesan admin tentang tukar,
 * bot menganggapnya order baru dan membuat draft ganda Rp414.000). Fungsi murni supaya bisa diuji.
 */
export const DUP_ORDER_DAYS = 14;
const COUNTED = new Set(['diproses', 'dikirim', 'selesai']);

export function findRecentSameOrder(orders: any[], normPhone: (v: unknown) => string, nomor: string, nominal: number, nowMs = Date.now()): any | null {
  const phone = normPhone(nomor);
  if (!phone || !(nominal > 0)) return null;
  for (const o of orders || []) {
    if (normPhone(o?.customer_whatsapp) !== phone) continue;
    if (!COUNTED.has(String(o?.status || ''))) continue;
    if (Math.round(Number(o?.total) || 0) !== Math.round(nominal)) continue;
    const t = Date.parse(String(o?.created_at ?? ''));
    if (Number.isFinite(t) && nowMs - t <= DUP_ORDER_DAYS * 24 * 60 * 60 * 1000) return o;
  }
  return null;
}

/** Tanda untuk admin di draft Perlu Review (dulu closing ditolak dan hanya dieskalasi, jadi pesanan baru ikut hilang: 12 Des 2026). */
export function catatanDobel(order: any): string {
  return `KEMUNGKINAN DOBEL: nomor ini sudah punya pesanan ${order?.order_number || ''} dengan total yang sama persis dalam ${DUP_ORDER_DAYS} hari terakhir. Bisa tukar/retur atau order ganda: cek dulu sebelum disetujui.`;
}

/** Tambahan hasil tool untuk model kalau draft dibuat dengan tanda dobel. */
export function dobelReplyHint(order: any): string {
  return ` Draft diberi tanda KEMUNGKINAN DOBEL dengan pesanan ${order?.order_number || ''}; admin yang memastikan. Jangan bilang pesanan sudah diproses: sampaikan singkat bahwa bukti sudah diterima dan admin yang mengecek.`;
}
