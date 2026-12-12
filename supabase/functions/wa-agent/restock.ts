import { normalizePhone } from '../_shared/wa/closing-core.mjs';

/**
 * Daftar tunggu restock: customer minta dikabari saat barang ready lagi (sekitar 1 permintaan per hari, Nov-Des 2026).
 * Bot mencatat sendiri lewat tool `daftar_tunggu`; admin lewat form di panel. Penotifnya cron di website.
 */
export const ATURAN_RESTOCK =
  'ATURAN KABARI SAAT STOK MASUK: kalau customer minta dikabari saat barang tersedia lagi (mis. "kabari ya kalau udah ready", "nanti kabarin"), ' +
  'panggil daftar_tunggu dengan product_id dari cari_produk, warna, dan size yang ia tunggu. Kalau barang atau size-nya belum jelas, tanya dulu. ' +
  'Boleh tanya nama sekali saja, natural: "Boleh tau nama Kakak siapa, biar nanti saya sapa dengan benar?". Nama opsional: kalau customer tidak mau memberi, tetap catat tanpa nama dan jangan menanyakan lagi. ' +
  'Setelah tercatat, balas singkat bahwa kamu akan mengabari lewat chat ini begitu stoknya masuk. Jangan menjanjikan tanggal stok masuk, dan jangan mencatat kalau stok size itu sebenarnya masih ada. ' +
  'Warna harus salah satu warna yang tercantum di bawah id itu pada hasil cari_produk; kalau varian yang diminta customer tidak ada di katalog, jangan didaftarkan, jelaskan dengan jujur dan gunakan teruskan_admin.';

export type WaitlistEntry = {
  nomor: string;
  nama: string | null;
  product_id: string;
  produk: string;
  warna: string | null;
  size: string;
  sumber: 'bot' | 'admin';
  inbox_id: string | null;
};

const SIZES = new Set(['XS', 'S', 'M', 'L', 'XL', 'XXL', 'ALL SIZE']);

/** Rapikan argumen tool jadi baris tabel; string = alasan penolakan untuk model. */
export function buildWaitlistEntry(args: any, senderNomor: string): WaitlistEntry | string {
  const nomor = normalizePhone(args?.nomor || senderNomor);
  if (!nomor) return 'nomor customer wajib.';
  const productId = String(args?.product_id || '').trim();
  if (!productId) return 'product_id kosong: ambil id persis dari hasil cari_produk (bagian "id:..."), jangan dikarang.';
  const size = String(args?.size || '').trim().toUpperCase().replace(/^2XL$/, 'XXL');
  if (!SIZES.has(size)) return 'size wajib salah satu: XS, S, M, L, XL, XXL (tanya customer kalau belum jelas).';
  const produk = String(args?.produk || '').trim() || productId;
  const nama = String(args?.nama || '').trim().slice(0, 60);
  const warna = String(args?.warna || '').trim().slice(0, 60);
  return {
    nomor,
    nama: nama || null,
    product_id: productId,
    produk,
    warna: warna || null,
    size,
    sumber: 'bot',
    inbox_id: String(args?.inbox_id || '').trim() || null,
  };
}

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const COBA_LAGI = 'Jangan catat dulu: panggil cari_produk lagi dan pakai id yang warnanya cocok. Kalau warna itu memang tidak ada di katalog, jangan didaftarkan; jelaskan ke customer dan gunakan teruskan_admin.';

/**
 * Cocokkan product_id + warna dengan katalog (baris /api/ops/product-variants?for=sale).
 * null = boleh disimpan; string = alasan tolak untuk model. Sengaja longgar: yang ditolak hanya yang jelas salah
 * (kejadian 10 Des 2026: koko-sand-beige tercatat dengan warna Putih).
 */
export function cekProdukWarna(entry: Pick<WaitlistEntry, 'product_id' | 'warna'>, variants: any[]): string | null {
  const id = norm(entry.product_id);
  const rows = variants.filter((v) => norm(v?.product_id) === id);
  if (!rows.length) {
    if (/^kabak[-_ ]?\d{1,2}$/.test(id)) return null; // alias kabak-NN dipetakan server website
    return `product_id "${entry.product_id}" tidak ada di katalog. Panggil cari_produk lagi dan salin id persis (bagian "id:...").`;
  }
  const warna = norm(entry.warna);
  if (!warna) return null;
  const nama = norm(rows[0]?.product_name);
  const colors = [...new Set(rows.map((v) => norm(v?.color)).filter((c) => c && c !== 'default'))];
  if (colors.length) {
    if (colors.some((c) => c.includes(warna) || warna.includes(c))) return null;
    return `Warna "${entry.warna}" tidak ada di ${rows[0]?.product_name || entry.product_id} (id ${entry.product_id}; warnanya: ${colors.join(', ')}). ${COBA_LAGI}`;
  }
  // Varian "default": warna hanya ada di nama produk. Tolak hanya kalau warna itu jelas milik produk LAIN.
  if (nama.includes(warna) || (nama && warna.includes(nama)) || id.includes(warna.replace(/ /g, '-'))) return null;
  const milikLain = variants.some((v) => norm(v?.product_id) !== id && norm(v?.product_name).includes(warna));
  if (!milikLain) return null;
  return `id ${entry.product_id} adalah "${rows[0]?.product_name}", warnanya bukan "${entry.warna}". ${COBA_LAGI}`;
}

/**
 * Pemeriksa sebelum simpan. Katalog gagal diambil/kosong = fail-open (tetap simpan seperti dulu; cron website
 * juga tidak mengabari warna yang tidak ada). Kalau cocok, nama produk diambil dari katalog.
 */
export async function cekKatalog(
  entry: WaitlistEntry,
  ambilVarian: () => Promise<any>,
): Promise<{ tolak: string } | { produk: string | null }> {
  let variants: any[];
  try {
    const json = await ambilVarian();
    variants = Array.isArray(json?.items) ? json.items : [];
  } catch {
    return { produk: null };
  }
  if (!variants.length) return { produk: null };
  const tolak = cekProdukWarna(entry, variants);
  if (tolak) return { tolak };
  const row = variants.find((v) => norm(v?.product_id) === norm(entry.product_id));
  return { produk: row?.product_name ? String(row.product_name) : null };
}

const warnaBersih = (v: unknown) => {
  const t = norm(v);
  return /^(null|undefined|-)$/.test(t) ? '' : t;
};

/**
 * Baris yang sama (nomor + produk + size, masih menunggu) sudah ada, jadi TIDAK dibuat baris baru (batasan unik di database).
 * - Nama dari catatan baru hanya mengisi baris lama yang belum punya nama; nama yang sudah ada tidak ditimpa.
 * - Kalau warnanya BEDA dari yang tercatat (batasan unik tidak memuat warna), jangan bilang "sudah ada": model diminta eskalasi.
 * Gagal membaca/mengisi nama tidak boleh menggagalkan jawaban ke customer.
 */
async function sudahTerdaftar(service: any, entry: WaitlistEntry, label: string): Promise<{ text: string; isError?: boolean }> {
  try {
    const { data } = await service
      .from('restock_waitlist')
      .select('id, nama, warna')
      .eq('nomor', entry.nomor)
      .eq('product_id', entry.product_id)
      .eq('size', entry.size)
      .eq('status', 'menunggu')
      .limit(1);
    const lama = Array.isArray(data) ? data[0] : null;
    if (lama) {
      const warnaLama = warnaBersih(lama.warna);
      const warnaBaru = warnaBersih(entry.warna);
      if (warnaLama && warnaBaru && warnaLama !== warnaBaru) {
        return {
          isError: true,
          text: `Customer ini sudah menunggu ${entry.produk} size ${entry.size} warna ${lama.warna}. Sistem belum bisa menyimpan warna ${entry.warna} untuk produk dan size yang sama: jangan bilang sudah tercatat, gunakan teruskan_admin.`,
        };
      }
      if (entry.nama && !String(lama.nama ?? '').trim()) {
        await service.from('restock_waitlist').update({ nama: entry.nama }).eq('id', lama.id).eq('status', 'menunggu');
      }
    }
  } catch {
    // tetap jawab "sudah ada": barangnya memang sudah tercatat
  }
  return { text: `${label} sudah ada di daftar tunggu customer ini. Cukup konfirmasi bahwa akan dikabari.` };
}

/** Simpan; sudah terdaftar (nomor + barang + size, masih menunggu) = tidak dobel (lihat `sudahTerdaftar`). */
export async function saveWaitlist(service: any, entry: WaitlistEntry): Promise<{ text: string; isError?: boolean }> {
  const { error } = await service.from('restock_waitlist').insert(entry);
  const label = `${entry.produk}${entry.warna ? ` ${entry.warna}` : ''} size ${entry.size}`;
  if (!error) return { text: `Tercatat di daftar tunggu: ${label}. Balas customer bahwa kamu akan mengabari saat stok masuk.` };
  if (String(error.code) === '23505') return sudahTerdaftar(service, entry, label);
  return { isError: true, text: `Gagal mencatat daftar tunggu: ${error.message}` };
}
