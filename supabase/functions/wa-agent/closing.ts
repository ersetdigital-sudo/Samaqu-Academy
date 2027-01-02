import { findStockShortages, stockShortageText } from './stock-guard.ts';
import {
  buildClosingAddress,
  buildClosingAdminMessage,
  missingClosingFields,
  normalizePhone,
  POTONG_PANJANG_LABEL,
} from '../_shared/wa/closing-core.mjs';
import { COVER_KOKO, COVER_THOBE, coverForCategory } from './cover-stock.ts';
import { catatanDobel, dobelReplyHint, findRecentSameOrder, findUngroundedClosingData, lengkapiKodePos, perluTanyaKelurahan, ungroundedMessage } from './closing-guard.ts';
import { catatanLebihBayar, cekNominalBayar, totalRekapTerakhir } from './nominal-guard.ts';
import { rekapTerakhirDiChat } from './rekap-lengkap.ts';
import { ESTIMASI_PO_POTONG } from './rekap-format.ts';
import { isPreorderEligible } from '../_shared/wa/tools-core.mjs';
import { barisPartaiDariItems, catatanPartai, hitungDiskonPartai, type DiskonPartai } from './partai.ts';

/**
 * Satu langkah closing: catat closing → simpan draft Perlu Review → kabari admin.
 *
 * Dulu dua tool (`catat_closing` lalu `buat_draft_transaksi`). Admin dikabari "tolong
 * diinput" SEBELUM draft ada, dan kadang model lupa membuat draft — admin tidak tahu
 * harus input manual atau approve, dan pesanan bisa dobel. Sekarang pesan admin dikirim
 * SETELAH hasil draft diketahui, jadi isinya selalu sesuai kenyataan.
 */

export interface ClosingDeps {
  opsFetch: (pathname: string, init?: RequestInit) => Promise<any>;
  adminWa: string;
  decideBonus: (covers: Set<string>, nomor: string) => Promise<{ cover: string | null; reason: string }>;
  rupiah: (value: unknown) => string;
}

export interface ClosingContext {
  dry: boolean;
  service?: any;
  /** Teks yang ditulis customer (batch + riwayat). Kosong/tidak ada = pagar kode pos/nama dilewati (fail-open). */
  customerText?: string;
  /** Semua pesan bergambar yang dikenal run ini; selain bukti transfer = kemungkinan screenshot alamat. */
  proofs?: { mediaIds: Set<string> };
  /** Isi chat (lama -> baru); dipakai membaca total rekap untuk pagar nominal. Kosong = pagar nominal dilewati (fail-open). */
  chatLines?: string[];
  /** Diinput admin lewat Asisten panel: rekap WA ke admin dilewati (ia sudah tahu), kecuali draft gagal dibuat. */
  dariAdmin?: boolean;
}

/** Pesanan PO belum bisa disiapkan/dikirim, jadi konfirmasi pembayarannya beda dari pesanan ready. */
const balasanPreorder = (potong: boolean) =>
  ' Ini PRE-ORDER: balas customer PERSIS "Alhamdulillah, pembayarannya sudah masuk Ka. Makasih ya sudah belanja di SAMAQU.\n\n' +
  `Pre-ordernya langsung saya proses, estimasinya ${potong ? 'sekitar 28 hari sudah termasuk potong panjang' : '21 hari'}. ` +
  'Nanti saya kabari di sini kalau sudah dikirim." Jangan panggil teruskan_admin lagi.';

type DraftResult = 'saved' | 'duplicate' | 'failed';

export function draftItems(items: any[]) {
  return items.map((item: any) => ({
    product_id: String(item?.product_id || '').trim(),
    product_name: String(item?.product_name || '').trim() || undefined,
    color: String(item?.color || 'default'),
    size: String(item?.size || '').toUpperCase().replace(/^2XL$/, 'XXL'),
    quantity: Math.max(1, Number(item?.quantity) || 1),
    ...(Number(item?.price) > 0 ? { price: Number(item.price) } : {}),
    // Cover + Hanger yang dikirim bot = DIBELI customer (tawaran berbayar). Bonus gratis selalu ditambah server, bukan bot.
    // Tanda ini mencegah draft memberi diskon promo gratis cover pada baris yang customer bayar.
    ...(String(item?.product_id || '').trim() === 'cover-hanger' ? { cover_berbayar: true } : {}),
    ...(item?.preorder === true ? { is_preorder_item: true } : {}),
  }));
}

/** Deadline produksi bawaan PO: 14 hari dari hari ini (WIB), sama dengan form Pre-Order di panel. */
const deadlinePreorder = () => new Date(Date.now() + (7 * 3600 + 14 * 86400) * 1000).toISOString().slice(0, 10);

/**
 * Pisahkan barang yang stoknya kurang: Pre-Order sah (produknya boleh PO DAN ditandai model atau invoice terakhirnya
 * invoice Pre-Order) atau benar-benar kurang. Tanda `preorder` pada barang yang stoknya ada dibuang (= barang ready).
 */
export function pisahPreorder(items: any[], variants: any[], products: any[], invoicePO: boolean) {
  const byId = new Map<string, any>((products || []).map((p: any) => [String(p.id), p]));
  const kurang: ReturnType<typeof findStockShortages> = [];
  const hasil = items.map((item) => {
    const { preorder, ...ready } = item;
    const s = findStockShortages([ready], variants);
    if (!s.length) return ready;
    if ((preorder === true || invoicePO) && isPreorderEligible(byId.get(String(item?.product_id || '').trim()))) return { ...ready, preorder: true };
    kurang.push(...s);
    return ready;
  });
  // Baris ready yang sama ditulis dua kali tetap dijumlah, seperti sebelum ada Pre-Order.
  return { items: hasil, kurang: kurang.length ? kurang : findStockShortages(hasil.filter((i) => !i.preorder), variants) };
}

/**
 * Model kadang mengisi warna cover dengan nama produknya ("Cover & Hanger"), yang ditolak draft (14 Des 2026).
 * Warna di luar dua pilihan asli dibetulkan mengikuti pakaian di pesanan: hanya Koko = cover Koko, selain itu Thobe.
 */
export function betulkanWarnaCover(items: any[]) {
  const id = (item: any) => String(item?.product_id || '').trim();
  const pakaian = items.filter((item) => id(item) !== 'cover-hanger');
  const warna = pakaian.length && pakaian.every((item) => id(item).startsWith('koko')) ? COVER_KOKO : COVER_THOBE;
  return items.map((item) =>
    id(item) === 'cover-hanger' && ![COVER_THOBE, COVER_KOKO].includes(String(item?.color || ''))
      ? { ...item, color: warna }
      : item,
  );
}

/** Id yang tidak ada di katalog. Alias "kabak-NN" dipetakan server website, jadi dianggap valid. */
export function findUnknownProductIds(items: any[], known: Set<string>): string[] {
  const ids = items.map((item: any) => String(item?.product_id || '').trim()).filter(Boolean);
  return [...new Set(ids)].filter((id) => !known.has(id) && !/^kabak[-_ ]?\d{1,2}$/i.test(id));
}

async function unknownProductIds(items: any[], deps: ClosingDeps): Promise<string[]> {
  try {
    const products = await deps.opsFetch('/api/ops/products');
    const known = new Set<string>((products?.items || []).map((p: any) => String(p.id)));
    return known.size ? findUnknownProductIds(items, known) : [];
  } catch {
    return [];
  }
}

/** Simpan draft transaksi di Perlu Review. Tidak membuat order, tidak memotong stok. (export: diuji di scripts/test-partai.mts) */
export async function saveDraft(
  args: Record<string, any>,
  nomor: string,
  proofUrl: string | null,
  deps: ClosingDeps,
): Promise<{ result: DraftResult; bonus: boolean; error?: string }> {
  const items = Array.isArray(args.items) ? args.items : [];
  let bonus = false;
  try {
    // Bonus diputuskan server (stok cover + customer baru), sama seperti rekap_pesanan.
    const products = await deps.opsFetch('/api/ops/products');
    const byId = new Map<string, any>((products?.items || []).map((p: any) => [String(p.id), p]));
    const covers = new Set<string>();
    for (const item of items) {
      const cover = coverForCategory(byId.get(String(item?.product_id || ''))?.category);
      if (cover) covers.add(cover);
    }
    bonus = Boolean((await deps.decideBonus(covers, nomor)).cover);
  } catch {
    bonus = false; // ragu = tanpa bonus
  }

  // Diskon partai (20-99 pcs 15%, 100+ 25%) dari harga katalog, sama dengan yang tampil di rekap. Server mengabaikan
  // `price` dari bot tapi MENGHORMATI `discount`; jadi tanpa ini draft partai tercatat tanpa diskon. Gagal baca = tanpa
  // diskon + catatan untuk admin (draft tetap lewat Perlu Review).
  let partai: DiskonPartai = { pcs: 0, persen: 0, diskon: 0 };
  let partaiTakTerbaca = false;
  try {
    const [products, variants] = await Promise.all([
      deps.opsFetch('/api/ops/products'),
      deps.opsFetch('/api/ops/product-variants'),
    ]);
    partai = hitungDiskonPartai(
      barisPartaiDariItems(
        items,
        new Map<string, any>((products?.items || []).map((p: any) => [String(p.id), p])),
        new Map<string, any>((variants?.items || []).map((v: any) => [String(v.product_id), v])),
      ),
    );
  } catch {
    partaiTakTerbaca = true;
  }
  // Pesanan kena diskon partai TIDAK dapat free cover + hanger (acc Surya 12 Des 2026).
  const bonusAkhir = bonus && partai.diskon === 0;

  const potong = String(args.potong_panjang || '').trim();
  const payload = {
    free_cover_hanger: bonusAkhir,
    customer_name: String(args.nama || '').trim(),
    customer_whatsapp: nomor,
    source: 'whatsapp',
    created_at: new Date().toISOString(),
    shipping_cost: Math.max(0, Number(args.ongkir) || 0),
    // Promo ongkir: tarif J&T asli (server website menghitung ulang promonya di draft_create). Tanpa promo, field tidak ikut.
    ...(Number(args.ongkir_asli) > Math.max(0, Number(args.ongkir) || 0)
      ? { shipping_cost_original: Math.round(Number(args.ongkir_asli)) }
      : {}),
    shipping_method: String(args.kurir || '').trim(),
    // `diskon` hanya dari kartu Asisten yang disetujui admin (mis. invoice "Free" cover); lihat runClosing.
    discount: Math.max(partai.diskon, Math.round(Number(args.diskon) || 0)),
    payment_status: 'paid',
    notes: [
      String(args.catatan_dobel || '').trim(),
      String(args.catatan_lebih_bayar || '').trim(),
      String(args.catatan_kodepos || '').trim(),
      catatanPartai(partai),
      partaiTakTerbaca ? 'Diskon partai tidak terbaca otomatis: cek jumlah pcs (20+ = 15%, 100+ = 25%) sebelum menyetujui' : '',
      potong ? `${POTONG_PANJANG_LABEL}: ${potong}` : '',
      bonusAkhir ? 'Bonus Free Cover Hanger (pembelian pertama) - harga normal, diskon Rp35.000 diisi admin' : '',
    ].filter(Boolean).join(' - '),
    potong_panjang: potong,
    shipping: {
      address: String(args.alamat || '').trim(),
      province: String(args.provinsi || '').trim(),
      city: String(args.kota || '').trim(),
      kecamatan: String(args.kecamatan || '').trim(),
      postal_code: String(args.kode_pos || '').trim(),
    },
    items: draftItems(items),
    // Pre-Order: website menentukan ulang baris PO dari stok; nominal = tagihan yang sudah lunas.
    ...(items.some((item: any) => item?.preorder === true)
      ? { is_preorder: true, preorder_deadline: deadlinePreorder(), preorder_nominal: Math.round(Number(args.nominal) || 0) }
      : {}),
  };
  try {
    const saved = await deps.opsFetch('/api/ops/perlu-review', {
      method: 'POST',
      body: JSON.stringify({
        action: 'draft_create',
        source_inbox_id: String(args.inbox_id || '').trim() || null,
        payload,
        proof_url: proofUrl,
        ai_note: args.catatan_dobel ? `Draft dari chat WA - ${String(args.catatan_dobel).trim()}` : 'Draft dari chat WA',
      }),
    });
    return { result: saved?.duplicate ? 'duplicate' : 'saved', bonus: bonusAkhir };
  } catch (error: any) {
    return { result: 'failed', bonus: bonusAkhir, error: String(error?.message || error) };
  }
}

/** Kirim rekap ke admin; bukti transfer sebagai lampiran foto (fallback: link di teks). */
async function notifyAdmin(
  args: Record<string, any>,
  nomor: string,
  nominal: number,
  proofUrl: string | null,
  draft: DraftResult,
  deps: ClosingDeps,
): Promise<void> {
  const base = { ...args, nomor, nominal, draft: draft === 'failed' ? 'failed' : 'saved' };
  const attachment = proofUrl ? { url: proofUrl, filename: `bukti-transfer-${nomor}.jpg` } : {};
  try {
    await deps.opsFetch('/api/ops/wa-inbox', {
      method: 'POST',
      body: JSON.stringify({ target: deps.adminWa, message: buildClosingAdminMessage(base), ...attachment }),
    });
  } catch (error) {
    // Endpoint lama belum menerima URL R2 private -> kirim versi teks + link.
    if (!proofUrl) throw error;
    await deps.opsFetch('/api/ops/wa-inbox', {
      method: 'POST',
      body: JSON.stringify({
        target: deps.adminWa,
        message: buildClosingAdminMessage({ ...base, proof_url: proofUrl }),
      }),
    });
  }
}

export async function runClosing(
  args: Record<string, any>,
  ctx: ClosingContext,
  deps: ClosingDeps,
): Promise<{ text: string; isError?: boolean }> {
  const { rupiah } = deps;
  if (ctx.dry) {
    return { text: `DRY: closing ${args.nomor} · ${rupiah(args.nominal)} tidak disimpan/dikirim.` };
  }
  const missing = missingClosingFields(args);
  const items = betulkanWarnaCover(Array.isArray(args.items) ? args.items : []);
  args = { ...args, items };
  if (!items.length) missing.push('items (product_id dari cari_produk)');
  if (missing.length) {
    return {
      isError: true,
      text: `Data closing belum lengkap: ${missing.join(', ')}. Tanya customer dulu, jangan kirim rekap admin.`,
    };
  }
  const missingId = items.find((item: any) => !String(item?.product_id || '').trim());
  if (missingId) {
    return {
      isError: true,
      text: `product_id kosong untuk "${missingId?.product_name || missingId?.size || 'item'}". Ambil id produk dari hasil cari_produk (bagian "id:..."), jangan dikarang.`,
    };
  }
  // product_id karangan model membuat draft GAGAL setelah closing terlanjur tercatat (28 & 30 Nov 2026).
  // Cek ke katalog SEBELUM menulis apa pun; model disuruh cari id yang benar lalu ulang. Gagal ambil katalog = lewati (fail-open).
  const unknownIds = await unknownProductIds(items, deps);
  if (unknownIds.length) {
    return {
      isError: true,
      text: `product_id tidak ada di katalog: ${unknownIds.join(', ')}. Closing BELUM dicatat. Panggil cari_produk, ambil id persis dari hasilnya (bagian "id:..."), lalu panggil catat_closing lagi.`,
    };
  }
  // Stok dicek ulang di kode sebelum closing dicatat. Gagal ambil data stok = lewati (fail-open).
  try {
    const variantsJson = await deps.opsFetch('/api/ops/product-variants');
    const variants = variantsJson?.items || [];
    // Katalog gagal dibaca = tidak ada yang dianggap boleh PO, jadi stok kurang tetap ditolak.
    const products = findStockShortages(items, variants).length ? (await deps.opsFetch('/api/ops/products').catch(() => null))?.items || [] : [];
    const invoicePO = /INVOICE PESANAN PRE-ORDER/i.test(rekapTerakhirDiChat(ctx.chatLines || []));
    const { items: ditandai, kurang: shortages } = pisahPreorder(items, variants, products, invoicePO);
    args = { ...args, items: ditandai, preorder: ditandai.some((item: any) => item.preorder === true) };
    if (shortages.length) return { isError: true, text: stockShortageText(shortages, { sudahTransfer: true }) };
  } catch {
    // data stok tidak terbaca: jangan menghalangi closing
  }
  // Kode pos dan nama harus tulisan customer, bukan tebakan model (lihat closing-guard.ts).
  // Screenshot alamat (gambar selain bukti) tidak terbaca sebagai teks: kalau ada, nama/kode pos dari gambar itu lolos (1 Des 2026).
  const adaGambarLain = [...(ctx.proofs?.mediaIds || [])].some((id) => id !== String(args.inbox_id || '').trim());
  let teksCustomer = ctx.customerText || '';
  const dicari = await lengkapiKodePos(args, teksCustomer, adaGambarLain, async (city, district, village) =>
    (await deps.opsFetch(`/api/ops/wilayah?${new URLSearchParams({ city, district, village })}`))?.postal_codes, (ctx.chatLines || []).join('\n'));
  if (dicari?.perluKonfirmasi) {
    return {
      isError: true,
      text:
        `Kode pos belum ada di tulisan customer, tapi hasil cari dari alamatnya: ${dicari.kodePos}. Closing BELUM tercatat, jadi JANGAN menulis "sudah kami terima" atau kalimat sejenis. ` +
        `Balas customer dengan satu pertanyaan konfirmasi, mis. "Ka, kode pos Desa ... ${dicari.kodePos} ya, sudah benar?". ` +
        'Kalau customer membenarkan atau memberi kode lain, panggil catat_closing lagi (kode_pos "tidak tahu" + kelurahan, atau kode dari customer). Setelah berhasil, baru balas bahwa bukti sudah diterima.',
    };
  }
  if (dicari) {
    const catatan = `Kode pos ${dicari.kodePos} hasil cari dari ${dicari.sumber} (bukan dari customer), mohon dicek`;
    teksCustomer = dicari.customerText;
    args = { ...args, kode_pos: dicari.kodePos, pesanan: `${catatan}\n${String(args.pesanan || '').trim()}`, catatan_kodepos: catatan };
  }
  const ungrounded = findUngroundedClosingData(args, teksCustomer, adaGambarLain);
  if (ungrounded.length) {
    return { isError: true, text: ungroundedMessage(ungrounded, perluTanyaKelurahan(teksCustomer, (ctx.chatLines || []).join('\n'))) };
  }
  const nomor = normalizePhone(args.nomor);
  const transfer = Math.round(Number(args.nominal) || 0);
  const inboxId = String(args.inbox_id || '').trim();
  if (!nomor || transfer <= 0 || !inboxId) {
    return { isError: true, text: 'nomor, nominal (>0), dan inbox_id wajib diisi.' };
  }
  // Pagar nominal: nominal bukti harus sama dengan total tagihan, atau lebih bayar kecil (nominal-guard.ts).
  // Yang dicatat selalu TOTAL TAGIHAN; kelebihan kecil ditulis sebagai catatan untuk admin.
  const tagihan = totalRekapTerakhir(ctx.chatLines);
  const verdict = cekNominalBayar(transfer, tagihan);
  if (!verdict.ok) return { isError: true, text: verdict.text };
  const nominal = verdict.nominal;
  if (verdict.lebihBayar > 0) {
    const catatan = catatanLebihBayar(verdict.lebihBayar, transfer, nominal, verdict.biayaAdmin);
    args = { ...args, pesanan: `${String(args.pesanan || '').trim()}\n${catatan}`, catatan_lebih_bayar: catatan };
  }
  // Pesanan sama persis (nomor + total) dalam 14 hari = mungkin tukar/retur. Closing TETAP dibuat sebagai draft di
  // Perlu Review dengan tanda kemungkinan dobel + nomor pesanan lama, supaya order baru tidak hilang. Gagal baca = lewati.
  let dobel: any = null;
  try {
    const json = await deps.opsFetch(`/api/ops/orders?search=${encodeURIComponent(nomor)}&limit=50`);
    dobel = findRecentSameOrder(json?.orders || [], (v) => normalizePhone(v), nomor, nominal);
  } catch {
    // riwayat pesanan tidak terbaca: jangan menghalangi closing
  }
  if (dobel) {
    const tanda = catatanDobel(dobel);
    args = { ...args, pesanan: `${tanda}\n${String(args.pesanan || '').trim()}`, catatan_dobel: tanda };
  }
  if (!ctx.service) return { isError: true, text: 'Database Academy tidak tersedia.' };
  if (!deps.adminWa) return { isError: true, text: 'Nomor admin belum diisi.' };

  // Link bukti dibuat server (bertanda tangan). Jangan pakai proof_url kiriman AI:
  // URL R2 private panjang dan sering terpotong di bagian ?X-Amz-... sehingga mati.
  let proofUrl: string | null = String(args.proof_url || '').trim() || null;
  try {
    const signed = await deps.opsFetch(`/api/ops/wa-media?inbox_id=${encodeURIComponent(inboxId)}`);
    if (signed?.url) proofUrl = String(signed.url);
  } catch {
    // endpoint gagal -> pakai URL apa adanya
  }

  const { data: existing, error: readError } = await ctx.service
    .from('wa_closings')
    .select('id,admin_notified_at')
    .eq('inbox_id', inboxId)
    .maybeSingle();
  if (readError) return { isError: true, text: `Gagal cek closing: ${readError.message}` };

  // Anti-dobel lintas pesan: foto bukti lalu menyusul "siap" = inbox_id beda, closing sama.
  // Nomor + nominal sama dalam 48 jam dianggap closing yang sama -> jangan lapor dua kali.
  const sinceIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const { data: recentClosings } = await ctx.service
    .from('wa_closings')
    .select('id,inbox_id,proof_url')
    .eq('sender', nomor)
    .eq('nominal', nominal)
    .gte('created_at', sinceIso)
    .limit(5);
  const duplicate = (recentClosings || []).find((row: any) => String(row.inbox_id) !== inboxId);
  if (duplicate) {
    // Closing sudah tercatat tanpa bukti. Kalau bukti sekarang ada, tempel + kirim FOTO saja.
    if (proofUrl && !duplicate.proof_url) {
      await ctx.service.from('wa_closings').update({ proof_url: proofUrl }).eq('id', duplicate.id);
      if (ctx.dariAdmin) return { text: `Closing ${nomor} sudah tercatat; bukti transfer ditambahkan.` };
      try {
        await deps.opsFetch('/api/ops/wa-inbox', {
          method: 'POST',
          body: JSON.stringify({
            target: deps.adminWa,
            message: `Bukti transfer ${String(args.nama || '').trim() || nomor} - ${rupiah(nominal)}`,
            url: proofUrl,
            filename: `bukti-transfer-${nomor}.jpg`,
          }),
        });
      } catch {
        // foto gagal dikirim; bukti tetap tersimpan di database
      }
      return { text: `Closing ${nomor} sudah tercatat; bukti transfer ditambahkan ke admin.` };
    }
    return { text: `Closing ${nomor} - ${rupiah(nominal)} sudah tercatat dan admin sudah dikabari.` };
  }
  if (existing?.admin_notified_at) {
    return { text: `Closing ${nomor} sudah tercatat dan admin sudah dikabari.` };
  }

  const payload = {
    inbox_id: inboxId,
    sender: nomor,
    sender_name: String(args.nama || '').trim() || null,
    nominal,
    proof_url: proofUrl,
    address: buildClosingAddress(args),
    order_detail: String(args.pesanan || '').trim() || null,
    source: 'server',
  };
  const write = existing
    ? await ctx.service.from('wa_closings').update(payload).eq('id', existing.id)
    : await ctx.service.from('wa_closings').insert(payload);
  if (write.error) return { isError: true, text: `Gagal catat closing: ${write.error.message}` };

  const draft = await saveDraft({ ...args, nominal, diskon: ctx.dariAdmin ? args.diskon : 0 }, nomor, proofUrl, deps);
  if (!ctx.dariAdmin || draft.result === 'failed') await notifyAdmin(args, nomor, nominal, proofUrl, draft.result, deps);
  // Tetap diisi walau rekap dilewati: penanda ini mencegah closing yang sama diproses dua kali.
  await ctx.service
    .from('wa_closings')
    .update({ admin_notified_at: new Date().toISOString() })
    .eq('inbox_id', inboxId);

  if (draft.result === 'failed') {
    return {
      text: `Closing tercatat, draft GAGAL (${draft.error}); admin diminta input manual. Jangan ulangi tool ini.`,
    };
  }
  const potong =
    Boolean(String(args.potong_panjang || '').trim()) ||
    items.some((item: any) => String(item?.product_id || '').trim() === 'jasa-potong-panjang') ||
    rekapTerakhirDiChat(ctx.chatLines || []).includes(ESTIMASI_PO_POTONG);
  return {
    text: `Closing tercatat, draft masuk Perlu Review${draft.bonus ? ' (dengan bonus cover)' : ''}${ctx.dariAdmin ? '' : ', admin sudah dikabari'}: ${nomor} · ${rupiah(nominal)}.${dobel ? dobelReplyHint(dobel) : ''}${args.preorder ? balasanPreorder(potong) : ''}`,
  };
}
