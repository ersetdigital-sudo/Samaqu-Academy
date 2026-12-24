/**
 * Catatan pesanan per customer: barang yang SUDAH disepakati, disimpan di luar riwayat chat supaya tidak hilang saat
 * chatnya panjang (kasus 24 Des 2026: Thobe Rp399.000 tidak masuk invoice). Bot mengisi lewat `kirim_wa`, server
 * memeriksa ke data toko; harga dan nama tidak pernah diambil dari model.
 *
 * Mode MENGAMATI: hasil banding invoice hanya dicatat (`wa_order_note_checks`), tidak ada invoice yang ditolak.
 * Semua gagal baca/tulis dibiarkan lewat: catatan tidak boleh menghalangi balasan ke customer.
 */

export interface BarangCatatan {
  product_id: string;
  nama: string;
  /** Hanya untuk produk yang variannya dibedakan warna (mis. "Kabak 04"). */
  color: string;
  size: string;
  quantity: number;
  harga: number;
  preorder: boolean;
}

export interface Catatan {
  barang: BarangCatatan[];
  potong_panjang: string;
  layanan: string;
}

export interface BarisCatatan {
  data: Catatan;
  updated_at: string;
  closed_at: string | null;
}

/** Catatan lebih lama dari ini dianggap pesanan yang tidak jadi. */
export const KEDALUWARSA_MS = 7 * 24 * 60 * 60 * 1000;
/** Pesan penutup sesudah closing tidak boleh membuka lagi catatan yang sama. */
const BARU_DITUTUP_MS = 24 * 60 * 60 * 1000;

const teks = (v: unknown, max = 80) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const ukuran = (v: unknown) => teks(v, 12).toUpperCase().replace(/^2XL$/, 'XXL');
const sama = (a: unknown, b: unknown) => teks(a).toLowerCase() === teks(b).toLowerCase();

/** Skema argumen `pesanan_customer` pada tool kirim_wa. */
export const SKEMA_PESANAN = {
  type: 'object',
  description:
    'Pesanan customer SAAT INI. Isi setiap kali customer memilih, mengganti, atau membatalkan barang. Tulis SEMUA barang yang sudah dipilih, ' +
    'bukan yang baru ditanyakan. Kosongkan kalau belum ada yang dipilih atau pesanannya sudah dibayar.',
  properties: {
    barang: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          product_id: { type: 'string', description: 'id dari cari_produk atau dari CATATAN PESANAN' },
          size: { type: 'string', description: 'Ukuran, mis. M. Kosongkan kalau belum dipilih' },
          color: { type: 'string', description: 'Hanya untuk kabak/cover, mis. "Kabak 04"' },
          quantity: { type: 'integer' },
          preorder: { type: 'boolean', description: 'true hanya kalau ukurannya kosong dan customer setuju Pre-Order' },
          batal: { type: 'boolean', description: 'true kalau customer membatalkan barang ini atau menggantinya dengan barang lain' },
        },
        required: ['product_id'],
      },
    },
    potong_panjang: { type: 'string', description: 'Permintaan potong panjang, mis. "jadi 124 cm". Tulis "batal" kalau dibatalkan' },
    layanan: { type: 'string', description: 'Layanan kirim yang dipilih, mis. EZ / ECO' },
  },
};

export const ATURAN_CATATAN =
  'ATURAN CATATAN PESANAN: isi `pesanan_customer` di kirim_wa setiap kali customer memilih, mengganti, atau membatalkan barang. ' +
  'Kalau di atas pesan masuk ada CATATAN PESANAN, itu barang yang sudah disepakati walau tidak terlihat lagi di konteks: ' +
  'masukkan semuanya ke rekap_pesanan. Kalau isi chat terbaru berbeda, ikuti chat terbaru dan perbaiki catatannya.';

const varianUntuk = (variants: any[], productId: string, color: string) => {
  const rows = variants.filter((v) => sama(v?.product_id, productId));
  return rows.find((v) => sama(v?.color, color)) || (rows.length === 1 ? rows[0] : null);
};

/** Stok efektif; null = tidak diketahui. */
export function stokBarang(b: BarangCatatan, variants: any[]): number | null {
  const map = varianUntuk(variants, b.product_id, b.color)?.stock_efektif;
  const n = map && b.size in map ? Number(map[b.size]) : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Gabung kiriman model ke catatan lama. Produk yang disebut lagi diganti (ganti ukuran/jumlah); produk yang TIDAK disebut
 * tetap ada, supaya barang tidak hilang diam-diam. Keluar hanya dengan `batal: true`.
 */
export function gabungCatatan(lama: Catatan | null, masuk: any, products: any[], variants: any[]): Catatan {
  const kiriman = Array.isArray(masuk?.barang) ? masuk.barang.slice(0, 30) : [];
  const disebut = new Set(kiriman.map((k: any) => teks(k?.product_id).toLowerCase()));
  const baru: BarangCatatan[] = [];
  const dikenal = new Set<string>();
  for (const k of kiriman) {
    const product = products.find((p) => sama(p?.id, k?.product_id));
    if (!product) continue;
    dikenal.add(teks(product.id).toLowerCase());
    if (k.batal === true) continue;
    const size = ukuran(k.size);
    const color = teks(k.color);
    const varian = varianUntuk(variants, product.id, color);
    baru.push({
      product_id: String(product.id),
      nama: [product.name, product.series].map((v) => teks(v)).filter((v, i, all) => v && all.indexOf(v) === i).join(' '),
      color: varian && !sama(varian.color, 'default') ? teks(varian.color) : color,
      size,
      quantity: Math.max(1, Math.min(999, Math.round(Number(k.quantity)) || 1)),
      harga: Number(varian?.prices?.[size]) || Number(product.price) || 0,
      preorder: k.preorder === true,
    });
  }
  const tetap = (lama?.barang || []).filter((b) => {
    const id = b.product_id.toLowerCase();
    return !(disebut.has(id) && dikenal.has(id));
  });
  const potong = teks(masuk?.potong_panjang);
  return {
    barang: [...tetap, ...baru],
    potong_panjang: /^batal$/i.test(potong) ? '' : potong || lama?.potong_panjang || '',
    layanan: teks(masuk?.layanan, 20) || lama?.layanan || '',
  };
}

const label = (b: BarangCatatan) => [b.color.toLowerCase().startsWith(b.nama.toLowerCase()) ? '' : b.nama, b.color, b.size && b.size !== 'ALL SIZE' ? `size ${b.size}` : ''].filter(Boolean).join(' ');

/** Yang kurang atau berbeda di invoice dibanding catatan. Kosong = cocok. */
export function bandingInvoice(c: Catatan, items: any[], potongPanjang: unknown, variants: any[]): string[] {
  const masalah: string[] = [];
  for (const id of new Set(c.barang.map((b) => b.product_id))) {
    const catat = c.barang.filter((b) => b.product_id === id);
    const tagih = (items || []).filter((i) => sama(i?.product_id, id));
    if (!tagih.length) {
      masalah.push(...catat.map((b) => `kurang: ${label(b)}`));
      continue;
    }
    for (const b of catat) {
      if (b.size && b.size !== 'ALL SIZE' && !tagih.some((i) => ukuran(i?.size) === b.size)) masalah.push(`ukuran beda: ${label(b)}`);
    }
    const jumlah = (rows: any[]) => rows.reduce((n, r) => n + (Number(r?.quantity) || 1), 0);
    if (jumlah(tagih) < jumlah(catat)) masalah.push(`jumlah kurang: ${catat[0].nama}, catatan ${jumlah(catat)}, invoice ${jumlah(tagih)}`);
  }
  if (c.potong_panjang && !teks(potongPanjang) && !(items || []).some((i) => sama(i?.product_id, 'jasa-potong-panjang'))) {
    masalah.push(`kurang: potong panjang ${c.potong_panjang}`);
  }
  for (const b of c.barang) {
    if (b.preorder && (stokBarang(b, variants) ?? 0) >= b.quantity) masalah.push(`pre-order padahal ready: ${label(b)}`);
  }
  return masalah;
}

/** Catatan masih berlaku? Kosong, sudah ditutup, atau lebih dari 7 hari = tidak. */
export const masihBerlaku = (row: BarisCatatan | null | undefined, now = Date.now()): row is BarisCatatan =>
  Boolean(row && !row.closed_at && now - Date.parse(row.updated_at) < KEDALUWARSA_MS && (row.data?.barang?.length || row.data?.potong_panjang));

/** Teks untuk model. `dilepasAdmin` = waktu admin mengembalikan chat ke bot. */
export function catatanSebagaiTeks(row: BarisCatatan | null | undefined, dilepasAdmin?: string | null): string {
  if (!masihBerlaku(row)) return '';
  const c = row.data;
  const baris = c.barang.map(
    (b) => `- ${label(b)}, ${b.quantity} pcs, Rp${b.harga.toLocaleString('id-ID')}${b.preorder ? ', Pre-Order' : ''} (id:${b.product_id})`,
  );
  if (c.potong_panjang) baris.push(`- Potong panjang: ${c.potong_panjang}`);
  if (c.layanan) baris.push(`- Kurir: J&T ${c.layanan}`);
  const cekUlang = dilepasAdmin && Date.parse(dilepasAdmin) > Date.parse(row.updated_at)
    ? '\nChat ini sempat ditangani admin sesudah catatan dibuat. Pastikan isinya ke customer sebelum membuat rekap.'
    : '';
  return `CATATAN PESANAN (sudah disepakati customer):\n${baris.join('\n')}${cekUlang}\n\n`;
}

export async function bacaCatatan(service: any, sender: string): Promise<BarisCatatan | null> {
  if (!service || !sender) return null;
  const { data, error } = await service.from('wa_order_notes').select('data,updated_at,closed_at').eq('sender', sender).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/** Pesanan yang baru ditutup ditulis ulang oleh pesan penutup ("pesanannya saya siapkan")? */
export function pesananBaruDitutup(row: BarisCatatan | null, c: Catatan, now = Date.now()): boolean {
  if (!row?.closed_at || now - Date.parse(row.closed_at) > BARU_DITUTUP_MS) return false;
  const lama = new Set((row.data?.barang || []).map((b) => b.product_id));
  return c.barang.every((b) => lama.has(b.product_id));
}
