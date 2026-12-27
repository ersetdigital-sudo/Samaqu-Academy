/**
 * Berat kirim dari database, dipakai bot WA dan MCP (Claude). Urutannya sama dengan checkout website:
 * berat per ukuran (product_variants.weight), lalu berat produk. `variants` = items dari /api/ops/product-variants.
 */
const UKURAN = { "2XL": "XXL", XXXL: "3XL" };
const normUkuran = (size) => {
  const s = String(size || "").trim().toUpperCase();
  return UKURAN[s] || s;
};

/** Jasa potong panjang bukan barang, jadi tidak punya berat. */
const jasa = (id, baris) => id === "jasa-potong-panjang" || baris.some((v) => v.service === true);

const rupiah = (n) => `Rp${Math.round(n).toLocaleString("id-ID")}`;

/** Baris varian yang cocok dengan warna item; satu-satunya baris dipakai apa adanya. */
const barisItem = (item, baris) => {
  const warna = String(item?.color || "").trim().toLowerCase();
  return baris.find((v) => String(v.color || "").trim().toLowerCase() === warna) || baris[0];
};

/** Gram untuk satu barang; null = beratnya tidak ada di database. */
export function beratSatuan(item, variants, product) {
  const id = String(item?.product_id || "").trim();
  const baris = (variants || []).filter((v) => String(v.product_id) === id);
  if (jasa(id, baris)) return 0;
  const size = normUkuran(item?.size);
  const warna = String(item?.color || "").trim().toLowerCase();
  const pas = baris.filter((v) => Number(v.weights?.[size]) > 0);
  const varian = pas.find((v) => String(v.color || "").trim().toLowerCase() === warna) || pas[0];
  return Number(varian?.weights?.[size]) || Number(baris[0]?.product_weight) || Number(product?.weight) || null;
}

/** Baju terberat di database (gram): dasar PERKIRAAN ongkir satu baju saat barangnya belum dipilih. */
export function beratTerberat(variants) {
  return Math.max(0, ...(variants || []).flatMap((v) => [Number(v.product_weight) || 0, ...Object.values(v.weights || {}).map((g) => Number(g) || 0)]));
}

/**
 * Harga barang + tiap pilihan ongkir, supaya total tidak dijumlah model dan jelas barang apa saja yang dihitung.
 * `rows` = hasil /api/shipping/jnt-cost. Kosong kalau harga ada yang tidak terbaca.
 */
export function totalOngkir(paket, rows) {
  if (!paket?.subtotal) return null;
  const bayar = (rows || []).map((r) => ({ nama: String(r.service || r.serviceCode || "J&T"), ongkir: Number(typeof r.payCost === "number" ? r.payCost : r.cost) || 0 }));
  const teks = `Harga barang ${rupiah(paket.subtotal)}. ${bayar.map((b) => `Total dengan ${b.nama}: ${rupiah(paket.subtotal + b.ongkir)}`).join("; ")}.`;
  return { subtotal: paket.subtotal, rincian: paket.rincian, bayar, teks };
}

const angka = (s) => Number(String(s).replace(/\./g, ""));

/**
 * Pesan yang menyebut ongkir hasil hitungan terakhir DAN sebuah total: totalnya harus = harga semua barang yang dihitung + ongkir.
 * Kasus 27 Des 2026: ongkir dua baju (Rp126.000) digabung dengan harga satu baju. null = aman atau tidak bisa dinilai.
 */
export function cekTotalPesan(pesan, hitungan) {
  if (!hitungan) return null;
  // Tarif asli yang dicoret, invoice resmi, diskon, dan DP punya hitungan sendiri.
  const teks = String(pesan || "").replace(/~[^~\n]*~/g, " ");
  if (/invoice|diskon|\bdp\b|potong/i.test(teks)) return null;
  const total = [...teks.matchAll(/\btotal(?:nya)?\b[^\d\n]{0,40}?rp\s?(\d{1,3}(?:\.\d{3})+)/gi)].map((m) => angka(m[1]));
  const disebut = [...teks.matchAll(/rp\s?(\d{1,3}(?:\.\d{3})+)/gi)].map((m) => angka(m[1]));
  const dipakai = hitungan.bayar.filter((b) => b.ongkir > 0 && disebut.includes(b.ongkir));
  if (!total.length || !dipakai.length) return null;
  const benar = hitungan.bayar.map((b) => hitungan.subtotal + b.ongkir);
  if (total.every((t) => benar.includes(t))) return null;
  return (
    `DITOLAK: total di pesanmu tidak cocok dengan barang yang dihitung ongkirnya. Yang dihitung: ${hitungan.rincian.join("; ")}. ${hitungan.teks} ` +
    "Kalau ada barang yang tidak jadi dibeli customer, panggil cek_ongkir lagi TANPA barang itu, lalu pakai ongkir dan total yang baru."
  );
}

/** Berat total + rincian per barang. `error` terisi kalau ada barang yang tidak bisa dihitung (jangan ditebak). */
export function hitungBeratPaket(items, variants) {
  const rincian = [];
  const kosong = [];
  let gram = 0;
  let subtotal = 0;
  let hargaLengkap = true;
  for (const item of items || []) {
    const id = String(item?.product_id || "").trim();
    const baris = (variants || []).filter((v) => String(v.product_id) === id);
    if (!baris.length) return { error: `Produk "${id}" tidak ditemukan. Ambil product_id dari tulisan "id:" di hasil cari_produk.` };
    const nama = [baris[0].product_name, baris[0].series_name].filter(Boolean).join(" ");
    const size = normUkuran(item.size);
    const ukuran = [...new Set(baris.flatMap((v) => Object.keys(v.stock || {})))];
    if (size && !ukuran.includes(size) && ukuran.length > 1) return { error: `${nama} tidak punya ukuran ${size}. Ukurannya: ${ukuran.join(", ")}.` };
    const satuan = beratSatuan(item, variants);
    if (satuan === null) return { error: `Berat ${nama} belum diisi di database. Jangan ditebak: minta admin mengisinya di Daftar Produk.` };
    const quantity = Math.max(1, Number(item.quantity) || 1);
    gram += satuan * quantity;
    const catatan = !size && ukuran.length > 1 ? " (ukuran belum disebut, memakai berat produk)" : "";
    const varian = barisItem(item, baris);
    const harga = Number(varian.prices?.[size]) || Number(varian.price) || 0;
    if (harga > 0) subtotal += harga * quantity;
    else hargaLengkap = false;
    const stok = varian.stock_efektif?.[size];
    if (varian.service !== true && stok !== undefined && Number(stok) < quantity) kosong.push({ item, nama: `${nama}${size ? ` ${size}` : ""}`, stok: Number(stok), diminta: quantity });
    rincian.push(`${nama}${size ? ` ${size}` : ""}: ${satuan} g x ${quantity}${catatan}`);
  }
  if (gram <= 0) return { error: "Belum ada barang yang punya berat di daftar ini." };
  return { gram, rincian, kosong, subtotal: hargaLengkap ? subtotal : 0 };
}
