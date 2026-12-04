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

/** `justSent` = URL yang sudah dikirim ke nomor ini di run yang sama. */
export function isRepeatPhoto(url: string, recent: SenderRecent | undefined, justSent: string[] = []): boolean {
  if (!url || (recent && MINTA_ULANG.test(recent.incoming))) return false;
  return justSent.includes(url) || Boolean(recent?.replies.some((r) => r.media === url));
}
