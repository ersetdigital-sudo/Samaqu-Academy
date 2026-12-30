/**
 * Pengaman klaim stok sebelum pesan dikirim.
 * Kalimat seperti "Superblack Nahawand size M masih ada" dicocokkan ke hasil cari_produk yang dipanggil di
 * run (giliran) ini untuk kombinasi persis produk + series + kain + ukuran. Tidak cocok / tidak ada data =
 * ditolak dengan pesan [CEK STOK: ...]. Murni (tanpa jaringan) supaya bisa diuji.
 */

import { kainDariTeks, type Pilihan } from './pilihan-customer.ts';

export interface StokRow {
  /** true = produk boleh Pre-Order (thobe Superblack/Broken White/Latte/Deep Maroon/Grey Indigo, bukan C-01). */
  po?: boolean;
  id: string;
  name: string;
  series: string;
  kain: string;
  category: string;
  /** Ukuran yang stoknya > 0 (huruf besar). */
  ada: string[];
  /** Semua ukuran yang dijual (huruf besar). */
  semua: string[];
}

const SERIES = ['Jiharkah', 'Imron', 'Bayati', 'Nahawand', 'Karim', 'Imalah'];
const KLAIM = /\b(?:masih ada|masih tersedia|masih ready|tersedia|ready|stoknya ada|ada stok)\b/i;
const NEGASI = /\b(?:habis|kosong|tidak ada|nggak ada|gak ada|ga ada|belum ada|sold out)\b/i;
const kainNorm = (v: string) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Ukuran HURUF BESAR di teks ("M", "XS", "3XL"), atau huruf kecil setelah kata size/ukuran. */
function ukuranDiKalimat(s: string): string[] {
  const out = new Set<string>();
  for (const m of s.matchAll(/\b(XXL|3XL|XL|XS|S|M|L)\b/g)) out.add(m[1]);
  for (const m of s.matchAll(/\b(?:size|ukuran)\s+(xxl|3xl|xl|xs|s|m|l)\b/gi)) out.add(m[1].toUpperCase());
  return [...out];
}

export type HasilStok = { ok: true } | { ok: false; message: string };

export function cekKlaimStok(pesan: string, rows: StokRow[] | undefined, pilihan: Pilihan | undefined): HasilStok {
  const daftar = rows || [];
  const warnaDikenal = [...new Set(daftar.map((r) => r.name.replace(/^(Thobe|Kandora|Koko|Vest)\s+/i, '').replace(/\s+[ABC]-0\d\b.*$/i, '').trim()).filter(Boolean))];
  const kalimat = String(pesan || '')
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const s of kalimat) {
    if (!KLAIM.test(s) || NEGASI.test(s)) continue;
    const ukuran = ukuranDiKalimat(s);
    if (!ukuran.length) continue;

    const lower = s.toLowerCase();
    let warna = [...new Set(['Broken White', 'Superblack', 'Navy', 'Maroon', 'Cinnamon', 'Beige', 'Abu Silver', 'Soft Grey', 'Charcoal Grey', 'Coffee Brown', 'Grey Indigo', 'Latte', ...warnaDikenal].filter((w) => lower.includes(w.toLowerCase())))];
    // Warna lebih spesifik menang ("Deep Maroon" mengandung "Maroon").
    warna = warna.filter((w) => !warna.some((o) => o !== w && o.toLowerCase().includes(w.toLowerCase())));
    if (!warna.length && pilihan?.warna.length === 1) warna = [pilihan.warna[0]];
    if (!warna.length) continue; // warna tidak jelas: tidak ada yang bisa dicocokkan

    const seriesDiKalimat = SERIES.filter((x) => new RegExp(`\\b${x}\\b`, 'i').test(s));
    const kainKalimat = kainDariTeks(s)[0] || '';
    const kain = kainKalimat || (pilihan?.kain.length === 1 ? pilihan.kain[0] : '');

    for (const w of warna) {
      const label = `${w}${seriesDiKalimat.length ? ` ${seriesDiKalimat.join('/')}` : ''}${kain ? ` ${kain}` : ''} size ${ukuran.join('/')}`;
      const cocokWarna = daftar.filter((r) => r.name.toLowerCase().includes(w.toLowerCase()));
      if (!cocokWarna.length) {
        return {
          ok: false,
          message:
            `[CEK STOK: ${label}] Belum ada hasil cari_produk untuk warna ini di giliran ini, jadi ketersediaan belum boleh diklaim. ` +
            'Panggil cari_produk (isi cari dengan warna dan kain dengan kain yang diminta customer), lalu jawab hanya dari hasilnya.',
        };
      }
      const cocokKain = kain ? cocokWarna.filter((r) => kainNorm(r.kain) === kainNorm(kain)) : cocokWarna;
      const kainBeda = new Set(cocokKain.map((r) => kainNorm(r.kain)));
      if (!kain && kainBeda.size > 1) {
        return {
          ok: false,
          message:
            `[CEK STOK: ${label}] Warna ini ada di beberapa kain (${[...new Set(cocokKain.map((r) => r.kain))].join(' dan ')}) dengan stok berbeda. ` +
            'Tulis kainnya di jawaban (mis. "Superblack B-01 size M ..."), atau tanya customer mau kain yang mana, lalu cek stok kain itu.',
        };
      }
      if (!cocokKain.length) {
        return {
          ok: false,
          message: `[CEK STOK: ${label}] Tidak ada hasil cari_produk untuk kain ${kain} pada warna ini. Cek stok lagi dengan kain yang benar sebelum menjawab.`,
        };
      }
      const target = seriesDiKalimat.length ? seriesDiKalimat : [''];
      for (const series of target) {
        const baris = series ? cocokKain.filter((r) => r.series.toLowerCase() === series.toLowerCase()) : cocokKain;
        if (!baris.length) {
          return {
            ok: false,
            message: `[CEK STOK: ${w} ${series}${kain ? ` ${kain}` : ''}] Series ini tidak ada di hasil cari_produk giliran ini. Cek stoknya dulu, jangan klaim.`,
          };
        }
        for (const size of ukuran) {
          if (!baris.some((r) => r.ada.includes(size))) {
            const adaDi = cocokKain.filter((r) => r.ada.includes(size)).map((r) => r.series).filter(Boolean);
            return {
              ok: false,
              message:
                `[CEK STOK: ${w} ${series || 'semua series'}${kain ? ` ${kain}` : ''} size ${size}] Stok size ${size} KOSONG di hasil cari_produk. ` +
                'Jangan tulis "masih ada". ' +
                (adaDi.length ? `Size ${size} yang ada: ${[...new Set(adaDi)].join(', ')}. ` : `Size ${size} kosong di semua series. `) +
                'Tawarkan series/size lain yang ada, atau pre-order bila produknya boleh PO.',
            };
          }
        }
      }
    }
  }
  return { ok: true };
}

const WARNA_PO = ['Superblack', 'Broken White', 'Latte', 'Deep Maroon', 'Grey Indigo'];
const PO_TIDAK =
  /pre-?order[^.!?\n]{0,50}\b(?:belum bisa|tidak bisa|nggak bisa|gak bisa|ga bisa|belum dibuka|tidak tersedia|ditutup|belum ada)\b(?!\s+(?:dibatal|diubah|dikembali|ditukar|di-?refund))|\b(?:belum|tidak|nggak|gak|ga)\s+(?:bisa|dibuka|tersedia|ada)\b(?!\s+(?:dibatal|diubah|dikembali|ditukar|di-?refund))[^.!?\n]{0,30}pre-?order/i;
const SEBUT_PO = /pre-?order|\bPO\b/i;

/**
 * Pre-Order: (a) jangan bilang "pre-order belum/tidak bisa" untuk warna yang boleh PO (kasus 20 Des 2026);
 * (b) kalau warna yang boleh PO kosong di ukuran yang diminta, pesan harus menawarkan Pre-Order.
 * Fail-open: tanpa data stok atau tanpa warna yang jelas, tidak ada yang ditolak.
 */
export function cekPreorder(pesan: string, rows: StokRow[] | undefined, pilihan: Pilihan | undefined): HasilStok {
  const lower = String(pesan || '').toLowerCase();
  const warnaPesan = WARNA_PO.filter((w) => lower.includes(w.toLowerCase()));
  const warnaKonteks = [...new Set([...warnaPesan, ...(pilihan?.warna || []).filter((w) => WARNA_PO.includes(w))])];

  if (PO_TIDAK.test(pesan) && warnaKonteks.length) {
    return {
      ok: false,
      message:
        `[CEK PO: ${warnaKonteks.join('/')}] Pre-Order BISA untuk thobe ${WARNA_PO.join(', ')} (kain B-01/B-02), proses 21 hari. ` +
        'Jangan bilang pre-order belum/tidak bisa. Tawarkan Pre-Order; kalau customer setuju, lanjutkan sampai invoice Pre-Order ' +
        '(rekap_pesanan dengan preorder: true), lalu catat_closing setelah customer transfer lunas.',
    };
  }

  if (!rows?.length || SEBUT_PO.test(pesan)) return { ok: true };
  for (const s of String(pesan || '').split(/[.!?\n]+/).map((x) => x.trim()).filter(Boolean)) {
    if (!/\b(?:habis|kosong)\b/i.test(s)) continue;
    const ukuran = ukuranDiKalimat(s);
    const warna = WARNA_PO.filter((w) => s.toLowerCase().includes(w.toLowerCase()));
    if (!ukuran.length || !warna.length) continue;
    for (const w of warna) {
      const baris = rows.filter((r) => r.po && r.name.toLowerCase().includes(w.toLowerCase()));
      const habis = ukuran.filter((u) => baris.length && baris.every((r) => !r.ada.includes(u) && r.semua.includes(u)));
      if (habis.length) {
        return {
          ok: false,
          message:
            `[CEK PO: ${w} size ${habis.join('/')}] Warna ini boleh Pre-Order saat kosong. Tawarkan Pre-Order (proses 21 hari) di pesan yang sama, ` +
            'singkat, tanpa menjelaskan pembayaran dulu. Contoh: "Broken White size L lagi kosong Ka, tapi bisa pre-order. Prosesnya 21 hari."',
        };
      }
    }
  }
  return { ok: true };
}

/**
 * Bot menyebut Pre-Order untuk ukuran yang sebenarnya ada (kasus 24 Des 2026: M kosong, disarankan XS yang stoknya 5, tapi
 * tetap ditulis "size XS pre-order"). Sengaja sempit: satu kalimat harus memuat warna, SATU ukuran, dan pre-order, tanpa
 * kata kosong/habis/masih ada; semua baris stok yang cocok harus punya ukuran itu. Selain itu dianggap benar.
 * Pemanggil menahan sekali per run: Pre-Order tetap sah kalau jumlah yang diminta melebihi stok atau pesanannya sudah berjalan.
 */
export function poPadahalReady(pesan: string, rows: StokRow[] | undefined): string {
  for (const s of String(pesan || '').split(/[.!?\n]+/)) {
    if (!SEBUT_PO.test(s) || /\b(?:kosong|habis|masih ada|ready|bukan|belum perlu|nggak perlu|tidak perlu)\b/i.test(s)) continue;
    const ukuran = ukuranDiKalimat(s);
    const lower = s.toLowerCase();
    const warna = WARNA_PO.filter((w) => lower.includes(w.toLowerCase()));
    if (ukuran.length !== 1 || warna.length !== 1 || kainDariTeks(s).some((k) => k.startsWith('C'))) continue;
    const series = SERIES.filter((x) => new RegExp(`\\b${x}\\b`, 'i').test(s));
    const kain = kainDariTeks(s)[0] || '';
    const baris = (rows || []).filter(
      (r) =>
        r.po &&
        r.name.toLowerCase().includes(warna[0].toLowerCase()) &&
        (!series.length || series.some((x) => x.toLowerCase() === r.series.toLowerCase())) &&
        (!kain || kainNorm(r.kain) === kainNorm(kain)),
    );
    if (!baris.length || !baris.every((r) => r.ada.includes(ukuran[0]))) continue;
    return (
      `[CEK PO: ${warna[0]}${series.length ? ` ${series.join('/')}` : ''} size ${ukuran[0]}] Ukuran ini ADA stoknya, bukan pre-order. ` +
      'Pesan BELUM terkirim. Tulis ulang: ukurannya ready dan bisa langsung diproses, tanpa menunggu 21 hari. ' +
      'Kecuali jumlah yang diminta melebihi stok, atau ini pesanan Pre-Order yang sudah berjalan: kirim ulang apa adanya.'
    );
  }
  return '';
}
