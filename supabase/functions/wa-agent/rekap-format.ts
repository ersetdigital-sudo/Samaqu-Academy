/**
 * Susun teks rekap pesanan untuk customer WhatsApp.
 *
 * Fungsi murni (tanpa fetch) supaya bisa diuji terpisah. Semua angka datang dari
 * `rekap_pesanan` (database), jadi model cukup menyalin hasilnya — tidak menghitung,
 * tidak memutuskan bonus sendiri.
 *
 * Format final (12 Des 2026) = invoice yang sama dengan skill "Sales Berpengalaman":
 * "Ini rinciannya ya Ka:" + INVOICE PESANAN SAMAQU + rekening + permintaan bukti transfer.
 * Kalimat pembukanya dibaca pengaman (`rekapTerakhirDiChat`), jangan diubah tanpa mengubah pengaman itu.
 */

export interface RekapLine {
  label: string; // mis. "Thobe Broken White Nahawand (kain B-01) M"
  quantity: number;
  amount: number; // harga x jumlah
  /** Nama untuk invoice, mis. "Thobe Broken White Nahawand (kain B-01)" (tanpa size). Kosong = pakai `label`. */
  produk?: string;
  /** Size untuk invoice; kosong untuk barang tanpa size (cover, kabak). */
  size?: string;
  /** Harga satuan; ditulis "@Rp..." kalau jumlah lebih dari 1. */
  unit?: number;
  /** Barang Pre-Order (stok kosong, warna yang boleh PO). Satu saja membuat seluruh invoice jadi invoice Pre-Order. */
  preorder?: boolean;
}

export interface RekapService {
  name: string; // mis. "EZ"
  /** Tarif J&T asli. */
  cost: number;
  etd?: string;
  /** Promo ongkir (hanya ada kalau sedang berlaku): ongkir yang dibayar customer, potongan, dan label. */
  payCost?: number;
  discount?: number;
  promoLabel?: string;
}

export interface RekapInput {
  lines: RekapLine[];
  services: RekapService[];
  /** Layanan yang sudah dipilih customer (dicocokkan ke `services`). Kosong = belum. */
  chosenService?: string;
  /** Nama cover kalau customer berhak bonus (sudah dicek stok + customer baru). */
  bonus?: string | null;
  potongPanjang?: { label: string; amount: number } | null;
  /** Diskon partai (20-99 pcs 15%, 100+ 25%); dihitung `partai.ts`. Kosong/0 = tidak ada. */
  diskonPartai?: { pcs: number; persen: number; diskon: number } | null;
  /** Data pemesan untuk invoice; baris yang kosong tidak ditulis. */
  nama?: string;
  /** Nomor WA customer (62.../08...); ditulis dengan awalan 08. */
  nomor?: string;
  alamat?: string;
  /** Baris rekening, mis. ["Bank BSI 7153280058", "a.n. Ardo Babus Abdullah"]. Kosong = blok pembayaran tidak ditulis. */
  rekening?: string[];
}

export interface RekapOutput {
  /** Teks siap kirim ke customer. */
  customerText: string;
  /** Status untuk model, bukan untuk customer. */
  final: boolean;
}

/** Dibaca juga oleh closing.ts dari invoice terakhir di chat. */
export const ESTIMASI_PO_POTONG = 'sekitar 28 hari (pre-order 21 hari + potong panjang 7 hari)';

export const rupiah = (value: unknown) => 'Rp' + Number(value || 0).toLocaleString('id-ID');

/** Ongkir yang ditagih untuk satu layanan: setelah promo kalau ada, kalau tarif J&T. */
export const ongkirBayar = (service: RekapService) => (service.promoLabel && typeof service.payCost === 'number' ? service.payCost : service.cost);

/** Cocokkan pilihan customer ("ez", "J&T EZ", "reguler") ke salah satu layanan. */
export function pickService(services: RekapService[], chosen?: string): RekapService | null {
  if (services.length === 1) return services[0];
  const wanted = String(chosen || '').trim().toLowerCase().replace(/j&t|jnt/g, '').trim();
  if (!wanted) return null;
  return (
    services.find((s) => s.name.toLowerCase() === wanted) ||
    services.find((s) => s.name.toLowerCase().includes(wanted) || wanted.includes(s.name.toLowerCase())) ||
    null
  );
}

/** "628123..." / "8123..." -> "08123..."; kosong kalau tidak ada angka. */
export function nomorTampil(nomor?: string): string {
  const digits = String(nomor || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('62')) return `0${digits.slice(2)}`;
  return digits.startsWith('0') ? digits : `0${digits}`;
}

const rapi = (text?: string) => String(text || '').replace(/\s+/g, ' ').trim();
/** "2-4" -> "2-4 hari"; teks yang sudah memuat huruf dibiarkan. */
const etdTeks = (etd?: string) => {
  const value = rapi(etd);
  return value && /^[\d\s\-–]+$/.test(value) ? `${value} hari` : value;
};

/** Satu barang di invoice: "N x produk, size S" lalu harganya di baris sendiri. */
function blokBarang(line: RekapLine): string {
  const po = line.preorder ? ' (Pre-Order)' : '';
  if (!line.produk) return `${line.label} x${line.quantity}${po} - ${rupiah(line.amount)}`;
  const satuan = line.quantity > 1 && line.unit ? ` @${rupiah(line.unit)}` : '';
  return `${line.quantity} x ${line.produk}${line.size ? `, size ${line.size}` : ''}${po}${satuan}\n${rupiah(line.amount)}`;
}

export function buildRekap(input: RekapInput): RekapOutput {
  const subtotal =
    input.lines.reduce((sum, line) => sum + line.amount, 0) + (input.potongPanjang?.amount || 0);
  const partai = input.diskonPartai && input.diskonPartai.diskon > 0 ? input.diskonPartai : null;
  const potongan = partai?.diskon || 0;
  const barisPartai = partai ? `Diskon partai ${partai.persen}% (${partai.pcs} pcs): -${rupiah(partai.diskon)}` : '';
  const service = pickService(input.services, input.chosenService);

  // Belum ada layanan yang jelas: tampilkan pilihan + total masing-masing, tanya pilih.
  if (!service) {
    const items = input.lines.map((line) => `${line.label} x${line.quantity}${line.preorder ? ' (Pre-Order)' : ''} - ${rupiah(line.amount)}`);
    if (input.potongPanjang) items.push(`Potong panjang ${input.potongPanjang.label} - ${rupiah(input.potongPanjang.amount)}`);
    if (input.bonus) items.push(`Bonus ${input.bonus} (gratis)`);
    if (barisPartai) items.push(barisPartai);
    const options = input.services.map((s) => {
      const bayar = ongkirBayar(s);
      const coret = s.promoLabel ? `~${rupiah(s.cost)}~ ` : '';
      const etd = etdTeks(s.etd);
      return `J&T ${s.name} ${coret}${rupiah(bayar)}${etd ? ` (${etd})` : ''}, total ${rupiah(subtotal - potongan + bayar)}`;
    });
    return {
      final: false,
      customerText: [items.join('\n'), `Untuk alamat itu ada ${options.length} pilihan:\n${options.join('\n')}`, 'Pilih yang mana Ka?'].join('\n\n'),
    };
  }

  const bayar = ongkirBayar(service);
  const etd = etdTeks(service.etd);
  const ongkir = `Ongkir J&T ${service.name}${etd ? ` (estimasi ${etd})` : ''}: ${
    service.promoLabel ? `~${rupiah(service.cost)}~ ${bayar <= 0 ? 'Gratis' : rupiah(bayar)}` : rupiah(service.cost)
  }`;

  const identitas = [
    rapi(input.nama) ? `Nama: ${rapi(input.nama)}` : '',
    nomorTampil(input.nomor) ? `No. WA: ${nomorTampil(input.nomor)}` : '',
    rapi(input.alamat) ? `Alamat: ${rapi(input.alamat).replace(/\.$/, '')}` : '',
  ].filter(Boolean);

  const pesanan = input.lines.map(blokBarang);
  if (input.potongPanjang) pesanan.push(`Potong panjang ${input.potongPanjang.label}\n${rupiah(input.potongPanjang.amount)}`);
  if (input.bonus) pesanan.push(`Bonus ${input.bonus} (gratis)`);

  const adaPO = input.lines.some((line) => line.preorder);
  const total = subtotal - potongan + bayar;
  const blocks = ['Ini rinciannya ya Ka:', adaPO ? 'INVOICE PESANAN PRE-ORDER SAMAQU' : 'INVOICE PESANAN SAMAQU'];
  if (identitas.length) blocks.push(identitas.join('\n'));
  blocks.push(`Pesanan:\n${pesanan.join('\n\n')}`);
  if (barisPartai) blocks.push(barisPartai);
  blocks.push(ongkir);
  blocks.push(`Total: ${rupiah(total)}`);
  if (adaPO) {
    // Potong panjang 7 hari di luar proses Pre-Order 21 hari (keputusan Surya 29 Des 2026).
    const potong = input.potongPanjang || input.lines.some((line) => /potong panjang/i.test(line.produk || line.label));
    // Invoice Pre-Order: estimasi 21 hari, lunas di awal (tanpa DP, keputusan Surya 28 Des 2026), tidak bisa dibatalkan.
    blocks.push(`Estimasi proses: ${potong ? ESTIMASI_PO_POTONG : '21 hari'}, dihitung dari pembayaran masuk sampai barang dikirim.`);
    blocks.push(
      [
        'Pembayaran lunas di awal via transfer:',
        ...(input.rekening || []),
      ].join('\n'),
    );
    blocks.push('Pesanan pre-order tidak bisa dibatalkan ya Ka.');
  } else if (input.rekening?.length) {
    blocks.push(['Pembayaran via transfer:', ...input.rekening].join('\n'));
  }
  blocks.push('Kalau sudah transfer, kirim bukti transfernya di sini ya.');
  return { final: true, customerText: blocks.join('\n\n') };
}
