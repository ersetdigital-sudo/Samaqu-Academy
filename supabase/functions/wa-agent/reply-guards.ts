/** Rem sebelum kirim: foto yang sama tidak dikirim ulang, salam tidak diulang (kejadian 4 Des 2026). Fungsi murni. */
export type SenderRecent = { incoming: string; replies: Array<{ text: string; media: string; at: string }> };

const SALAM_MASUK = /ass?ala+mu|^\s*salam\b/i;
const MINTA_ULANG = /(kirim|share)\w*[^.?!]{0,20}(lagi|ulang)|(lagi|ulang)[^.?!]{0,20}(foto|gambar)|(foto|gambar)\w*[^.?!]{0,15}(lagi|ulang)/i;
const SALAM_BALAS = /^\s*wa['’‘`]?\s?alaikum(us)?\s?salam(\s+warahmatullahi\s+wabaraka+tuh)?(\s+(ka|kak)\b)?\s*[.,!]*\s*/i;
const hariWib = (at: string | number) => new Date(new Date(at).getTime() + 7 * 3600_000).toISOString().slice(0, 10);

export function dropRepeatGreeting(pesan: string, recent: SenderRecent | undefined, now = Date.now()): string {
  if (!recent || SALAM_MASUK.test(recent.incoming)) return pesan;
  if (!recent.replies.some((r) => r.text && hariWib(r.at) === hariWib(now))) return pesan;
  const rest = pesan.replace(SALAM_BALAS, '');
  if (rest === pesan || !rest) return pesan;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Batas bubble per percakapan per run: 3 foto + 1 teks penutup (WA_AGENT_RULES butir 2). */
export const MAKS_PESAN_PER_RUN = 4;

export const squashText = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

export const PESAN_INBOX_SUDAH_DIBALAS =
  'Balasan untuk inbox_id ini SUDAH terkirim di run ini. Kalau masih ada foto atau teks penutup yang perlu dikirim, ' +
  'panggil kirim_wa lagi TANPA inbox_id (cukup nomor + pesan, plus url untuk foto). Kalau tidak ada lagi yang perlu dikirim, berhenti ' +
  'dan jangan menulis bahwa kamu sudah mengirim sesuatu yang tidak terkirim.';

export const PESAN_BATAS_PER_RUN =
  `Sudah ${MAKS_PESAN_PER_RUN} pesan terkirim ke nomor ini di run ini (batas: 3 foto + 1 teks penutup). Jangan kirim lagi.`;

export const PESAN_SUDAH_SAMA =
  'Pesan dengan isi yang sama sudah terkirim ke nomor ini di run ini. Jangan kirim ulang; kalau perlu tambahan, tulis isi yang berbeda.';

/** Link file foto/video di dalam teks pesan (harusnya lewat kolom url). */
export const LINK_MEDIA_DI_TEKS = /https?:\/\/\S+?\.(?:png|jpe?g|webp|gif|mp4)(?![a-z0-9])/i;

export const PESAN_LINK_MEDIA_DI_TEKS =
  'Pesan berisi link foto/video, jadi customer hanya menerima link, bukan fotonya. Jangan taruh link foto di teks. ' +
  'Kirim tiap foto lewat kirim_wa dengan kolom url (satu foto per panggilan, caption-nya sendiri), ' +
  'lalu kirim teks penutup TANPA link foto.';

/** `justSent` = URL yang sudah dikirim ke nomor ini di run yang sama. */
export function isRepeatPhoto(url: string, recent: SenderRecent | undefined, justSent: string[] = []): boolean {
  if (!url || (recent && MINTA_ULANG.test(recent.incoming))) return false;
  return justSent.includes(url) || Boolean(recent?.replies.some((r) => r.media === url));
}


/**
 * Foto terakhir yang kami kirim punya caption "series Y". Kalau balasan baru bilang foto yang tadi dikirim itu series Z
 * (Z beda dari Y), tolak (21 Des 2026: customer bertanya "ini yg imron?" soal foto Imalah, bot menjawab "iya, series Imron").
 * Fail-open: tanpa caption atau tanpa kata series di keduanya, tidak ada yang ditolak.
 */
export function cekSeriesFotoTerakhir(pesan: string, captionFoto: string | undefined): string | null {
  const caption = String(captionFoto || '');
  // Satu balasan bisa memuat beberapa foto: klaim yang cocok dengan salah satunya benar.
  const semua = [...caption.matchAll(/series\s+([a-z]+)/gi)].map((m) => m[1].toLowerCase());
  const asli = semua[semua.length - 1];
  if (!asli) return null;
  const klaim = String(pesan || '').match(/(?:tadi|barusan)[^.!?\n]{0,40}(?:kirim|lihat)[^.!?\n]{0,60}series\s+([a-z]+)/i)?.[1];
  if (!klaim || semua.includes(klaim.toLowerCase())) return null;
  return (
    `[CEK FOTO] Foto terakhir yang kami kirim captionnya: "${caption.replace(/\s+/g, ' ').trim().slice(0, 160)}" (series ${asli}). ` +
    `Jangan bilang foto itu series ${klaim}. Kalau customer bertanya apakah foto itu series ${klaim}, jawab jujur: bukan, itu series ${asli}, lalu sebut ciri ${klaim} kalau perlu.`
  );
}

/**
 * Perawatan kain (27 Des 2026): bot menawarkan "video singkat cara perawatan" yang tidak pernah ada, dan membolehkan cuci mesin
 * padahal panduan resmi hanya cuci tangan atau dry clean. null = aman.
 */
export function cekPerawatan(pesan: string): string | null {
  const teks = String(pesan || '');
  if (!/perawatan|merawat|dirawat|dicuci|\bcuci|setrika/i.test(teks)) return null;
  const video = /\bvideo/i.test(teks);
  const mesin = teks.split(/[.!?\n]+/).some((k) => /mesin/i.test(k) && /boleh|aman|bisa/i.test(k) && !/jangan|hindari|belum|tidak|nggak|gak/i.test(k));
  if (!video && !mesin) return null;
  return (
    `[PERAWATAN] ${video ? 'Video perawatan TIDAK ADA, jangan menawarkan atau menjanjikannya. ' : ''}` +
    `${mesin ? 'Panduan resmi tidak membolehkan cuci mesin. ' : ''}` +
    'Jawab hanya dari panduan resmi: cuci tangan atau dry clean, jangan diperas terlalu kuat, jangan dijemur di bawah matahari langsung, setrika suhu sedang. Tulis ulang tanpa tawaran apa pun di akhir.'
  );
}

/** Satu kalimat pendek yang wajib menyertai tawaran kain C-01 (lebih tipis dari B-01). */
export const CATATAN_C01 = 'Kain C-01 ini lebih tipis dari B-01 ya Ka.';

/**
 * Tambahkan CATATAN_C01 ke pesan yang menyebut kain C-01, SEKALI per chat (riwayat chat tidak memuatnya),
 * kecuali pesan sudah menyebut "tipis", invoice/rekap, atau caption foto. Disisipkan sebelum pertanyaan penutup
 * supaya pesan tidak panjang dan tetap enak dibaca.
 */
export function denganCatatanC01(pesan: string, chatLines: string[] | undefined, adaFoto: boolean): string {
  if (adaFoto) return pesan;
  if (!/\bC-?0?1\b/i.test(pesan) || /tipis/i.test(pesan)) return pesan;
  if (/INVOICE|Pembayaran via transfer|Total\s*:/i.test(pesan)) return pesan;
  if ((chatLines || []).some((baris) => /\bC-?0?1\b/i.test(baris) && /tipis/i.test(baris))) return pesan;
  const paragraf = pesan.split(/\n{2,}/);
  if (paragraf.length >= 2 && paragraf[paragraf.length - 1].includes('?')) {
    paragraf.splice(paragraf.length - 1, 0, CATATAN_C01);
    return paragraf.join('\n\n');
  }
  return `${pesan}\n\n${CATATAN_C01}`;
}

const LAPORAN_INTERNAL = [
  // Nama alat / istilah sistem.
  /inbox[_ ]?id|kirim_wa|rekap_pesanan|cari_produk|lewati_wa|teruskan_admin|catat_(?:lead|closing)|run aktif/i,
  // Membicarakan customer sebagai orang ketiga.
  /pertanyaan penutup|persetujuan customer|ke customer\b|\bcustomer (?:sudah|belum|minta|bertanya|tanya|ingin|mau)\b/i,
  // "Sudah terkirim ke Donny: ..." (bukan "Sudah dikirim ke alamat ...").
  /^\s*(?:(?:pesan|balasan|jawaban|rekap|foto)\w*\s+)?(?:sudah|telah|berhasil)\s+(?:saya\s+)?(?:ter|di)?(?:kirim|balas|jawab)\w*\s+ke\s+(?!alamat|kota|kab|kec)[^:\n]{1,40}:/i,
  /^\s*(?:balasan|jawaban)\b[^\n]{0,30}\b(?:sudah|telah|belum|gagal)\b/i,
];

/** Laporan model untuk dirinya sendiri, bukan balasan (25 Des 2026: "Sudah terkirim ke Donny: konfirmasi produk ..." sampai ke customer). */
export const laporanInternal = (teks: string): boolean => LAPORAN_INTERNAL.some((pola) => pola.test(String(teks || '')));

export const PESAN_LAPORAN_INTERNAL =
  'Teks ini laporan kerja atau memuat istilah sistem, bukan balasan untuk customer, jadi TIDAK dikirim. ' +
  'Tulis ulang sebagai kalimat langsung ke customer (sapaan "Ka"), tanpa nama alat, inbox_id, atau kata "customer".';
