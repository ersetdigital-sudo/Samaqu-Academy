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

/** Berat total + rincian per barang. `error` terisi kalau ada barang yang tidak bisa dihitung (jangan ditebak). */
export function hitungBeratPaket(items, variants) {
  const rincian = [];
  let gram = 0;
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
    rincian.push(`${nama}${size ? ` ${size}` : ""}: ${satuan} g x ${quantity}${catatan}`);
  }
  if (gram <= 0) return { error: "Belum ada barang yang punya berat di daftar ini." };
  return { gram, rincian };
}
