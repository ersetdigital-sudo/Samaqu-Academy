import type { MimoToolDefinition } from '../_shared/mimo-tools.ts';
import {
  buildAcademyPhotoMap,
  buildAcademyVideoMap,
  buildAcademyProductMap,
  buildOngkirText,
  alamatTerakhir,
  buildProductText,
  pesananTerakhir,
  fetchJntStatus,
  formatAcademyProductDetail,
  buildBestSellerText,
  bulanTerlaris,
  isPreorderEligible,
} from '../_shared/wa/tools-core.mjs';
import { beratSatuan, beratTerberat, cekTotalPesan, hitungBeratPaket, totalOngkir } from '../_shared/wa/berat-paket.mjs';
import { normalizePhone, POTONG_PANJANG_LABEL } from '../_shared/wa/closing-core.mjs';
import { runClosing } from './closing.ts';
import { buildWaitlistEntry, cekKatalog, saveWaitlist } from './restock.ts';
import { resolveProofInboxId, type ProofIndex } from './history.ts';
import { coverForCategory, readCoverStock } from './cover-stock.ts';
import { berisiInvoice, pasangInvoice, PESAN_INVOICE_TANPA_REKAP } from './invoice-rapi.ts';
import { buildRekap, ongkirBayar, pickService, type RekapLine, type RekapService } from './rekap-format.ts';
import { catatanPartai, hitungDiskonPartai, type BarisPartai } from './partai.ts';

/**
 * Rekening untuk invoice. Sumber yang sama dengan tool `info_rekening` (secret MCP_REKENING = "bank|nomor|atas nama");
 * kalau secret tidak ada, rekening resmi yang sama yang tertulis di persona. Dibaca saat dipakai, bukan saat dimuat.
 */
function rekeningBaris(): string[] {
  const [bank, nomor, atasNama] = String(Deno.env.get('MCP_REKENING') || '').split('|').map((s) => s.trim());
  return bank && nomor && atasNama
    ? [`Bank ${bank} ${nomor}`, `a.n. ${atasNama}`]
    : ['Bank BSI 7153280058', 'a.n. Ardo Babus Abdullah'];
}
import { readPromoStatus } from './promo-status.ts';
import { checkPhotoPairing, fotoContohBerwarna } from './media-pairing.ts';
import { findStockShortages, stockShortageText, ukuranTidakDijual } from './stock-guard.ts';
import { bandingInvoice, gabungCatatan, masihBerlaku, pesananBaruDitutup, SKEMA_PESANAN, type BarisCatatan } from './catatan-pesanan.ts';
import { labelPermintaan, pesanMenyuruhBayar, pesanPotongTanpaBaju, pesanRekapKurang, pesanTanpaBaju, permintaanTerakhir, potongTanpaBaju, rekapMemuat, rekapMemuatTeks, rekapTerakhirDiChat, tanpaBaju } from './rekap-lengkap.ts';
import { TOLERANSI_LEBIH_BAYAR } from './nominal-guard.ts';
import {
  cekPerawatan,
  cekSeriesFotoTerakhir,
  denganCatatanC01,
  dropRepeatGreeting,
  isRepeatPhoto,
  laporanInternal,
  PESAN_LAPORAN_INTERNAL,
  LINK_MEDIA_DI_TEKS,
  MAKS_PESAN_PER_RUN,
  PESAN_LINK_MEDIA_DI_TEKS,
  PESAN_BATAS_PER_RUN,
  PESAN_INBOX_SUDAH_DIBALAS,
  PESAN_SUDAH_SAMA,
  squashText,
  type SenderRecent,
} from './reply-guards.ts';
import { daftarHargaKepanjangan, wrongPrice, type PriceRow } from './price-guard.ts';
import { cekKlaimStok, cekPreorder, poPadahalReady, type StokRow } from './stok-guard.ts';
import { kainDariTeks, PESAN_PERNAH_BELI, pesanPilihanKabur, sudahMemastikan, type Pilihan } from './pilihan-customer.ts';
import { adaFotoBukti, denganDataLama, findUngroundedClosingData, mengakuTerimaBukti, PESAN_TANPA_FOTO } from './closing-guard.ts';
import { formatAdminHandoff } from './admin-handoff-format.ts';

/**
 * Tool bot WhatsApp server SAMAQU.
 *
 * Semua akses data lewat API /api/ops/* milik situs SAMAQU (login admin), BUKAN SQL
 * langsung — supaya aturan stok/harga/lead tetap dihitung sistem yang sudah ada.
 * Ini port dari `tools/mcp-samaqu/index.mjs` supaya perilakunya identik.
 */

const BASE_URL = (Deno.env.get('SAMAQU_BASE_URL') || 'https://www.samaqu.id').replace(/\/+$/, '');
const SUPABASE_URL = Deno.env.get('SAMAQU_SUPABASE_URL') || '';
const ANON_KEY = Deno.env.get('SAMAQU_SUPABASE_ANON_KEY') || '';
const ADMIN_EMAIL = Deno.env.get('SAMAQU_ADMIN_EMAIL') || '';
const ADMIN_PASSWORD = Deno.env.get('SAMAQU_ADMIN_PASSWORD') || '';

export const ADMIN_WA = String(Deno.env.get('SAMAQU_ADMIN_WA') || '6289601062990').replace(/\D/g, '');

let session: { token: string; expiresAt: number } | null = null;

function missingEnv(): string[] {
  const list: Array<[string, string]> = [
    ['SAMAQU_SUPABASE_URL', SUPABASE_URL],
    ['SAMAQU_SUPABASE_ANON_KEY', ANON_KEY],
    ['SAMAQU_ADMIN_EMAIL', ADMIN_EMAIL],
    ['SAMAQU_ADMIN_PASSWORD', ADMIN_PASSWORD],
  ];
  return list.filter(([, value]) => !value).map(([key]) => key);
}

async function login(): Promise<string> {
  const missing = missingEnv();
  if (missing.length) throw new Error(`Secret belum diisi: ${missing.join(', ')}`);

  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.access_token) {
    throw new Error(`Login admin gagal (${res.status})`);
  }
  session = {
    token: String(body.access_token),
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 - 60_000,
  };
  return session.token;
}

async function accessToken(): Promise<string> {
  if (session && session.expiresAt > Date.now()) return session.token;
  return login();
}

export async function opsFetch(pathname: string, init: RequestInit = {}, retry = true): Promise<any> {
  const token = await accessToken();
  const res = await fetch(`${BASE_URL}${pathname}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      // Penanda siapa yang mengklaim/membalas pesan (dipakai UI + audit).
      'x-bot-source': 'server',
      ...(init.headers || {}),
    },
  });
  if (res.status === 401 && retry) {
    session = null;
    return opsFetch(pathname, init, false);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error || `Permintaan ke ${pathname} gagal (HTTP ${res.status})`);
  }
  return body;
}

/**
 * Ongkir kosong paling sering karena "kecamatan" dari customer sebenarnya kelurahan (kasus 1 Jan 2027: "kec Mataram Timur").
 * Model diberi daftar kecamatan yang benar supaya mencoba lagi, bukan langsung mengoper ke admin.
 */
async function alasanOngkirKosong(status: number, kota: string, kecamatan: string): Promise<string> {
  if (status >= 500) {
    return 'Server ongkir sedang gangguan, alamatnya belum tentu salah. Panggil alat ini sekali lagi; kalau masih gagal baru teruskan_admin. Jangan bilang alamatnya tidak terjangkau.';
  }
  const json = await opsFetch(`/api/ops/wilayah?city=${encodeURIComponent(kota)}`).catch(() => null);
  const daftar: string[] = Array.isArray(json?.districts) ? json.districts : [];
  if (daftar.some((d) => d.toLowerCase() === kecamatan.trim().toLowerCase())) {
    return `Kecamatan ${kecamatan} benar, tapi J&T tidak punya layanan ke sana. Teruskan ke admin, jangan kirim rekap.`;
  }
  if (!daftar.length) {
    return `Kota "${kota}" tidak dikenal. Coba nama kota/kabupaten lain yang sesuai alamat customer, atau tanya customer kota dan kecamatannya. Jangan teruskan ke admin dulu.`;
  }
  return (
    `"${kecamatan}" bukan kecamatan di ${kota} (bisa jadi kelurahan atau beda ejaan). Kecamatan yang benar: ${daftar.join(', ')}. ` +
    'Kalau jelas cocok dengan salah satunya, panggil alat ini lagi SEKARANG dengan kecamatan itu, dan pakai nama yang sama di catat_closing. ' +
    'Kalau tidak yakin, tanya customer kecamatannya. JANGAN teruskan ke admin dan JANGAN bilang ongkirnya belum ada.'
  );
}

/* ─────────────────────────── format ─────────────────────────── */

const rupiah = (value: unknown) => 'Rp' + Number(value || 0).toLocaleString('id-ID');

function formatWaktu(iso: unknown): string {
  if (!iso) return '-';
  const d = new Date(String(iso));
  if (Number.isNaN(d.getTime())) return '-';
  const tanggal = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta',
  }).format(d);
  const jam = new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta',
  }).format(d).replace(':', '.');
  return `${tanggal} ${jam}`;
}

export function normPhone(raw: unknown): string {
  return String(raw || '').replace(/\D/g, '').replace(/^0+/, '').replace(/^62/, '');
}

function searchTerm(raw: string): string {
  const s = String(raw || '').trim();
  const digits = s.replace(/\D/g, '');
  const bare = s.replace(/[\s+.\-()]/g, '') === digits;
  return bare && digits.length >= 8 ? normPhone(digits) : s;
}

const PESANAN_STATUS_LABEL: Record<string, string> = {
  pending: 'Belum Bayar', diproses: 'Lunas', dikirim: 'Dikirim', selesai: 'Selesai', dibatalkan: 'Dibatalkan',
};
const RETUR_TYPE_LABEL: Record<string, string> = { tukar_size: 'Tukar Size', return: 'Retur' };
const RETUR_STATUS_LABEL: Record<string, string> = {
  diajukan: 'Diajukan', disetujui: 'Disetujui', barang_diterima: 'Barang diterima',
  pengganti_dikirim: 'Pengganti dikirim', selesai: 'Selesai', ditolak: 'Ditolak', dibatalkan: 'Dibatalkan',
};

/* ─────────────────────────── skema tool ─────────────────────────── */

export const WA_TOOLS: MimoToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'cari_produk',
      description:
        'Cari produk SAMAQU: harga final, stok efektif per ukuran, dan berat per ukuran. WAJIB dipakai ' +
        'sebelum menyebut harga/stok/ukuran/warna. Harga jangan dibulatkan dan jangan "mulai dari" kalau sama. ' +
        'Hasil berisi field foto (URL gambar) dan video (URL mp4) yang bisa dikirim lewat kirim_wa url.',
      parameters: {
        type: 'object',
        properties: {
          cari: { type: 'string', description: "Kata kunci nama/series/kain, mis. 'navy' atau 'jiharkah'" },
          kategori: { type: 'string', description: 'Thobe, Kandora, Koko, Vest, Kabak' },
          kain: { type: 'string', description: "Filter kain, mis. 'B-01' atau 'C-01'. Isi dengan kain yang diminta customer; 'semua' = tanpa filter. Kain berbeda = stok berbeda." },
          limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Jumlah produk maksimal (default 5)' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cek_ongkir',
      description:
        'Hitung tarif J&T dari Depok ke kota + kecamatan tujuan. UTAMAKAN `items`: server menghitung ' +
        'berat sendiri dari database. Kirim HANYA barang yang jadi dibeli customer: form atau invoice lama yang ia kirim ulang bukan pesanan baru, ' +
        'dan barang yang kosong tidak ikut kecuali ia setuju Pre-Order. Hasilnya memuat total siap pakai.',
      parameters: {
        type: 'object',
        properties: {
          kota: { type: 'string', description: 'Kota/kabupaten tujuan' },
          kecamatan: { type: 'string', description: 'Kecamatan tujuan' },
          items: {
            type: 'array',
            description: 'Barang yang jadi dibeli saja. Kosongkan kalau customer belum memilih barang (hasilnya perkiraan satu baju).',
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string', description: 'id dari hasil cari_produk' },
                size: { type: 'string', description: 'Ukuran, mis. M / XL' },
                quantity: { type: 'integer', description: 'Jumlah' },
                preorder: { type: 'boolean', description: 'true kalau ukurannya kosong dan customer mau Pre-Order' },
              },
              required: ['product_id', 'quantity'],
            },
          },
        },
        required: ['kota', 'kecamatan'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'rekap_pesanan',
      description:
        'WAJIB dipakai SEBELUM menagih pembayaran. Menghitung harga, berat, ongkir J&T, diskon partai (20 pcs ke atas), total, ' +
        'DAN memutuskan bonus cover + hanger (cek stok cover + customer baru) dari database. ' +
        'Hasilnya teks invoice siap kirim (sudah memuat rekening dan permintaan bukti transfer): salin persis lewat kirim_wa, ' +
        'jangan diubah atau ditambah; boleh diawali SATU blok respons singkat di atasnya. Jangan kirim rekening terpisah.',
      parameters: {
        type: 'object',
        properties: {
          inbox_id: { type: 'string', description: 'inbox_id pesan customer (nomor WA diambil dari sini untuk cek customer baru)' },
          nomor: { type: 'string', description: 'Nomor WA customer, hanya kalau data dikirim dari nomor admin (baris "Nomor:")' },
          layanan: { type: 'string', description: 'Layanan J&T yang sudah dipilih customer, mis. EZ / ECO. Kosongkan kalau belum dipilih.' },
          nama: { type: 'string', description: 'Nama penerima dari customer (bukan dari bukti transfer)' },
          alamat: { type: 'string', description: 'Alamat lengkap penerima apa adanya (jalan, RT/RW, kelurahan, kecamatan, kota, kode pos)' },
          potong_panjang: { type: 'string', description: 'Isi kalau customer minta potong panjang, mis. "5 cm"' },
          kota: { type: 'string', description: 'Kota/kabupaten tujuan' },
          kecamatan: { type: 'string', description: 'Kecamatan tujuan' },
          items: {
            type: 'array',
            description: 'Semua barang yang dipesan.',
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string', description: 'id dari hasil cari_produk' },
                size: { type: 'string', description: 'Ukuran, mis. M / XL' },
                quantity: { type: 'integer', description: 'Jumlah' },
                preorder: {
                  type: 'boolean',
                  description:
                    'true HANYA untuk thobe Superblack/Broken White/Latte/Deep Maroon/Grey Indigo (kain B-01/B-02) yang ukurannya kosong DAN customer sudah setuju Pre-Order. Server memeriksa stok dan kelayakan PO.',
                },
              },
              required: ['product_id', 'quantity'],
            },
          },
        },
        required: ['kota', 'kecamatan', 'items'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cari_area_ongkir',
      description: 'Cari kecamatan yang dikenali J&T untuk sebuah nama KOTA. Pakai sebelum cek_ongkir kalau ejaan ragu.',
      parameters: {
        type: 'object',
        properties: {
          kota: { type: 'string', description: 'Nama kota/kabupaten, mis. Kota Depok' },
        },
        required: ['kota'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cek_pesanan',
      description:
        'Cari pesanan, retur/tukar size, dan status kirim (read-only) berdasarkan nama, nomor WA, nomor pesanan ' +
        '(OPS-/SMQ-/CYO-), nomor retur (RTS-), atau nomor resi. Resi kosong = belum dikirim.',
      parameters: {
        type: 'object',
        properties: {
          cari: { type: 'string', description: 'Nama, nomor WA, nomor pesanan, nomor retur, atau nomor resi' },
          limit: { type: 'integer', minimum: 1, maximum: 10, description: 'Jumlah pesanan maksimal (default 5)' },
        },
        required: ['cari'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cek_lead_duplikat',
      description: 'Cek apakah nomor HP / username IG sudah pernah tercatat sebagai lead.',
      parameters: {
        type: 'object',
        properties: { kontak: { type: 'string', description: 'Nomor HP atau username IG' } },
        required: ['kontak'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'catat_lead',
      description:
        'Simpan lead baru ke menu Leads /ops. Nomor duplikat ditolak server. Status selalu Belum Closing ' +
        'kecuali admin mengubahnya.',
      parameters: {
        type: 'object',
        properties: {
          kontak: { type: 'string', description: 'Nomor HP customer' },
          sumber: { type: 'string', enum: ['Website', 'IG', 'WA', 'Meta ads'], description: 'Default WA' },
          pic: { type: 'string', description: 'PIC, default Agent' },
          produk: { type: 'string', description: 'Produk yang diminati (boleh nama bebas)' },
          catatan: { type: 'string', description: 'Catatan tambahan' },
          status: { type: 'string', enum: ['belum_closing', 'closing'], description: 'Default belum_closing' },
        },
        required: ['kontak'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'catat_hasil_followup',
      description:
        "Catat hasil follow-up untuk lead milik Agent (PIC 'Agent') setelah customer MEMBALAS. " +
        'Pakai hanya kalau customer jelas menunjukkan salah satu: replied (membalas biasa), interested (masih tertarik), ' +
        'not_interested (menolak, wajib alasan), stop (jelas minta tidak dihubungi lagi, hanya kalau kalimatnya tegas). ' +
        'TIDAK untuk closing (closing lewat catat_closing). Nomor harus cocok dengan tepat satu lead Agent yang masih aktif.',
      parameters: {
        type: 'object',
        properties: {
          kontak: { type: 'string', description: 'Nomor HP customer' },
          hasil: { type: 'string', enum: ['replied', 'interested', 'not_interested', 'stop'], description: 'Hasil follow-up' },
          catatan: { type: 'string', description: 'Ringkasan 1 kalimat dari balasan customer' },
          alasan: {
            type: 'string',
            enum: ['Harga tidak sesuai', 'Tidak membutuhkan produk', 'Memilih produk lain', 'Waktu pembelian belum tepat', 'Alasan lainnya'],
            description: 'Wajib kalau hasil = not_interested',
          },
        },
        required: ['kontak', 'hasil'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'catat_closing',
      description:
        'Satu langkah closing setelah bukti transfer terbaca dan nominalnya cocok dengan total rekap ' +
        `(atau lebih bayar paling banyak Rp${TOLERANSI_LEBIH_BAYAR.toLocaleString('id-ID')}; server mencatat total rekap dan menandai lebih bayar): ` +
        'catat closing, simpan draft di Perlu Review (bonus cover diputuskan server), lalu kabari admin. ' +
        'Panggil SEKALI. Jangan dipakai untuk total/penawaran yang belum dibayar, kurang bayar, atau lebih bayar di atas batas (teruskan_admin).',
      parameters: {
        type: 'object',
        properties: {
          nomor: { type: 'string', description: 'Nomor HP customer yang mengirim bukti' },
          nominal: { type: 'integer', minimum: 1000, description: 'Nominal transfer yang terbaca dari bukti, APA ADANYA (jangan diganti total pesanan)' },
          inbox_id: { type: 'string', description: 'id pesan yang memuat foto bukti transfer' },
          items: {
            type: 'array',
            description: 'Barang yang dibayar (untuk draft Perlu Review).',
            items: {
              type: 'object',
              properties: {
                product_id: { type: 'string', description: 'id dari hasil cari_produk' },
                product_name: { type: 'string' },
                color: { type: 'string' },
                size: { type: 'string' },
                quantity: { type: 'integer' },
                price: { type: 'integer' },
                preorder: { type: 'boolean', description: 'true untuk barang yang bertanda (Pre-Order) di invoice' },
              },
              required: ['product_id', 'color', 'size', 'quantity'],
            },
          },
          nama: { type: 'string', description: 'Nama penerima' },
          alamat: { type: 'string', description: 'Alamat jalan/RT-RW/patokan' },
          kelurahan: { type: 'string', description: 'Kelurahan/desa yang ditulis customer. Kosongkan kalau tidak ditulis; jangan diisi nama kecamatan atau perumahan.' },
          kecamatan: { type: 'string', description: 'Kecamatan' },
          kota: { type: 'string', description: 'Kota/kabupaten' },
          provinsi: { type: 'string', description: 'Provinsi' },
          kode_pos: { type: 'string', description: 'Kode pos dari customer. Kalau customer tidak menulisnya, isi "tidak tahu" (server mencarikan).' },
          pesanan: { type: 'string', description: 'Rincian pesanan; tiap baris WAJIB memuat nominal dari tool, mis. "Thobe Mint Karim size S x1 - Rp374.000". Salin baris Bonus dari rekap kalau ada.' },
          kurir: { type: 'string', description: 'Kurir, mis. J&T EZ' },
          ongkir: { type: 'integer', description: 'Ongkir yang dibayar customer (setelah promo ongkir kalau ada)' },
          ongkir_asli: { type: 'integer', description: 'Tarif J&T asli sebelum promo ongkir. Isi HANYA kalau rekap_pesanan menyebut ongkir_asli (promo ongkir berlaku); kalau tidak, kosongkan.' },
          potong_panjang: {
            type: 'string',
            description:
              `Isi hanya kalau customer minta ${POTONG_PANJANG_LABEL} untuk Thobe atau Kandora, mis. "dipotong 5 cm" atau "panjang akhir 138 cm". Biayanya Rp35.000, dikerjakan tim produksi SAMAQU.`,
          },
        },
        required: [
          'nomor', 'nominal', 'inbox_id', 'items', 'nama', 'alamat', 'kecamatan', 'kota',
          'provinsi', 'kode_pos', 'pesanan',
        ],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'detail_produk',
      description:
        'Ambil detail produk dari Product Knowledge Academy: deskripsi, keunggulan, bahan, ukuran, ' +
        'dan cara menjelaskan ke customer. Untuk harga/stok/foto tetap pakai cari_produk.',
      parameters: {
        type: 'object',
        properties: {
          produk: { type: 'string', description: 'Nama atau series produk, mis. Karim / Thobe Karim' },
        },
        required: ['produk'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'produk_terlaris',
      description:
        'Urutan produk paling laku dari penjualan asli. Pakai HANYA saat customer bertanya yang best seller / ' +
        'paling laku / favorit, atau minta direkomendasikan tanpa punya pilihan. Harga tetap dari cari_produk.',
      parameters: {
        type: 'object',
        properties: {
          kategori: { type: 'string', description: 'Opsional: Thobe, Kandora, Koko, Vest, Kabak' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'info_series',
      description:
        'Ambil penjelasan + FOTO resmi tiap series Thobe (Imron, Jiharkah, Nahawand, Bayati, Imalah). ' +
        'Pakai saat customer bertanya beda series, ciri kerah/placket, atau minta foto series. ' +
        'Hasil berisi field Foto (URL) yang dikirim lewat kirim_wa url. Jangan kirim video series (khusus admin).',
      parameters: {
        type: 'object',
        properties: {
          series: {
            type: 'string',
            description: 'Nama series (opsional), mis. Imron / Bayati. Kosongkan untuk semua series.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'info_bahan',
      description:
        'Ambil penjelasan + FOTO resmi tiap bahan/kain SAMAQU (mis. B-01, B-02, A-02). ' +
        'Pakai saat customer bertanya jenis bahan, karakter kain, atau minta foto bahan. ' +
        'Hasil berisi field Foto (URL) yang dikirim lewat kirim_wa url.',
      parameters: {
        type: 'object',
        properties: {
          bahan: {
            type: 'string',
            description: 'Nama atau kode bahan (opsional), mis. B-01. Kosongkan untuk semua bahan.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cek_resi',
      description:
        'Cek status pelacakan J&T langsung dari nomor resi. Pakai kalau customer menyebut nomor resi ' +
        'atau cek_pesanan tidak menemukan order-nya. Jangan menyuruh customer membuka J&T/jet.co.id.',
      parameters: {
        type: 'object',
        properties: {
          resi: { type: 'string', description: 'Nomor resi J&T, mis. JO0330311502' },
        },
        required: ['resi'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'daftar_lead',
      description: 'Lihat lead terbaru, bisa difilter tanggal dan kontak.',
      parameters: {
        type: 'object',
        properties: {
          mulai: { type: 'string', description: 'Tanggal awal YYYY-MM-DD' },
          sampai: { type: 'string', description: 'Tanggal akhir YYYY-MM-DD' },
          cari: { type: 'string', description: 'Cari potongan nomor/kontak' },
          limit: { type: 'integer', minimum: 1, maximum: 100 },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'opsi_lead',
      description: 'Ambil daftar sumber, PIC, dan nama produk katalog untuk mengisi form lead.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'kirim_wa',
      description:
        'Kirim/balas WhatsApp ke pengirim pesan. Untuk balasan, sertakan inbox_id. Tidak boleh dipakai ' +
        'untuk nomor selain pengirim pesan itu. Kalau customer minta foto, sertakan url foto produk dari cari_produk.',
      parameters: {
        type: 'object',
        properties: {
          nomor: { type: 'string', description: 'Nomor tujuan (harus sama dengan pengirim inbox_id)' },
          pesan: { type: 'string', description: 'Isi pesan / caption' },
          inbox_id: {
            type: 'string',
            description:
              'id pesan dari daftar pesan masuk. Kalau mengirim beberapa bubble (foto lalu teks penutup), cantumkan inbox_id HANYA di pesan TERAKHIR (teks penutup); ' +
              'bubble foto sebelumnya tanpa inbox_id. Satu inbox_id hanya bisa dipakai sekali.',
          },
          kutip: {
            type: 'boolean',
            description:
              'true = balasan tampil sebagai kutipan (reply) pesan customer pada inbox_id, seperti manusia yang menekan reply. ' +
              'Pakai HANYA kalau perlu menegaskan pesan mana yang dijawab: customer mengirim beberapa pesan beruntun dan kamu menjawab satu pertanyaan tertentu, ' +
              'atau jawabanmu untuk pesan yang sudah lama. Balasan biasa yang jelas nyambung: jangan dikutip (default false). Wajib ada inbox_id.',
          },
          url: {
            type: 'string',
            description:
              'URL foto atau video produk dari field foto/video cari_produk; dikirim sebagai attachment. ' +
              'Nama produk di pesan/caption HARUS sama dengan produk pada URL itu (foto kandora-navy = caption Kandora Navy);' +
              'satu panggilan = satu foto dengan caption-nya sendiri.',
          },
          pesanan_customer: SKEMA_PESANAN,
        },
        required: ['nomor', 'pesan'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'lewati_wa',
      description: 'Tandai pesan masuk tidak perlu dibalas (spam, uji coba, pesan yang sudah digabung).',
      parameters: {
        type: 'object',
        properties: {
          inbox_id: { type: 'string' },
          alasan: { type: 'string', description: 'Alasan, mis. "digabung"' },
        },
        required: ['inbox_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'daftar_tunggu',
      description:
        'Catat customer yang minta DIKABARI saat barang tersedia lagi (stok size itu habis). Nama opsional. ' +
        'Panggil setelah barang, warna, dan size jelas; product_id dari cari_produk.',
      parameters: {
        type: 'object',
        properties: {
          nomor: { type: 'string', description: 'Nomor customer (kosong = pengirim pesan ini)' },
          nama: { type: 'string', description: 'Nama customer kalau ia sebut; boleh kosong' },
          product_id: { type: 'string', description: 'id persis dari cari_produk' },
          produk: { type: 'string', description: 'Nama produk, mis. "Thobe Jiharkah"' },
          warna: { type: 'string' },
          size: { type: 'string', description: 'XS, S, M, L, XL, atau XXL' },
          inbox_id: { type: 'string' },
        },
        required: ['product_id', 'size'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'teruskan_admin',
      description:
        'Kirim ringkasan ke nomor admin SAMAQU kalau pertanyaan tidak bisa dijawab atau butuh admin. ' +
        'Jangan dipakai untuk membalas customer.',
      parameters: {
        type: 'object',
        properties: {
          pesan: { type: 'string', description: 'Ringkasan singkat pertanyaan customer' },
          nomor_customer: { type: 'string' },
          nama_customer: { type: 'string' },
          inbox_id: { type: 'string', description: 'id pesan dari daftar pesan masuk; wajib supaya masuk antrean admin' },
          alasan: { type: 'string', description: 'Alasan singkat, mis. komplain/refund/data tidak ditemukan' },
        },
        required: ['pesan'],
      },
    },
  },
];

/* ─────────────────────────── eksekusi tool ─────────────────────────── */

export interface ToolContext {
  dry: boolean;
  /** Pesanan website belum lunas milik pengirim yang mengirim gambar; lihat website-order.ts. */
  websiteOrder?: any;
  /** Peringatan rekap kurang yang sudah diberikan di run ini (sekali per hal). */
  rekapWarned?: Set<string>;
  /** nomor (normPhone) → teks invoice terakhir dari rekap_pesanan di run ini; dipakai kirim_wa supaya format dan angkanya persis. */
  invoiceResmi?: Map<string, string>;
  /** nomor (normPhone) → pesan masuk run ini + balasan 24 jam terakhir; lihat reply-guards.ts. */
  recent?: Map<string, SenderRecent>;
  /** inbox_id → nomor pengirim, dari pesan yang diklaim run ini. */
  senders: Map<string, string>;
  /** inbox_id yang sudah dibalas/dilewati, cegah dobel dalam satu run. */
  handled: Set<string>;
  /** Pesan yang akan dikirim (hanya terisi di mode dry, untuk diperiksa). */
  outbox: Array<{ nomor: string; pesan: string; inbox_id?: string }>;
  /** Daftar harga resmi + isi chat (lama → baru) untuk pengaman harga sebelum kirim. */
  priceRows?: PriceRow[];
  chatLines?: string[];
  /** true = pesan pembuka cocok pola iklan (Create Your Price / cara order). */
  adLead?: boolean;
  /** Supabase Academy, untuk catat_closing (tabel wa_closings). */
  service?: any;
  /** Pesan bergambar (bukti transfer) dari batch + riwayatnya; dipakai untuk membetulkan inbox_id closing. */
  proofs?: ProofIndex;
  /** Teks tulisan customer (batch + riwayat), untuk pagar kode pos/nama di catat_closing. */
  customerText?: string;
  /** Baris stok dari semua cari_produk di run ini (untuk pagar klaim stok di kirim_wa). */
  stokRows?: StokRow[];
  /** Warna/kain/series yang sedang dibahas customer, dibaca kode dari chat. */
  pilihan?: Pilihan;
  /** Caption foto/video terakhir yang kami kirim ke customer ini (dari riwayat), untuk guard series foto. */
  fotoTerakhir?: string;
  /** Kandidat saat customer bilang "yg ini" dan pilihannya lebih dari satu. */
  pilihanKabur?: string[];
  pernahBeli?: boolean;
  /** Hasil cek_ongkir terakhir run ini, untuk mencocokkan total di kirim_wa. */
  ongkirTerakhir?: ReturnType<typeof totalOngkir>;
  totalDitolak?: number;
  /** URL foto kain (dari info_bahan) -> kode kainnya, supaya foto tidak diberi caption kain lain. */
  fotoKain?: Map<string, string>;
  /** Catatan pesanan customer run ini (wa_order_notes); lihat catatan-pesanan.ts. */
  catatan?: BarisCatatan | null;
  /** Closing sudah tercatat di run ini: pesan penutup tidak boleh membuka catatan lagi. */
  catatanDitutup?: boolean;
  /** Hasil banding invoice terakhir (hanya untuk diperiksa di mode dry). */
  banding?: string[];
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

/** Matikan catatan pesanan tanpa deploy: secret WA_CATATAN_PESANAN = "off". */
export const catatanAktif = () => (Deno.env.get('WA_CATATAN_PESANAN') || '') !== 'off';

/** Simpan `pesanan_customer` dari kirim_wa. Dipanggil sesudah pesan terkirim; gagal = balasan tetap sah. */
async function simpanCatatan(ctx: ToolContext, sender: string, masuk: any): Promise<void> {
  if (!masuk || typeof masuk !== 'object' || !ctx.service || !sender || ctx.catatanDitutup || !catatanAktif()) return;
  try {
    const [produk, varian] = await Promise.all([opsFetch('/api/ops/products'), opsFetch('/api/ops/product-variants')]);
    const data = gabungCatatan(masihBerlaku(ctx.catatan) ? ctx.catatan.data : null, masuk, produk?.items || [], varian?.items || []);
    if (!masihBerlaku(ctx.catatan) && !data.barang.length) return;
    if (pesananBaruDitutup(ctx.catatan ?? null, data)) return;
    const row = { data, updated_at: new Date().toISOString(), closed_at: null };
    if (!ctx.dry) {
      const { error } = await ctx.service.from('wa_order_notes').upsert({ sender, ...row }, { onConflict: 'sender' });
      if (error) throw new Error(error.message);
    }
    ctx.catatan = row;
  } catch (error) {
    console.error('[CATATAN] gagal disimpan:', error instanceof Error ? error.message : error);
  }
}

async function tutupCatatan(ctx: ToolContext, sender: string): Promise<void> {
  ctx.catatanDitutup = true;
  if (ctx.dry || !ctx.service || !sender) return;
  const { error } = await ctx.service.from('wa_order_notes').update({ closed_at: new Date().toISOString() }).eq('sender', sender).is('closed_at', null);
  if (error) console.error('[CATATAN] gagal ditutup:', error.message);
}

/** Mode mengamati: bandingkan invoice dengan catatan dan simpan hasilnya. Tidak pernah menolak invoice. */
async function amatiInvoice(ctx: ToolContext, sender: string, inboxId: string, items: any[], potong: unknown, variants: any[]): Promise<void> {
  if (!ctx.service || !sender || !catatanAktif()) return;
  try {
    const catatan = masihBerlaku(ctx.catatan) ? ctx.catatan.data : null;
    const masalah = catatan ? bandingInvoice(catatan, items, potong, variants) : [];
    ctx.banding = catatan ? masalah : ['tanpa catatan'];
    if (ctx.dry) return;
    const { error } = await ctx.service.from('wa_order_note_checks').insert({
      sender,
      inbox_id: inboxId || null,
      hasil: !catatan ? 'tanpa_catatan' : masalah.length ? 'beda' : 'cocok',
      masalah,
      catatan,
      items,
    });
    if (error) throw new Error(error.message);
  } catch (error) {
    console.error('[CATATAN] banding invoice gagal:', error instanceof Error ? error.message : error);
  }
}

/** Buang baris laporan internal kalau model tidak sengaja menyertakannya. */
function cleanOutgoing(text: string): string {
  // Markup tool tidak boleh keluar ke customer (pernah bocor <tool_call>).
  if (/<tool_call|<function=|<\/?parameter|<parameter=/i.test(text)) return '';
  const lines = String(text || '').split(/\r?\n/);
  // Catatan internal model (CATATAN MODEL / TOOL / BELUM TERJAWAB / status antrean)
  // juga tidak boleh sampai ke customer.
  const internal =
    /^\s*(catatan model|catatan internal|tool\s*:|belum terjawab\s*:|pesan sudah saya siapkan tapi belum terkirim)/i;
  const cut = lines.findIndex(
    (line) => /^\s*(\d+\s+nomor ditangani|laporan\s*:)/i.test(line) || internal.test(line),
  );
  return (cut >= 0 ? lines.slice(0, cut) : lines).join('\n').trim();
}

function parseArgs(raw: string): Record<string, any> {
  try {
    const value = raw ? JSON.parse(raw) : {};
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

async function findLeadsByKontak(kontak: string): Promise<any[]> {
  const target = normPhone(kontak) || String(kontak || '').toLowerCase().replace(/^@/, '');
  const needle = /^\d+$/.test(target) ? target.slice(-9) : target;
  const json = await opsFetch(`/api/ops/leads?search=${encodeURIComponent(needle || kontak)}&limit=200&options=0`);
  return (json?.items || []).filter((lead: any) => {
    const value = normPhone(lead.kontak) || String(lead.kontak || '').toLowerCase().replace(/^@/, '');
    return value === target;
  });
}

/** Status pesanan yang membuat customer dianggap LAMA. Belum Bayar & Dibatalkan tidak dihitung. */
const COUNTED_ORDER_STATUS = new Set(['diproses', 'dikirim', 'selesai']);

/** Pagar nama/kode pos: kalau customer memakai alamat pesanan lamanya, data pesanan itu ikut sah. Gagal baca = teks apa adanya. */
async function teksPagar(ctx: ToolContext, nomor: string, alamat: unknown): Promise<string> {
  const teks = ctx.customerText || '';
  const phone = normPhone(nomor);
  if (!teks || !phone) return teks;
  try {
    const json = await opsFetch(`/api/ops/orders?search=${encodeURIComponent(phone)}&limit=50`);
    const milik = (json?.orders || []).filter((o: any) => normPhone(o.customer_whatsapp) === phone);
    return denganDataLama(teks, alamat, pesananTerakhir(milik));
  } catch {
    return teks;
  }
}

/** true = belum pernah punya pesanan terhitung; null = riwayat tidak terbaca. */
async function isFirstPurchase(nomor: string): Promise<boolean | null> {
  const phone = normPhone(nomor);
  if (!phone) return null;
  try {
    const json = await opsFetch(`/api/ops/orders?search=${encodeURIComponent(phone)}&limit=50`);
    if (!Array.isArray(json?.orders)) return null;
    return !json.orders.some(
      (o: any) => normPhone(o.customer_whatsapp) === phone && COUNTED_ORDER_STATUS.has(String(o.status || '')),
    );
  } catch {
    return null;
  }
}

/**
 * Bonus cover + hanger: hanya kalau produknya dapat cover, stok cover itu > 0, DAN customer
 * baru. Ragu (data tidak terbaca) = tidak ada bonus; lebih aman daripada menjanjikan.
 */
export async function decideBonus(covers: Set<string>, nomor: string): Promise<{ cover: string | null; reason: string }> {
  if (!covers.size) return { cover: null, reason: 'produk tidak termasuk promo cover' };
  // Saklar "Free Cover Hanger (khusus bot)" di menu Promo: mati / di luar tanggal = tanpa bonus. Tidak terbaca = perilaku lama (lanjut).
  const promoStatus = await readPromoStatus(opsFetch);
  if (promoStatus && promoStatus.fchBot === false) return { cover: null, reason: 'promo free cover hanger bot sedang tidak berlaku (pengaturan admin)' };
  if (!nomor) return { cover: null, reason: 'nomor customer tidak diketahui' };
  const [stock, first] = await Promise.all([readCoverStock(), isFirstPurchase(nomor)]);
  if (first === null) return { cover: null, reason: 'riwayat pesanan tidak terbaca' };
  if (!first) return { cover: null, reason: 'customer lama (sudah ada pesanan Lunas/Dikirim/Selesai)' };
  if (!stock) return { cover: null, reason: 'stok cover tidak terbaca' };
  const cover = [...covers].find((name) => (stock.get(name) ?? 0) > 0);
  if (!cover) return { cover: null, reason: 'stok cover habis' };
  return { cover, reason: 'customer baru dan stok cover ada' };
}

function wibToday(): string {
  const w = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return w.toISOString().slice(0, 10);
}

function wibClock(): string {
  const w = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return `${String(w.getUTCHours()).padStart(2, '0')}.${String(w.getUTCMinutes()).padStart(2, '0')}`;
}

export async function executeTool(
  name: string,
  rawArgs: string,
  ctx: ToolContext,
): Promise<ToolResult> {
  const args = parseArgs(rawArgs);

  try {
    switch (name) {
      case 'cari_produk': {
        const [produkJson, varianJson] = await Promise.all([
          opsFetch('/api/ops/products'),
          opsFetch('/api/ops/product-variants?for=sale'),
        ]);
        let academyPhotos = new Map<string, string>();
        let academyVideos = new Map<string, string>();
        let academyProducts = new Map<string, any>();
        try {
          if (ctx.service) {
            const { data } = await ctx.service
              .from('content_items')
              .select('data')
              .eq('type', 'product');
            academyPhotos = buildAcademyPhotoMap(data || []);
            academyVideos = buildAcademyVideoMap(data || []);
            academyProducts = buildAcademyProductMap(data || []);
          }
        } catch {
          // fallback ke foto katalog
        }
        const kategoriArg = String(args.kategori || '');
        // Kain: dari argumen model; kalau kosong dan customer sudah jelas menyebut SATU kain, pakai itu
        // (hanya thobe/kandora, dan kembali ke tanpa filter kalau hasilnya kosong).
        const kainArg = String(args.kain || '').trim();
        const kainOtomatis =
          !kainArg && ctx.pilihan?.kain.length === 1 && (!kategoriArg || /^(thobe|kandora)$/i.test(kategoriArg))
            ? ctx.pilihan.kain[0]
            : '';
        const bangun = (kain: string) =>
          buildProductText({
            produkJson,
            varianJson,
            cari: String(args.cari || ''),
            kategori: kategoriArg,
            kain,
            limit: Number(args.limit) || 5,
            academyPhotos,
            academyVideos,
            academyProducts,
            onRows: (baris: StokRow[]) => {
              const sudah = new Set((ctx.stokRows || []).map((r) => r.id));
              ctx.stokRows = [...(ctx.stokRows || []), ...baris.filter((r) => !sudah.has(r.id))];
            },
          });
        let teks = bangun(kainArg || kainOtomatis);
        if (kainOtomatis && /^Tidak ada produk kain/.test(teks)) teks = bangun('');
        return { text: teks };
      }

      case 'cek_ongkir': {
        // Berat dihitung SERVER dari item, bukan dari hitungan model. Dulu model mengirim
        // berat satu baju untuk pesanan 2 baju sehingga tarif keluar 9.000 padahal
        // berat total seharusnya lebih tinggi. Berat tiap baju diambil dari produk.
        const items = Array.isArray(args.items) ? args.items : [];
        const variants = (await opsFetch('/api/ops/product-variants'))?.items || [];
        const paket = items.length ? hitungBeratPaket(items, variants) : null;
        if (paket?.error) return { isError: true, text: paket.error };
        const kosong = (paket?.kosong || []).filter((k: any) => k.item?.preorder !== true);
        if (kosong.length) {
          return {
            isError: true,
            text:
              `Ongkir BELUM dihitung, stok tidak cukup: ${kosong.map((k: any) => `${k.nama} (stok ${k.stok}, diminta ${k.diminta})`).join('; ')}. ` +
              'Panggil lagi TANPA barang itu. Kalau customer memang mau Pre-Order barang itu, beri preorder: true.',
          };
        }
        // Barang belum dipilih: perkiraan satu baju dari berat terberat di database, bukan angka karangan.
        const weight = paket?.gram || beratTerberat(variants);

        if (!weight || weight <= 0) {
          return {
            isError: true,
            text: 'Berat tidak terbaca dari database. Jangan menebak ongkir; coba lagi atau teruskan ke admin.',
          };
        }

        const body = JSON.stringify({
          city: String(args.kota || ''),
          district: String(args.kecamatan || ''),
          weight,
        });
        const res = await fetch(`${BASE_URL}/api/shipping/jnt-cost`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        const json = await res.json().catch(() => null);
        const rows = Array.isArray(json?.data) ? json.data : [];
        if (!rows.length && json?.configured !== false) {
          return { isError: true, text: await alasanOngkirKosong(res.status, String(args.kota || ''), String(args.kecamatan || '')) };
        }
        ctx.ongkirTerakhir = paket ? totalOngkir(paket, rows) : null;
        const catatan = paket
          ? `Barang yang dihitung (berat dari database): ${(paket.rincian || []).join('; ')}. Kalau ada yang tidak jadi dibeli customer, hitung ulang tanpa barang itu.` +
            (ctx.ongkirTerakhir ? `\n${ctx.ongkirTerakhir.teks}` : '')
          : 'PERKIRAAN untuk satu baju (barang belum dipilih). Jangan sebut total; hitung ulang dengan `items` setelah customer memilih.';
        return {
          text:
            buildOngkirText({
              rows,
              kota: String(args.kota || ''),
              kecamatan: String(args.kecamatan || ''),
              berat_gram: weight,
              configured: json?.configured,
            }) + `\n${catatan}`,
        };
      }

      case 'rekap_pesanan': {
        const items = Array.isArray(args.items) ? args.items : [];
        if (!items.length) return { isError: true, text: 'items wajib diisi.' };

        // Nama penerima dicek SEJAK rekap (2 Des 2026: nama profil WA "Ahmad Wahyudin" lolos sampai sesudah transfer).
        if (String(args.nama || '').trim() && !ctx.proofs?.mediaIds.size) {
          const nomorRekap = String(args.nomor || ctx.senders.get(String(args.inbox_id || '')) || '');
          const teks = await teksPagar(ctx, nomorRekap, args.alamat);
          if (findUngroundedClosingData(args, teks).some((p) => p.startsWith('nama'))) {
            return { isError: true, text: 'Nama penerima belum pernah ditulis customer (jangan pakai nama profil WhatsApp). Tanya dulu: "Ka, nama penerima paketnya siapa ya?"' };
          }
        }

        const [productsJson, variantsJson] = await Promise.all([
          opsFetch('/api/ops/products'),
          opsFetch('/api/ops/product-variants'),
        ]);
        const products = new Map<string, any>(
          (productsJson?.items || []).map((p: any) => [String(p.id), p]),
        );
        const variants = new Map<string, any>(
          (variantsJson?.items || []).map((v: any) => [String(v.product_id), v]),
        );

        // Stok dicek di kode (bukan ingatan model): size habis ditolak sebelum rekap dibuat.
        // Kecuali barang Pre-Order: item bertanda preorder:true yang stoknya memang kurang dan produknya boleh PO.
        const withName = (item: any) => ({
          ...item,
          product_name: item?.product_name || [products.get(String(item?.product_id))?.name, products.get(String(item?.product_id))?.series].filter(Boolean).join(' '),
        });
        const tidakDijual = ukuranTidakDijual(items.map(withName), variantsJson?.items || []);
        if (tidakDijual) return { isError: true, text: tidakDijual };
        const poItems = new Set<any>();
        const shortages: ReturnType<typeof findStockShortages> = [];
        let bolehPoTapiBelumDitandai = false;
        for (const item of items) {
          const kurang = findStockShortages([withName(item)], variantsJson?.items || []);
          if (!kurang.length) continue;
          const produkItem = products.get(String(item?.product_id));
          if (produkItem && isPreorderEligible(produkItem)) {
            if (item?.preorder === true) {
              poItems.add(item);
              continue;
            }
            bolehPoTapiBelumDitandai = true;
          }
          shortages.push(...kurang);
        }
        if (shortages.length) {
          return {
            isError: true,
            text:
              stockShortageText(shortages) +
              (bolehPoTapiBelumDitandai
                ? '\nProduk ini boleh PRE-ORDER (21 hari). Kalau customer SUDAH setuju Pre-Order, ulangi rekap_pesanan dengan preorder: true pada item itu. Kalau belum, tawarkan Pre-Order dulu.'
                : ''),
          };
        }

        // Barang yang customer minta harus ada di rekap. Ditolak SEKALI per hal supaya perubahan yang disengaja tetap bisa lanjut.
        ctx.rekapWarned ??= new Set<string>();
        const diminta = permintaanTerakhir(ctx.chatLines || []);
        if (diminta && !rekapMemuat(diminta, items, products) && !ctx.rekapWarned.has(`rekap|${labelPermintaan(diminta)}`)) {
          ctx.rekapWarned.add(`rekap|${labelPermintaan(diminta)}`);
          return { isError: true, text: pesanRekapKurang(diminta) };
        }
        // Selalu ditolak (bukan sekali): tidak bergantung pada riwayat chat yang terbaca.
        if (potongTanpaBaju(items, products, args.potong_panjang)) return { isError: true, text: pesanPotongTanpaBaju };
        if (tanpaBaju(items, products) && !ctx.rekapWarned.has('tanpa-baju')) {
          ctx.rekapWarned.add('tanpa-baju');
          return { isError: true, text: pesanTanpaBaju };
        }

        const lines: RekapLine[] = [];
        const dasarPartai: BarisPartai[] = [];
        const covers = new Set<string>();
        let weight = 0;

        for (const item of items) {
          const productId = String(item?.product_id || '').trim();
          const size = String(item?.size || '').toUpperCase();
          const quantity = Math.max(1, Number(item?.quantity) || 1);
          const product = products.get(productId);
          if (!product) {
            return {
              isError: true,
              text: `Produk "${productId}" tidak ditemukan. Ambil product_id dari hasil cari_produk.`,
            };
          }
          const variant = variants.get(productId);
          const price =
            Number(variant?.prices?.[size]) ||
            Number(product.price) ||
            0;
          const gram = beratSatuan(item, variantsJson?.items, product);
          if (gram === null) return { isError: true, text: `Berat ${product.name} belum diisi di database. Jangan ditebak: teruskan ke admin.` };
          weight += gram * quantity;
          const kain = product.jenis_kain?.name || product.kain;
          const label = [product.name, product.series].filter(Boolean).join(' ') +
            (kain ? ` (kain ${kain})` : '') + (size ? ` ${size}` : '');
          // Invoice: pakaian = "produk series (kain X), size M"; cover/kabak = nama varian (mis. "Cover Thobe + Hanger") tanpa size.
          const pakaian = ['thobe', 'kandora', 'koko', 'vest'].includes(String(product.category || '').trim().toLowerCase());
          const namaProduk = [product.name, product.series].filter(Boolean).join(' ');
          lines.push({
            label,
            quantity,
            amount: price * quantity,
            produk: pakaian ? namaProduk + (kain ? ` (kain ${kain})` : '') : String(item?.color || '').trim() || namaProduk,
            size: pakaian ? size : '',
            unit: price,
            ...(poItems.has(item) ? { preorder: true } : {}),
          });
          dasarPartai.push({ kategori: product.category, quantity, amount: price * quantity });
          const cover = coverForCategory(product.category);
          if (cover) covers.add(cover);
        }

        const ongkirRes = await fetch(`${BASE_URL}/api/shipping/jnt-cost`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            city: String(args.kota || ''),
            district: String(args.kecamatan || ''),
            weight,
          }),
        });
        const ongkirJson = await ongkirRes.json().catch(() => null);
        const services: RekapService[] = (Array.isArray(ongkirJson?.data) ? ongkirJson.data : []).map(
          (s: any) => ({
            name: String(s.service || 'Reguler').replace(/^j&t\s*/i, '').trim(),
            cost: Number(s.cost) || 0,
            etd: s.etd ? String(s.etd) : undefined,
            // Promo ongkir (hanya ada kalau sedang berlaku; dihitung server website).
            ...(s.promoLabel && typeof s.payCost === 'number'
              ? { payCost: Number(s.payCost) || 0, discount: Number(s.discount) || 0, promoLabel: String(s.promoLabel) }
              : {}),
          }),
        );
        if (!services.length) {
          return { isError: true, text: await alasanOngkirKosong(ongkirRes.status, String(args.kota || ''), String(args.kecamatan || '')) };
        }

        // Bonus diputuskan di sini, bukan oleh model: perlu stok cover > 0 DAN customer baru.
        const nomor = ctx.senders.get(String(args.inbox_id || '')) || normalizePhone(args.nomor);
        const bonus = await decideBonus(covers, nomor);

        const shipTo = [String(args.nama || '').trim(), String(args.alamat || '').trim()]
          .filter(Boolean)
          .join(', ');
        // Diskon partai (20-99 pcs 15%, 100+ 25%) dihitung di kode dari harga katalog yang sama dengan baris di atas.
        const partai = hitungDiskonPartai(dasarPartai);
        // Pesanan kena diskon partai TIDAK dapat free cover + hanger (acc Surya 12 Des 2026).
        const bonusCover = partai.diskon > 0 ? null : bonus.cover;
        const rekap = buildRekap({
          lines,
          services,
          chosenService: String(args.layanan || ''),
          bonus: bonusCover,
          potongPanjang: args.potong_panjang
            ? { label: String(args.potong_panjang).trim(), amount: 35_000 }
            : null,
          diskonPartai: partai,
          nama: String(args.nama || ''),
          nomor,
          alamat: String(args.alamat || ''),
          rekening: rekeningBaris(),
        });
        if (rekap.final) (ctx.invoiceResmi ??= new Map()).set(normPhone(nomor), rekap.customerText);
        if (rekap.final) await amatiInvoice(ctx, normPhone(nomor), String(args.inbox_id || ''), items, args.potong_panjang, variantsJson?.items || []);

        return {
          text: [
            'TEKS UNTUK CUSTOMER (kirim lewat kirim_wa PERSIS seperti di antara garis, tanpa diubah; boleh diawali SATU blok respons singkat di atasnya, lalu baris kosong):',
            '-----',
            rekap.customerText,
            '-----',
            `CATATAN INTERNAL (jangan dikirim): bonus ${bonusCover ? 'YA' : 'TIDAK'} — ${partai.diskon > 0 ? 'pesanan partai tidak dapat free cover' : bonus.reason}.`,
            catatanPartai(partai) ? `CATATAN INTERNAL (jangan dikirim): ${catatanPartai(partai)} sudah termasuk di Total.` : '',
            poItems.size && rekap.final
              ? 'CATATAN INTERNAL (jangan dikirim): ini invoice PRE-ORDER, dibayar LUNAS di awal, tidak ada DP. ' +
                'Setelah customer transfer penuh dan mengirim bukti: panggil catat_closing seperti biasa, dengan preorder: true pada barang Pre-Order. ' +
                'Customer transfer kurang dari total: JANGAN catat_closing, panggil teruskan_admin.'
              : '',
            (() => {
              // Promo ongkir: catat_closing perlu tahu tarif J&T asli (`ongkir_asli`) di samping ongkir yang dibayar.
              const chosen = rekap.final ? pickService(services, String(args.layanan || '')) : null;
              return chosen?.promoLabel
                ? `Untuk catat_closing: ongkir = ${ongkirBayar(chosen)}, ongkir_asli = ${chosen.cost} (promo ongkir: ${chosen.promoLabel}).`
                : '';
            })(),
            rekap.final
              ? 'Rekening SUDAH ada di teks di atas: jangan kirim rekening atau rincian terpisah. Customer tinggal transfer dan kirim bukti.'
              : 'Layanan belum dipilih: tunggu pilihan customer, lalu panggil rekap_pesanan lagi dengan `layanan`.',
            shipTo ? '' : 'Nama/alamat belum diisi: tanyakan dulu sebelum rekap final.',
          ].filter(Boolean).join('\n'),
        };
      }

      case 'cari_area_ongkir': {
        const kota = String(args.kota || '').trim();
        if (!kota) return { isError: true, text: 'Sebutkan nama kotanya dulu.' };
        const json = await opsFetch(`/api/ops/wilayah?city=${encodeURIComponent(kota)}`);
        const districts = Array.isArray(json?.districts) ? json.districts : [];
        if (!districts.length) {
          return { text: `Kota "${kota}" tidak dikenali. Coba nama lain (mis. "Kota Depok", "Kab. Bogor").` };
        }
        return { text: districts.map((d: string) => `• ${d} — ${kota}`).join('\n') };
      }

      case 'cek_pesanan': {
        // WAJIB ada identitas yang unik. Tanpa ini, `includes("")` mencocokkan SEMUA
        // pesanan (pernah kejadian: resi customer lain dikirim ke nomor baru).
        const raw = String(args.cari || '').trim();
        const digits = raw.replace(/\D/g, '');
        const isPhone = digits.length >= 8 && raw.replace(/[\s+.\-()]/g, '') === digits;
        const isOrderNo = /^(SMQ|CYO|OPS)-/i.test(raw);
        const isAwb = /^JO[0-9A-Z]{6,}$/i.test(raw);
        if (!raw) {
          return {
            isError: true,
            text: 'Sebutkan nomor HP customer (atau nomor pesanan / nomor resi) dulu. Jangan membuka daftar pesanan tanpa filter.',
          };
        }
        if (!isPhone && !isOrderNo && !isAwb) {
          return {
            isError: true,
            text: 'Pencarian pesanan harus memakai nomor HP customer, nomor pesanan (SMQ-/CYO-/OPS-), atau nomor resi — jangan pakai nama. Tanya nomor HP customer dulu.',
          };
        }

        const term = searchTerm(raw);
        const qs = new URLSearchParams();
        qs.set('search', term);
        qs.set('limit', String(Number(args.limit) || 5));
        qs.set('include_items', '1');
        const [json, returJson] = await Promise.all([
          opsFetch(`/api/ops/orders?${qs.toString()}`),
          opsFetch('/api/ops/returns?limit=1000'),
        ]);

        const phone = isPhone ? normPhone(raw) : '';
        const needle = term.toLowerCase();
        const awbNeedle = raw.toUpperCase().replace(/\s+/g, '');

        const orders = (json?.orders || []).filter((o: any) => {
          if (isPhone) return normPhone(o.customer_whatsapp) === phone;
          return [o.order_number, o.customer_name, o.awb_no]
            .filter(Boolean).some((v) => String(v).toLowerCase().includes(needle));
        });
        const returns = (returJson?.items || []).filter((r: any) => {
          if (isPhone) return normPhone(r.customer_whatsapp) === phone;
          const awbs = [r.shipping_in_awb, r.shipping_out_awb]
            .filter(Boolean).map((v) => String(v).toUpperCase().replace(/\s+/g, ''));
          if (awbNeedle && awbs.some((v) => v.includes(awbNeedle))) return true;
          return [r.return_number, r.order_number, r.customer_name]
            .filter(Boolean).some((v) => String(v).toLowerCase().includes(needle));
        });

        if (!orders.length && !returns.length) {
          return { text: `Tidak ada pesanan atau retur yang cocok dengan "${args.cari}".` };
        }

        const trackingByAwb = new Map<string, string>();
        await Promise.all(
          orders
            .filter((o: any) => o.awb_no)
            .slice(0, 5)
            .map(async (o: any) => {
              const status = await fetchJntStatus(BASE_URL, o.awb_no);
              if (status) trackingByAwb.set(String(o.awb_no), status);
            }),
        );

        const blocks: string[] = [];
        if (orders.length) {
          const lines = orders.map((o: any) => {
            const items = (o.order_items || []).map((i: any) =>
              `${i.product_name || '-'}${i.series ? ` ${i.series}` : ''}${i.kain ? ` ${i.kain}` : ''}` +
              `${i.color && i.color !== 'default' ? ` ${i.color}` : ''}${i.size ? ` ${i.size}` : ''}` +
              ` x${i.quantity || 0} @ ${rupiah(i.price)}`).join(' · ');
            const kirim = [
              o.shipping_status,
              trackingByAwb.get(String(o.awb_no)) || o.tracking_status_text,
            ].filter(Boolean).join(' · ') || '-';
            return (
              `• ${o.order_number} · ${o.customer_name || '-'} · ${formatWaktu(o.created_at)}\n` +
              `  Status pesanan: ${PESANAN_STATUS_LABEL[String(o.status || '')] || o.status || '-'}\n` +
              `  Resi J&T: ${o.awb_no || 'belum ada'} · Status kirim: ${kirim}\n` +
              `  Item: ${items || '-'} · Total: ${rupiah(o.total)}`
            );
          });
          blocks.push(`${orders.length} pesanan ditemukan (read-only):\n${lines.join('\n')}`);
        }
        if (returns.length) {
          const lines = returns.map((r: any) => {
            const items = (r.items || []).map((i: any) =>
              `${i.product_name || '-'}${i.color && i.color !== 'default' ? ` ${i.color}` : ''}` +
              `${i.size ? ` ${i.size}` : ''}${i.replacement_size ? ` → ${i.replacement_size}` : ''} x${i.qty || 0}`
            ).join(' · ');
            return (
              `• ${r.return_number} · ${RETUR_TYPE_LABEL[String(r.type || '')] || r.type || '-'} · ` +
              `${RETUR_STATUS_LABEL[String(r.status || '')] || r.status || '-'} · ${formatWaktu(r.created_at)}\n` +
              `  Pesanan: ${r.order_number || '-'} · ${r.customer_name || '-'} · ${r.customer_whatsapp || '-'}\n` +
              `  Resi masuk: ${r.shipping_in_awb || 'belum ada'} · Resi keluar: ${r.shipping_out_awb || 'belum ada'}\n` +
              `  Pengganti diterima: ${r.replacement_delivered_at ? formatWaktu(r.replacement_delivered_at) : 'belum'}\n` +
              `  Alasan: ${r.reason || '-'}\n  Item: ${items || '-'}`
            );
          });
          blocks.push(`${returns.length} retur/tukar size ditemukan (read-only):\n${lines.join('\n')}`);
        }
        // Alamat hanya untuk nomor yang SEDANG chat: nomor/resi orang lain tidak membuka alamat.
        if (phone && [...ctx.senders.values()].some((s) => normPhone(s) === phone)) {
          const alamat = alamatTerakhir(orders);
          if (alamat) blocks.push(alamat);
        }
        return { text: blocks.join('\n\n') };
      }

      case 'cek_lead_duplikat': {
        const items = await findLeadsByKontak(String(args.kontak || ''));
        if (!items.length) return { text: `Tidak ada lead dengan kontak ${args.kontak}.` };
        return {
          text: `Sudah ada ${items.length} lead dengan kontak itu:\n` +
            items.map((l: any) =>
              `• ${formatWaktu(l.created_at || l.tanggal)} · ${l.kontak} · ${l.sumber || '-'} · ` +
              `${l.status === 'closing' ? 'Closing' : 'Belum Closing'}${l.pic ? ` · PIC ${l.pic}` : ''}`
            ).join('\n'),
        };
      }

      case 'catat_lead': {
        if (ctx.dry) return { text: `DRY: lead ${args.kontak} tidak disimpan (mode uji).` };
        const rawKontak = String(args.kontak || '').trim();
        const digits = rawKontak.replace(/\D/g, '');
        // Nomor disimpan format lokal 0… (62… atau 8… diubah ke 0…).
        const kontak = digits.length >= 8
          ? digits.startsWith('62')
            ? `0${digits.slice(2)}`
            : digits.startsWith('0')
              ? digits
              : `0${digits}`
          : rawKontak;
        const dup = await findLeadsByKontak(kontak);
        if (dup.length) return { text: `Nomor ${kontak} sudah tercatat sebagai lead. Tidak dibuat baru.` };
        const row = {
          tanggal: wibToday(),
          jam: wibClock(),
          kontak,
          sumber: ctx.adLead ? 'Meta ads' : String(args.sumber || 'WA'),
          status: args.status === 'closing' ? 'closing' : 'belum_closing',
          nominal: 0,
          catatan: String(args.catatan || '').trim(),
          produk: args.produk ? String(args.produk).trim() : null,
          pic: String(args.pic || 'Agent'),
        };
        const json = await opsFetch('/api/ops/leads', {
          method: 'POST',
          body: JSON.stringify({ rows: [row], blockDuplicates: true }),
        });
        const saved = json?.items?.[0];
        if (!saved) return { isError: true, text: 'Lead gagal disimpan.' };
        return { text: `Lead tersimpan: ${saved.kontak} · ${saved.sumber || '-'} · PIC ${saved.pic || '-'}` };
      }

      case 'catat_hasil_followup': {
        if (ctx.dry) return { text: `DRY: hasil follow-up ${args.kontak} tidak disimpan (mode uji).` };
        const hasil = String(args.hasil || '');
        const alasan = args.alasan ? String(args.alasan) : '';
        if (!['replied', 'interested', 'not_interested', 'stop'].includes(hasil)) {
          return { isError: true, text: 'Hasil tidak valid. Pilih: replied, interested, not_interested, stop.' };
        }
        if (hasil === 'not_interested' && !alasan) {
          return { isError: true, text: 'Alasan wajib diisi kalau hasil = not_interested.' };
        }
        const aktif = (await findLeadsByKontak(String(args.kontak || ''))).filter(
          (l: any) =>
            l.pic === 'Agent' && !l.do_not_contact && (l.followup_status === 'baru' || l.followup_status === 'dijadwalkan'),
        );
        if (aktif.length !== 1) {
          return {
            isError: true,
            text: aktif.length
              ? 'Nomor cocok dengan lebih dari satu lead Agent, tidak dicatat.'
              : 'Tidak ada lead Agent aktif untuk nomor ini, tidak dicatat.',
          };
        }
        const lead = aktif[0];
        const selesai = hasil === 'not_interested' || hasil === 'stop';
        // Belum selesai: jadwalkan lagi 2 hari lagi jam 10.00 WIB (sama seperti kartu admin).
        const w = new Date(Date.now() + 7 * 60 * 60 * 1000);
        const nextSchedule = selesai
          ? undefined
          : new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() + 2, 3, 0, 0)).toISOString();
        await opsFetch('/api/ops/followups', {
          method: 'POST',
          body: JSON.stringify({
            action: 'record',
            leadId: lead.id,
            outcome: hasil,
            note: args.catatan ? String(args.catatan).trim() : null,
            lostReason: hasil === 'not_interested' ? alasan : undefined,
            nextSchedule,
            requestId: `bot-${lead.id}-${hasil}-${Date.now()}`,
          }),
        });
        return { text: `Hasil follow-up tersimpan: ${lead.kontak} -> ${hasil}.` };
      }

      case 'catat_closing': {
        // Pembayaran pesanan website tidak dicatat sebagai closing chat (jadi dobel); admin yang memverifikasi.
        if (ctx.websiteOrder && Number(args.nominal) === Number(ctx.websiteOrder.total)) {
          return { isError: true, text: `Ini pembayaran pesanan website ${ctx.websiteOrder.order_number}: jangan catat closing dan jangan tanya data. Panggil teruskan_admin.` };
        }
        // inbox_id dibetulkan ke pesan BERGAMBAR customer yang sama kalau model lupa/menunjuk pesan teks
        // (bukti transfer sering dikirim sebelum data alamat lengkap).
        ctx.customerText = await teksPagar(ctx, String(args.nomor || ''), args.alamat);
        if (!adaFotoBukti(ctx.proofs?.mediaIds, resolveProofInboxId(args, ctx.proofs).inbox_id)) {
          return { isError: true, text: PESAN_TANPA_FOTO };
        }
        // Rekap yang baru dikirim di run ini (alur "bukti duluan") belum ada di chatLines: ikutkan dari outbox
        // supaya pagar nominal membandingkan dengan rekap TERBARU.
        const closing = await runClosing(resolveProofInboxId(args, ctx.proofs), { ...ctx, chatLines: [...(ctx.chatLines || []), ...ctx.outbox.map((o) => o.pesan)] }, {
          opsFetch,
          adminWa: ADMIN_WA,
          decideBonus,
          rupiah,
        });
        if (!closing.isError) await tutupCatatan(ctx, normPhone(args.nomor));
        return closing;
      }

      case 'produk_terlaris': {
        const [data, varianJson] = await Promise.all([
          opsFetch(`/api/ops/best-sellers?month=${bulanTerlaris('')}`),
          opsFetch('/api/ops/product-variants?for=sale'),
        ]);
        return { text: buildBestSellerText({ data, varianJson, kategori: String((args as any)?.kategori || ''), limit: 5, denganJumlah: false }) };
      }
      case 'info_series': {
        if (!ctx.service) return { isError: true, text: 'Database Academy tidak tersedia.' };
        const { data, error } = await ctx.service
          .from('content_items')
          .select('data')
          .eq('type', 'product');
        if (error) return { isError: true, text: `Gagal ambil data series: ${error.message}` };

        const all = (data || [])
          .map((row: any) => row?.data)
          .filter(
            (d: any) =>
              d &&
              String(d.category || '').toLowerCase() === 'product series' &&
              String(d.name || '').trim(),
          );
        if (!all.length) return { text: 'Data series belum ada di Product Knowledge.' };

        const wanted = String(args.series || '').trim().toLowerCase();
        const picked = wanted
          ? all.filter((d: any) => {
              const name = String(d.name || '').toLowerCase();
              return name.includes(wanted) || wanted.includes(name);
            })
          : all;
        if (!picked.length) {
          return {
            text: `Series "${args.series}" tidak ditemukan. Series yang ada: ${all
              .map((d: any) => String(d.name || ''))
              .join(', ')}.`,
          };
        }

        const text = picked
          .map((d: any) =>
            [
              `**${String(d.name || '')}**`,
              d.collar ? `Kerah: ${String(d.collar)}` : '',
              d.placket ? `Placket: ${String(d.placket)}` : '',
              d.description ? `Deskripsi: ${String(d.description)}` : '',
              d.characteristics ? `Ciri: ${String(d.characteristics).replace(/\n/g, '; ')}` : '',
              d.image ? `Foto: ${String(d.image)}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
          )
          .join('\n\n');

        return {
          text:
            `${text}\n\n` +
            'Foto ini CONTOH MODEL KERAH saja: jangan sebut warna apa pun di caption dan jangan sajikan sebagai foto warna pesanan. ' +
            'Kirim foto series yang relevan lewat kirim_wa url (maksimal 2 foto), lalu jelaskan bedanya ' +
            'dalam 2-3 kalimat pendek. Jangan mengirim video series (khusus admin).',
        };
      }

      case 'info_bahan': {
        if (!ctx.service) return { isError: true, text: 'Database Academy tidak tersedia.' };
        const { data, error } = await ctx.service
          .from('content_items')
          .select('data')
          .eq('type', 'product');
        if (error) return { isError: true, text: `Gagal ambil data bahan: ${error.message}` };

        const all = (data || [])
          .map((row: any) => row?.data)
          .filter(
            (d: any) =>
              d &&
              String(d.category || '').toLowerCase() === 'fabric collection' &&
              String(d.name || '').trim(),
          );
        if (!all.length) return { text: 'Data bahan belum ada di Product Knowledge.' };

        const wanted = String(args.bahan || '').trim().toLowerCase();
        const picked = wanted
          ? all.filter((d: any) => {
              const name = String(d.name || '').toLowerCase();
              const code = String(d.code || '').toLowerCase();
              return name.includes(wanted) || code.includes(wanted) || wanted.includes(code);
            })
          : all;
        if (!picked.length) {
          return {
            text: `Bahan "${args.bahan}" tidak ditemukan. Bahan yang ada: ${all
              .map((d: any) => String(d.name || ''))
              .join(', ')}.`,
          };
        }

        const text = picked
          .map((d: any) =>
            [
              `**${String(d.name || '')}**${d.code ? ` (${String(d.code)})` : ''}`,
              d.composition ? `Komposisi: ${String(d.composition)}` : '',
              d.gsm ? `GSM: ${String(d.gsm)}` : '',
              d.characteristics ? `Karakteristik: ${String(d.characteristics).replace(/\n/g, '; ')}` : '',
              d.advantages ? `Keunggulan: ${String(d.advantages).replace(/\n/g, '; ')}` : '',
              d.extra ? `Info tambahan: ${String(d.extra).replace(/\n/g, '; ')}` : '',
              d.image ? `Foto: ${String(d.image)}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
          )
          .join('\n\n');

        ctx.fotoKain = ctx.fotoKain || new Map<string, string>();
        for (const d of picked) {
          const kode = kainDariTeks(`${d.code || ''} ${d.name || ''}`)[0];
          if (d.image && kode) ctx.fotoKain.set(String(d.image), kode);
        }
        return {
          text:
            `${text}\n\n` +
            'Kalau customer tanya bahan secara umum (produk/warna belum jelas), jelaskan SINGKAT dua kain utama B-01 dan C-01 ' +
            '(C-01 lebih tipis dari B-01); kain lain hanya kalau warna yang dibahas memakainya. ' +
            'Kirim foto bahan lewat kirim_wa url (maksimal 2 foto), caption WAJIB menyebut kain yang ada di foto itu ' +
            '(foto Kain C-01 = caption Kain C-01). Kain yang tidak punya baris Foto di atas: jelaskan lewat teks saja, jangan ' +
            'pakai foto kain lain. Jelaskan singkat 2-3 kalimat.',
        };
      }

      case 'detail_produk': {
        if (!ctx.service) return { isError: true, text: 'Database Academy tidak tersedia.' };
        // Ejaan katalog kadang beda (produk "Coffe", warna "Coffee").
        const normName = (value: unknown) =>
          String(value || '')
            .toLowerCase()
            .replace(/\bcoffe\b/g, 'coffee')
            .replace(/\s+/g, ' ')
            .trim();
        const q = normName(args.produk);
        if (!q) return { isError: true, text: 'Nama produk wajib diisi.' };
        const { data, error } = await ctx.service
          .from('content_items')
          .select('data')
          .eq('type', 'product');
        if (error) return { isError: true, text: `Gagal ambil Product Knowledge: ${error.message}` };
        const map = buildAcademyProductMap(data || []);
        // Kunci map = series/nama/kode. Skor per kata supaya kunci series saja
        // ("kandora") tidak menang atas nama lengkap ("kandora coffe brown").
        const normMap = new Map<string, any>();
        for (const [key, value] of map) {
          const name = normName(key);
          if (name && !normMap.has(name)) normMap.set(name, value);
        }
        let found = normMap.get(q);
        if (!found) {
          const words = q.split(/\s+/).filter(Boolean);
          let bestScore = 0;
          let bestName = '';
          let bestValue: any = null;
          for (const [name, value] of normMap) {
            const score = name.split(/\s+/).filter((word) => words.includes(word)).length;
            if (score > bestScore || (score === bestScore && score > 0 && name.length > bestName.length)) {
              bestScore = score;
              bestName = name;
              bestValue = value;
            }
          }
          if (bestValue && bestScore >= Math.min(2, words.length)) found = bestValue;
        }
        if (!found) {
          // Fallback katalog: Product Knowledge belum punya entri warna ini.
          try {
            const json = await opsFetch('/api/ops/products');
            const match = (json?.items || []).find((p: any) => {
              const name = normName(p.name);
              return name.includes(q) || q.includes(name);
            });
            if (match) {
              const colors = (Array.isArray(match.colors)
                ? match.colors
                : String(match.colors || '').split(/[,/]/)
              )
                .map((c: unknown) => String(c || '').trim())
                .filter(Boolean)
                .join(', ');
              return {
                text: [
                  `${match.name} â€” ${match.category || '-'}`,
                  `Kain: ${match.jenis_kain?.name || match.kain || '-'}`,
                  colors ? `Warna: ${colors}` : '',
                  `Harga: ${rupiah(match.price)}`,
                  'Keunggulan/seri belum ada di Product Knowledge â€” sampaikan hanya fakta ini.',
                ].filter(Boolean).join('\n'),
              };
            }
          } catch {
            // katalog opsional; lanjut ke pesan belum ada
          }
          return { text: `Detail produk "${args.produk}" belum ada di Product Knowledge Academy.` };
        }
        return { text: formatAcademyProductDetail(found) };
      }

      case 'cek_resi': {
        const awb = String(args.resi || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{8,30}$/.test(awb)) {
          return { isError: true, text: 'Nomor resi tidak valid. Minta nomor resi J&T yang benar.' };
        }
        const status = await fetchJntStatus(BASE_URL, awb);
        const link = `https://www.samaqu.id/id/cek-resi?awb=${encodeURIComponent(awb)}`;
        if (!status) {
          return { text: `Resi ${awb} belum ditemukan di pelacakan J&T.\nCek SAMAQU: ${link}` };
        }
        return { text: `Resi ${awb}: ${status}\nCek SAMAQU: ${link}` };
      }

      case 'daftar_lead': {
        const qs = new URLSearchParams();
        qs.set('limit', String(Number(args.limit) || 20));
        qs.set('options', '0');
        if (args.mulai) qs.set('start', String(args.mulai));
        if (args.sampai) qs.set('end', String(args.sampai));
        if (args.cari) qs.set('search', String(args.cari));
        const json = await opsFetch(`/api/ops/leads?${qs.toString()}`);
        const items = json?.items || [];
        if (!items.length) return { text: 'Tidak ada lead pada filter itu.' };
        return {
          text: `${items.length} lead (total ${json?.count ?? items.length}):\n` +
            items.map((l: any) =>
              `• ${l.tanggal} ${l.jam || ''} · ${l.kontak} · ${l.sumber || '-'} · ${l.pic || '-'} · ` +
              `${l.status === 'closing' ? 'Closing' : 'Belum Closing'}`
            ).join('\n'),
        };
      }

      case 'opsi_lead': {
        const [leadJson, productJson] = await Promise.all([
          opsFetch('/api/ops/leads?limit=1&options=1'),
          opsFetch('/api/ops/products'),
        ]);
        const pics = leadJson?.options?.pics || [];
        const products = [...new Set((productJson?.items || []).map((p: any) => p.name).filter(Boolean))];
        return {
          text: `Sumber: Website, IG, WA, Meta ads\nPIC: ${pics.length ? pics.join(', ') : '-'}\n` +
            `Produk: ${products.length ? products.join(', ') : '-'}`,
        };
      }

      case 'kirim_wa': {
        const nomor = normPhone(args.nomor);
        let pesan = dropRepeatGreeting(cleanOutgoing(String(args.pesan || '').trim()), ctx.recent?.get(nomor));
        const inboxId = args.inbox_id ? String(args.inbox_id) : '';
        const mediaUrl = String(args.url || '').trim();
        // Kutipan hanya bermakna kalau ada pesan yang dikutip (inbox_id); tanpa itu diabaikan.
        const kutip = args.kutip === true && Boolean(inboxId);
        if (!nomor || !pesan) return { isError: true, text: 'nomor dan pesan wajib diisi.' };
        if (laporanInternal(pesan)) return { isError: true, text: PESAN_LAPORAN_INTERNAL };
        if (berisiInvoice(pesan)) {
          const resmi = ctx.invoiceResmi?.get(nomor);
          ctx.rekapWarned ??= new Set<string>();
          // Ditolak sekali saja; kalau tetap dikirim, minimal formatnya dirapikan supaya customer tidak ditinggal tanpa balasan.
          if (!resmi && !ctx.rekapWarned.has('invoice-tanpa-rekap')) {
            ctx.rekapWarned.add('invoice-tanpa-rekap');
            return { isError: true, text: PESAN_INVOICE_TANPA_REKAP };
          }
          pesan = pasangInvoice(pesan, resmi);
        }
        // Link foto/video di dalam teks = salah pakai alat: customer hanya menerima link, bukan fotonya.
        if (!mediaUrl && LINK_MEDIA_DI_TEKS.test(pesan)) {
          return { isError: true, text: PESAN_LINK_MEDIA_DI_TEKS };
        }
        if (!ctx.proofs?.mediaIds.size && mengakuTerimaBukti(pesan)) return { isError: true, text: PESAN_TANPA_FOTO };
        const kepanjangan = daftarHargaKepanjangan(pesan);
        if (kepanjangan) return { isError: true, text: kepanjangan };
        const hargaSalah = wrongPrice(pesan, ctx.chatLines || [], ctx.priceRows || []);
        if (hargaSalah) return { isError: true, text: hargaSalah };
        // Klaim "masih ada" harus cocok dengan hasil cari_produk giliran ini (produk + series + kain + ukuran).
        const klaimStok = cekKlaimStok(pesan, ctx.stokRows, ctx.pilihan);
        if (!klaimStok.ok) return { isError: true, text: klaimStok.message };
        const klaimPo = cekPreorder(pesan, ctx.stokRows, ctx.pilihan);
        if (!klaimPo.ok) return { isError: true, text: klaimPo.message };
        ctx.rekapWarned ??= new Set<string>();
        const poSalah = ctx.rekapWarned.has('po-ready') ? '' : poPadahalReady(pesan, ctx.stokRows);
        if (poSalah) {
          ctx.rekapWarned.add('po-ready');
          return { isError: true, text: poSalah };
        }
        // Dua kali per run: cukup untuk hitung ulang, tanpa membuat customer ditinggal tanpa balasan.
        const totalSalah = (ctx.totalDitolak || 0) < 2 ? cekTotalPesan(pesan, ctx.ongkirTerakhir) : null;
        if (totalSalah) {
          ctx.totalDitolak = (ctx.totalDitolak || 0) + 1;
          return { isError: true, text: totalSalah };
        }
        if (ctx.pernahBeli && /pembelian pertama/i.test(pesan)) return { isError: true, text: PESAN_PERNAH_BELI };
        // Ditolak sekali saja supaya customer tidak ditinggal tanpa balasan.
        if (ctx.pilihanKabur?.length && !mediaUrl && !ctx.rekapWarned.has('pilihan-kabur') && !sudahMemastikan(pesan, ctx.pilihanKabur)) {
          ctx.rekapWarned.add('pilihan-kabur');
          return { isError: true, text: pesanPilihanKabur(ctx.pilihanKabur) };
        }
        const rawat = cekPerawatan(pesan);
        if (rawat) return { isError: true, text: rawat };
        const seriesFoto = cekSeriesFotoTerakhir(pesan, ctx.fotoTerakhir);
        if (seriesFoto) return { isError: true, text: seriesFoto };
        // Tawaran kain C-01 selalu disertai satu kalimat pendek: lebih tipis dari B-01 (sekali per chat).
        pesan = denganCatatanC01(pesan, [...(ctx.chatLines || []), ...ctx.outbox.map((o: any) => String(o.pesan || ''))], Boolean(mediaUrl));
        // Pesan yang menyuruh transfer/menyebut total tidak boleh keluar kalau rekap terakhir tidak memuat barang yang diminta.
        if (pesanMenyuruhBayar(pesan)) {
          const diminta = permintaanTerakhir(ctx.chatLines || []);
          const rekapTeks = rekapTerakhirDiChat(ctx.chatLines || []);
          ctx.rekapWarned ??= new Set<string>();
          const kunci = diminta ? `bayar|${labelPermintaan(diminta)}` : '';
          if (diminta && rekapTeks && !rekapMemuatTeks(diminta, rekapTeks) && !ctx.rekapWarned.has(kunci)) {
            ctx.rekapWarned.add(kunci);
            return { isError: true, text: pesanRekapKurang(diminta) };
          }
        }

        // Pengaman: foto katalog harus berpasangan dengan keterangan produk yang sama. Hanya menolak kalau jelas
        // salah (mis. foto Kandora Navy dengan keterangan "Kandora Broken White"); selebihnya lolos. Lihat media-pairing.ts.
        if (mediaUrl && ctx.fotoKain?.has(mediaUrl) && !kainDariTeks(pesan).includes(ctx.fotoKain.get(mediaUrl) as string)) {
          const kain = ctx.fotoKain.get(mediaUrl);
          return {
            isError: true,
            text:
              `Foto ini adalah foto Kain ${kain}, tapi keterangannya tidak menyebut Kain ${kain}${kainDariTeks(pesan).length ? ` (menyebut ${kainDariTeks(pesan).join(', ')})` : ''}. ` +
              'Keterangan foto kain WAJIB menyebut kain yang ada di foto. Kain yang tidak punya foto: kirim teks saja, jangan pakai foto kain lain.',
          };
        }
        if (mediaUrl) {
          const pairing = checkPhotoPairing(mediaUrl, pesan);
          if (!pairing.ok) return { isError: true, text: pairing.message };
          const contoh = fotoContohBerwarna(mediaUrl, pesan, (ctx.priceRows || []).map((r) => r.color));
          if (contoh) return { isError: true, text: contoh };
          const justSent = ctx.outbox.filter((m: any) => normPhone(m.nomor) === nomor).map((m: any) => String(m.url || ''));
          if (isRepeatPhoto(mediaUrl, ctx.recent?.get(nomor), justSent)) {
            return { isError: true, text: 'Foto ini sudah pernah dikirim ke customer ini. Pilih foto model/warna LAIN, atau balas tanpa foto. Jangan menyebut "beberapa model" kalau tidak mengirimnya.' };
          }
        }

        // Trace: id pesan asal tetap dipakai saat kirim (retry memakai id yang sama).
        console.log(
          `[WA-TRACE] server-send inbox=${inboxId || '-'} target=${nomor} media=${mediaUrl ? 'yes' : 'no'}`,
        );

        // Kunci kode: hanya boleh membalas pengirim pesan pada inbox_id itu.
        if (inboxId) {
          const sender = ctx.senders.get(inboxId);
          if (!sender) return { isError: true, text: `inbox_id ${inboxId} bukan bagian run ini.` };
          if (normPhone(sender) !== nomor) {
            return { isError: true, text: 'Nomor tujuan beda dengan pengirim pesan. Ditolak.' };
          }
          // Dulu dibalas teks biasa berawalan "DRY:" (bukan error), sehingga model tidak sadar foto/teks penutup berikutnya
          // tidak terkirim lalu mengaku sudah mengirimnya (kasus Kandora vs Thobe, run 33185). Sekarang error yang jelas.
          if (ctx.handled.has(inboxId)) return { isError: true, text: PESAN_INBOX_SUDAH_DIBALAS };
        }

        // Bubble tambahan (foto, teks penutup) per percakapan dibatasi dan tidak boleh sama persis, supaya tidak berulang.
        const terkirim = ctx.outbox.filter((m: any) => normPhone(m.nomor) === nomor);
        if (terkirim.length >= MAKS_PESAN_PER_RUN) return { isError: true, text: PESAN_BATAS_PER_RUN };
        if (!mediaUrl && terkirim.some((m: any) => squashText(m.pesan) === squashText(pesan))) {
          return { isError: true, text: PESAN_SUDAH_SAMA };
        }

        if (ctx.dry) {
          if (inboxId) ctx.handled.add(inboxId);
          ctx.outbox.push({
            nomor,
            pesan,
            ...(inboxId ? { inbox_id: inboxId } : {}),
            ...(mediaUrl ? { url: mediaUrl } : {}),
            ...(kutip ? { kutip: true } : {}),
          });
          await simpanCatatan(ctx, nomor, args.pesanan_customer);
          return { text: `DRY: balasan untuk ${nomor} tidak dikirim (${pesan.length} karakter).` };
        }

        // Pengaman kill switch: cek mode tepat sebelum kirim. Run yang sudah
        // berjalan saat mode diubah ke "off" tidak boleh tetap mengirim balasan.
        try {
          const { data: control } = await ctx.service
            .from('wa_bot_control')
            .select('mode')
            .eq('id', 1)
            .maybeSingle();
          if (String(control?.mode || 'auto') === 'off') {
            return { isError: true, text: 'Bot dimatikan (mode off). Pesan tidak dikirim.' };
          }
        } catch {
          // cek mode gagal: lanjutkan seperti biasa
        }

        const json = await opsFetch('/api/ops/wa-inbox', {
          method: 'POST',
          body: JSON.stringify({
            target: nomor,
            message: pesan,
            inbox_id: inboxId || undefined,
            // Bubble tambahan tetap tercatat di riwayat pesan customer yang sedang dibalas.
            ...(inboxId ? {} : { bubble_of: [...ctx.senders].reverse().find(([, s]) => normPhone(s) === nomor)?.[0] }),
            ...(mediaUrl ? { url: mediaUrl } : {}),
            ...(kutip ? { quote: true } : {}),
          }),
        });
        if (inboxId) ctx.handled.add(inboxId);
        ctx.outbox.push({
          nomor: json?.target || nomor,
          pesan,
          ...(inboxId ? { inbox_id: inboxId } : {}),
          ...(mediaUrl ? { url: mediaUrl } : {}),
        });
        await simpanCatatan(ctx, nomor, args.pesanan_customer);
        return { text: `Terkirim ke ${json?.target || nomor}.` };
      }

      case 'lewati_wa': {
        const inboxId = String(args.inbox_id || '');
        if (!inboxId) return { isError: true, text: 'inbox_id wajib.' };
        if (ctx.dry) {
          ctx.handled.add(inboxId);
          return { text: `DRY: inbox ${inboxId} ditandai dilewati (${args.alasan || '-'}).` };
        }
        await opsFetch('/api/ops/wa-inbox', {
          method: 'PATCH',
          body: JSON.stringify({ id: inboxId, action: 'skip', note: args.alasan || '' }),
        });
        ctx.handled.add(inboxId);
        return { text: 'Pesan ditandai dilewati.' };
      }

      case 'daftar_tunggu': {
        const sender = ctx.senders.get(String(args.inbox_id || '')) || [...ctx.senders.values()][0] || '';
        const entry = buildWaitlistEntry(args, sender);
        if (typeof entry === 'string') return { isError: true, text: entry };
        const katalog = await cekKatalog(entry, () => opsFetch('/api/ops/product-variants?for=sale'));
        if ('tolak' in katalog) return { isError: true, text: katalog.tolak };
        if (katalog.produk) entry.produk = katalog.produk;
        if (ctx.dry) return { text: `DRY: daftar tunggu ${entry.nomor} · ${entry.produk} ${entry.warna || ''} ${entry.size} tidak disimpan.` };
        if (!ctx.service) return { isError: true, text: 'Database Academy tidak tersedia.' };
        return await saveWaitlist(ctx.service, entry);
      }

      case 'teruskan_admin': {
        const pesan = String(args.pesan || '').trim();
        if (!pesan) return { isError: true, text: 'pesan wajib diisi.' };
        const nama = String(args.nama_customer || '').trim();
        const nomorRaw = String(args.nomor_customer || '').replace(/\D/g, '');
        const nomor = nomorRaw.startsWith('62') ? `0${nomorRaw.slice(2)}` : nomorRaw;
        const head = ['*CS WA — perlu admin*', `Nama: ${nama || '-'}`, nomor ? `No: ${nomor}` : '']
          .filter(Boolean)
          .join('\n');
        // Dirapikan jadi bagian bertajuk + butir (bot sering menulis satu paragraf panjang); teks asli tetap
        // dikirim ke Perlu Review (`summary` di bawah) dan jadi cadangan kalau perapi tidak menghasilkan isi.
        // Pre-Order: invoice yang sudah dikirim ke customer ikut ke admin (isinya produk, alamat, total, DP), supaya admin
        // yang menginput PO tidak perlu bertanya ulang.
        const invoiceTerakhir = rekapTerakhirDiChat(ctx.chatLines || []);
        const invoicePO = /pre-?order/i.test(`${args.alasan || ''} ${pesan}`) && /INVOICE PESANAN PRE-ORDER/.test(invoiceTerakhir) ? invoiceTerakhir : '';
        const isi = `${head}\n\n${formatAdminHandoff(pesan) || pesan}${invoicePO ? `\n\n*Invoice Pre-Order yang dikirim ke customer*\n${invoicePO}` : ''}`;
        if (ctx.dry) {
          ctx.outbox.push({ nomor: ADMIN_WA, pesan: isi });
          return { text: `DRY: diteruskan ke admin ${ADMIN_WA} (tidak dikirim).` };
        }
        // Model kadang lupa mengirim inbox_id. Cari pesan run ini dari nomor yang sama
        // supaya kasus tetap masuk antrean "Pertanyaan AI" di Perlu Review.
        let inboxId = String(args.inbox_id || '').trim();
        if (!inboxId) {
          for (const [id, nomorInbox] of ctx.senders.entries()) {
            if (String(nomorInbox).replace(/\D/g, '') === nomorRaw) {
              inboxId = id;
              break;
            }
          }
        }
        const sender = ctx.senders.get(inboxId) || nomorRaw;
        if (sender) {
          try {
            await opsFetch('/api/ops/perlu-review', {
              method: 'POST',
              body: JSON.stringify({
                action: 'escalation_create',
                inbox_id: inboxId || null,
                sender,
                sender_name: nama || null,
                summary: pesan,
                reason: String(args.alasan || '').trim() || null,
                customer_message: invoicePO ? `${pesan}\n\n${invoicePO}` : pesan,
              }),
            });
          } catch (escalationError) {
            // Jangan gagalkan kirim admin, tapi jangan ditelan diam-diam.
            console.error('[WA-AGENT] escalation_create gagal:', escalationError);
          }
        }
        const json = await opsFetch('/api/ops/wa-inbox', {
          method: 'POST',
          body: JSON.stringify({ target: ADMIN_WA, message: isi }),
        });
        // Pre-Order yang pembayarannya dioper ke admin (mis. kurang bayar) diinput admin, jadi catatannya ditutup di sini.
        if (invoicePO && ctx.proofs?.mediaIds.size) await tutupCatatan(ctx, normPhone(sender));
        return { text: `Diteruskan ke admin ${json?.target || ADMIN_WA}.` };
      }

      default:
        return { isError: true, text: `Tool tidak dikenal: ${name}` };
    }
  } catch (error) {
    return { isError: true, text: error instanceof Error ? error.message : String(error) };
  }
}
