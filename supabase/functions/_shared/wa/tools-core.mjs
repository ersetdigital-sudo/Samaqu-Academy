/**
 * Logika tool WA yang dipakai server (Deno) dan local (Node MCP).
 * File ini sengaja tanpa import runtime supaya aman di kedua sisi.
 */

export function rupiah(n) {
  return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

export function buildAcademyProductMap(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const d = row?.data || {};
    if (!d.name) continue;
    const category = String(d.category || "").toLowerCase();
    if (["size chart", "fabric collection", "product series"].includes(category)) continue;
    const keys = [d.series, d.name, d.code]
      .map((value) => String(value || "").trim().toLowerCase())
      .filter(Boolean);
    for (const key of keys) map.set(key, d);
    // Kunci tepat per produk (nama + series): info/foto satu series tidak boleh dipakai produk lain.
    map.set(`${String(d.name).trim().toLowerCase()}|${String(d.series || "").trim().toLowerCase()}`, d);
  }
  return map;
}

/** "C-01", "c01", "C 01" -> "c01" (untuk membandingkan kain). */
export function kainNorm(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Sifat kain yang paling sering bikin customer salah paham: ditampilkan di tiap baris produk.
const KAIN_HINT = {
  b01: "lebih tebal, kokoh, ada stretch",
  c01: "lebih tipis dan ringan dibanding B-01",
};

// Thobe warna ini boleh dipesan Pre-Order (21 hari) saat stok ukuran kosong. Kain C-01 belum termasuk.
export const PO_WARNA = ["superblack", "broken white", "latte", "deep maroon", "grey indigo"];
export function isPreorderEligible(p) {
  if (String(p?.category || "").trim().toLowerCase() !== "thobe") return false;
  if (kainNorm(p?.jenis_kain?.name || p?.kain) === "c01") return false;
  const name = String(p?.name || "").toLowerCase();
  return PO_WARNA.some((warna) => name.includes(warna));
}

const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "ALL SIZE"];
const sizeRank = (size) => {
  const i = SIZE_ORDER.indexOf(String(size).toUpperCase());
  return i < 0 ? 99 : i;
};

/** Kata ukuran di pencarian ("navy ukuran XL") -> bentuk katalog. Bukan nama produk, jadi tidak ikut dicocokkan. */
const UKURAN_CARI = { xs: "XS", s: "S", m: "M", l: "L", xl: "XL", xxl: "XXL", "2xl": "XXL", xxxl: "3XL", "3xl": "3XL", "4xl": "4XL" };
const KATA_ABAI = ["ukuran", "size", "uk", "stok"];
/** Warna sehari-hari -> potongan nama katalog ("hitam" = Superblack, Jetblack, Black). */
const WARNA_CARI = { hitam: "black", putih: "white" };

function firstSentence(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const cut = clean.match(/^.*?[.!?](?:\s|$)/);
  return (cut ? cut[0] : clean).trim();
}

export function formatAcademyProductDetail(d) {
  if (!d) return "";
  const lines = [
    `${d.name || "-"}${d.series ? ` (${d.series})` : ""} — ${d.category || "-"}`,
    d.status ? `Status: ${d.status}` : "",
    d.fabric ? `Bahan: ${d.fabric}` : "",
    d.colors ? `Warna: ${d.colors}` : "",
    d.sizes ? `Ukuran: ${d.sizes}` : "",
    d.description ? `Deskripsi: ${d.description}` : "",
    d.advantages ? `Keunggulan:\n${String(d.advantages).split(/\r?\n/).map((line) => `- ${line}`).join("\n")}` : "",
    d.customerPitch ? `Cara jelaskan ke customer: ${d.customerPitch}` : "",
    d.characteristics ? `Karakteristik: ${d.characteristics}` : "",
    d.image ? `Foto: ${d.image}` : "",
    d.extra ? `Informasi tambahan:\n${String(d.extra).split(/\r?\n/).map((line) => `- ${line}`).join("\n")}` : "",
    d.videoUrl ? `Video: ${d.videoUrl}` : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/* ─────────────────── peta media Product Knowledge ───────────────────
 * Aturan layer (jangan dibalik):
 * - Baris `Product Series` menyimpan media tingkat SERIES (`series|*`) dan menjadi
 *   default untuk semua warna di seri itu. Identitas seri ada di field `name`,
 *   karena baris ini tidak punya field `series`.
 * - Baris produk (Thobe/Kandora) menyimpan media tingkat WARNA (`series|warna`)
 *   yang menimpa default seri. Kalau warna itu belum punya media sendiri,
 *   pencarian jatuh ke `series|*`.
 * - Produk tanpa series (Kandora) memakai kategori sebagai nama seri.
 * Semua kunci memakai satu normalisasi: lowercase + trim.
 */

const MEDIA_EXCLUDED_CATEGORIES = ["size chart", "fabric collection"];

/** Satu bentuk kunci untuk pembuatan maupun pencarian. */
export function mediaKey(value) {
  return String(value || "").trim().toLowerCase();
}

/** Daftar kunci media yang dipakai satu baris `content_items`. */
function mediaKeys(row, seriesDefault) {
  const d = row?.data || {};
  const category = mediaKey(d.category);
  if (!category || MEDIA_EXCLUDED_CATEGORIES.includes(category)) return [];

  // Baris seri: identitas di `name`, bukan `series`. Media seri hanya dipakai sebagai
  // default FOTO. VIDEO seri khusus materi admin (Academy) dan tidak dikirim ke customer.
  if (category === "product series") {
    if (!seriesDefault) return [];
    const series = mediaKey(d.name);
    return series ? [`${series}|*`] : [];
  }

  const colors = String(d.colors || "")
    .split(/[,/]/)
    .map(mediaKey)
    .filter(Boolean);
  if (!colors.length) return [];

  const series = mediaKey(d.series);
  if (series) {
    // Berseira: hanya menimpa warnanya; default seri dipegang baris Product Series.
    return colors.map((color) => `${series}|${color}`);
  }

  // Tanpa series (mis. Kandora): kategori menjadi nama seri, termasuk defaultnya,
  // supaya perilaku lama tetap jalan.
  return [...colors.map((color) => `${category}|${color}`), `${category}|*`];
}

function buildMediaMap(rows, pick, seriesDefault) {
  // Kunci "series|warna|kain": B-01 dan C-01 punya media masing-masing. Entri tanpa kain memakai "series|warna".
  const map = new Map();
  for (const row of rows || []) {
    const value = String(pick(row?.data || {}) || "").trim();
    if (!value) continue;
    const kain = kainNorm(row?.data?.fabric);
    for (const dasar of mediaKeys(row, seriesDefault)) {
      const key = kain && !dasar.endsWith("|*") ? `${dasar}|${kain}` : dasar;
      if (!map.has(key)) map.set(key, value);
    }
  }
  return map;
}

export function buildAcademyPhotoMap(rows) {
  // Foto seri = contoh model kerah dengan warna tertentu. Dipakai sebagai "foto produk" membuat warna tanpa foto
  // terkirim sebagai warna lain (14 Des 2026), jadi tidak lagi jadi default; foto model lewat info_series.
  return buildMediaMap(rows, (d) => d.image, false);
}

export function buildAcademyVideoMap(rows) {
  // Video tingkat seri tidak dipakai customer; hanya video per warna (baris produk).
  return buildMediaMap(rows, (d) => d.videoUrl, false);
}

/**
 * Cari media satu produk: warna dulu, lalu default seri.
 * Kosong kalau keduanya tidak ada (bot tidak mengirim media dan mengarahkan ke katalog).
 */
export function lookupMedia(map, series, color, kain) {
  const seriesKey = mediaKey(series);
  if (!map || !seriesKey) return "";
  const colorKey = mediaKey(color);
  if (colorKey) {
    const key = `${seriesKey}|${colorKey}`;
    const kainProduk = kainNorm(kain);
    // Media kain lain tidak dipakai: lebih baik tanpa foto daripada foto kain lain.
    const exact = (kainProduk && map.get(`${key}|${kainProduk}`)) || map.get(key);
    if (exact) return exact;
    // Kain produk tidak diketahui: pakai entri pertama untuk warna itu, seperti sebelumnya.
    if (!kainProduk) for (const [k, value] of map) if (k.startsWith(`${key}|`)) return value;
  }
  return map.get(`${seriesKey}|*`) || "";
}
export function buildProductText({ produkJson, varianJson, cari, kategori, kain, limit, academyPhotos, academyVideos, academyProducts, onRows }) {
  const kataCari = String(cari || "").trim().toLowerCase().split(/[\s,]+/).filter((word) => word && !KATA_ABAI.includes(word));
  const ukuranDiminta = [...new Set(kataCari.map((word) => UKURAN_CARI[word]).filter(Boolean))];
  const kataProduk = kataCari.filter((word) => !UKURAN_CARI[word]).map((word) => WARNA_CARI[word] || word);
  const q = kataProduk.join(" ");
  const kat = String(kategori || "").trim().toLowerCase();
  const max = Number(limit) || 5;
  const kainFilter = kainNorm(kain) === "semua" ? "" : kainNorm(kain);

  const allItems = produkJson?.items || [];
  const publishedIds = new Set(allItems.filter((p) => p.is_published).map((p) => String(p.id)));
  // Koko model Lengan Pendek = baris turunan yang sengaja tidak dipublikasikan (tidak jadi kartu
  // sendiri di website). Bot tetap harus melihatnya supaya bisa menjual lengan pendek, jadi baris
  // `<id-induk>-lengan-pendek` ikut tampil HANYA kalau induknya dipublikasikan. Produk lain yang
  // disembunyikan (mis. Koko lama) tetap tidak tampil.
  const isPendekOfPublished = (p) => {
    const id = String(p.id || "");
    const suffix = "-lengan-pendek";
    return id.endsWith(suffix) && publishedIds.has(id.slice(0, -suffix.length));
  };

  const products = allItems.filter((p) => {
    if (!p.is_published && !isPendekOfPublished(p)) return false;
    if (kat && String(p.category || "").toLowerCase() !== kat) return false;
    if (kainFilter && kainNorm(p.jenis_kain?.name || p.kain) !== kainFilter) return false;
    if (!q) return true;
    const hay = [p.name, p.series, p.category, p.jenis_kain?.name, p.colors]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    // Semua kata pencarian harus ada (urutan bebas): "superblack jiharkah" juga menemukan "Thobe Superblack C-01" series Jiharkah.
    const kainProduk = kainNorm(p.jenis_kain?.name);
    return kataProduk.every((word) => hay.includes(word) || (kainProduk && kainNorm(word) === kainProduk));
  });

  if (!products.length) return kainFilter ? `Tidak ada produk kain ${kain} yang cocok. Coba tanpa filter kain (kain: "semua").` : "Tidak ada produk yang cocok.";

  const byProduct = new Map();
  for (const v of varianJson?.items || []) {
    const key = String(v.product_id);
    if (!byProduct.has(key)) byProduct.set(key, []);
    byProduct.get(key).push(v);
  }

  // Stok SEMUA produk yang cocok, bukan hanya yang tampil: dipakai ringkasan dan penjaga klaim stok bot WA.
  const stokProduk = new Map(products.map((p) => {
    const warna = (byProduct.get(String(p.id)) || []).map((v) => ({
      color: v.color || "default",
      entries: Object.entries(v.stock_efektif || {}).sort((a, b) => sizeRank(a[0]) - sizeRank(b[0]) || String(a[0]).localeCompare(String(b[0]))),
    }));
    const semua = new Set();
    const ada = new Set();
    for (const { entries } of warna) for (const [size, n] of entries) {
      semua.add(String(size).toUpperCase());
      if (Number(n) > 0) ada.add(String(size).toUpperCase());
    }
    return [String(p.id), { warna, semua, ada }];
  }));
  // Produk yang punya ukuran diminta didahulukan supaya tidak terpotong limit.
  const punyaUkuran = (p) => ukuranDiminta.some((size) => stokProduk.get(String(p.id)).ada.has(size));
  if (ukuranDiminta.length) products.sort((a, b) => Number(punyaUkuran(b)) - Number(punyaUkuran(a)));

  const allColors = [
    ...new Set(
      [...byProduct.values()]
        .flat()
        .map((v) => String(v.color || "").trim().toLowerCase())
        .filter((color) => color && color !== "default"),
    ),
  ];
  const requestedColor = allColors.find((color) => q.includes(color));

  const rowsData = products.map((p) => {
    const { ada, semua } = stokProduk.get(String(p.id));
    return {
      po: isPreorderEligible(p),
      id: String(p.id),
      name: String(p.name || ""),
      series: String(p.series || ""),
      kain: String(p.jenis_kain?.name || p.kain || ""),
      category: String(p.category || ""),
      ada: [...ada],
      semua: [...semua],
    };
  });
  const rows = products.slice(0, max).map((p) => {
    const variants = byProduct.get(String(p.id)) || [];
    const rawColors = Array.isArray(p.colors) ? p.colors : String(p.colors || "").split(/[,/]/);
    const productColors = [
      ...new Set(
        [...variants.map((v) => v.color), ...rawColors]
          .map((color) => String(color || "").trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    const colorForProduct = requestedColor && productColors.includes(requestedColor) ? requestedColor : "";
    // Produk tanpa series (mis. Kandora) memakai kategori sebagai kunci cadangan,
    // supaya foto dari Product Knowledge tetap ketemu.
    const seriesKey = mediaKey(p.series) || mediaKey(p.category);
    // Banyak produk menyebut warnanya di nama (mis. "Thobe Karim Broken White")
    // padahal variannya "default". Cocokkan warna dari nama supaya foto tidak
    // jatuh ke foto default series (yang bisa warna lain).
    let colorFromName = "";
    if (academyPhotos) {
      const name = String(p.name || "").toLowerCase();
      // Warna terpanjang menang: "Sand Beige" tidak boleh terbaca "Beige" (warna thobe C-01).
      for (const key of academyPhotos.keys()) {
        const color = String(key).split("|")[1] || "";
        if (color !== "*" && color.length > colorFromName.length && name.includes(color)) colorFromName = color;
      }
    }
    const photoColor = colorForProduct || colorFromName;
    const kainProduk = p.jenis_kain?.name || p.kain || "";
    const kunciAcademy = (akhiran) => `${String(p.name || "").trim().toLowerCase()}${akhiran}|${String(p.series || "").trim().toLowerCase()}`;
    // Koko: warna sama ada dua model (lengan panjang/pendek), jadi media diambil dari entri Academy produk itu sendiri.
    // Nama di website tanpa akhiran = lengan panjang. Entri tidak ada = tanpa media, bukan foto warna/lengan lain.
    const koko = String(p.category || "").trim().toLowerCase() === "koko" && academyProducts
      ? academyProducts.get(kunciAcademy("")) || academyProducts.get(kunciAcademy(" lengan panjang")) || {}
      : null;
    const academyPhoto = koko ? String(koko.image || "").trim() : lookupMedia(academyPhotos, seriesKey, photoColor, kainProduk);
    const academyVideo = koko ? String(koko.videoUrl || "").trim() : lookupMedia(academyVideos, seriesKey, photoColor, kainProduk);
    // Info Academy hanya dari entri yang cocok persis (nama + series) dan kainnya sama; dulu dicocokkan lewat series saja
    // sehingga semua produk satu series memakai kalimat entri terakhir ("warna Cinnamon ... kain C-01").
    const academy = academyProducts?.get(kunciAcademy(""));
    const kainCocok = !academy?.fabric || !kainProduk || kainNorm(academy.fabric) === kainNorm(kainProduk);
    const academyInfo = academy && kainCocok ? academy.customerPitch || firstSentence(academy.description) || "" : "";
    const { warna, semua: semuaUkuran, ada: adaSemua } = stokProduk.get(String(p.id));
    const colors = warna.map(({ color, entries }) => {
      const ada = entries.filter(([, n]) => Number(n) > 0).map(([size]) => size);
      const sizes = entries.map(([size, n]) => `${size} ${Number(n) || 0}`).join(" · ");
      return `  ${color}: ${sizes || "-"} => ${ada.length ? `ADA: ${ada.join(", ")}` : "HABIS SEMUA"}`;
    });
    // `stock_efektif` produk tidak menghitung stok khusus series, jadi satu warna dijumlahkan dari ukurannya sendiri.
    const total = warna.length === 1 ? warna[0].entries.reduce((n, [, x]) => n + (Number(x) || 0), 0) : p.stock_efektif;
    const po = isPreorderEligible(p);
    // Ukuran yang harganya beda dari harga produk (mis. 3XL), supaya tidak ditulis memakai harga biasa.
    const hargaKhusus = [...new Set(variants.flatMap((v) => Object.entries(v.prices || {}).filter(([, n]) => Number(n) > 0 && Number(n) !== Number(p.price)).map(([size, n]) => `${size} ${rupiah(n)}`)))];
    const habisUkuran = [...semuaUkuran].filter((size) => !adaSemua.has(size)).sort((a, b) => sizeRank(a) - sizeRank(b));
    return (
      `• ${p.name}${p.series ? ` (${p.series})` : ""} — ${p.category || "-"} — kain ${kainProduk || "-"}${KAIN_HINT[kainNorm(kainProduk)] ? ` (${KAIN_HINT[kainNorm(kainProduk)]})` : ""} — ${rupiah(p.price)}${hargaKhusus.length ? ` (KECUALI ukuran ${hargaKhusus.join(", ")})` : ""} — id:${p.id}` +
      `${Number(p.weight) > 0 ? ` — berat produk ${Number(p.weight)}g` : ""}` +
      `${academyPhoto ? ` — foto: ${academyPhoto}` : ""}` +
      `${academyVideo ? ` — video: ${academyVideo}` : ""}` +
      `${total != null ? ` — total ${total}` : ""}\n` +
      (colors.length ? colors.join("\n") : "  (tidak ada ukuran yang dijual)") +
      (po && habisUkuran.length
        ? `\n  PRE-ORDER: BISA untuk ukuran yang habis (${habisUkuran.join(", ")}), proses 21 hari, dibayar LUNAS di awal (tidak ada DP). Tawarkan Pre-Order kalau customer meminta ukuran ini; soal bayar dijelaskan setelah customer setuju.`
        : "") +
      (academyInfo ? `\n  info: ${academyInfo}` : "")
    );
  });

  onRows?.(rowsData);
  // Rentang harga dihitung dari SEMUA produk yang cocok. Dulu bot menyimpulkan "Thobe Rp354.000-414.000" dari 20 produk
  // yang tampil (limit), padahal C-01 mulai Rp284.000.
  const rentang = new Map();
  for (const p of products) {
    const price = Number(p.price) || 0;
    if (!price) continue;
    const kategori = p.category || "-";
    const r = rentang.get(kategori) || [price, price];
    rentang.set(kategori, [Math.min(r[0], price), Math.max(r[1], price)]);
  }
  const barisRentang = products.length > max
    ? `\nRENTANG HARGA dari SEMUA ${products.length} produk yang cocok (hasil di atas hanya sebagian): ` +
      `${[...rentang].map(([k, [a, b]]) => `${k} ${a === b ? rupiah(a) : `${rupiah(a)} - ${rupiah(b)}`}`).join("; ")}. ` +
      "Kalau menyebut rentang harga, pakai ini, jangan menyimpulkan dari produk yang tampil."
    : "";
  const labelProduk = (p) => `${String(p.name || "").trim()}${p.series ? ` ${p.series}` : ""}`;
  // Ringkasan: produk senama dengan stok sama persis digabung satu baris supaya pendek.
  const ringkas = new Map();
  for (const p of products) {
    const isi = stokProduk.get(String(p.id)).warna
      .map(({ color, entries }) => {
        const ada = entries.filter(([, n]) => Number(n) > 0).map(([size, n]) => `${size} ${Number(n)}`).join(" · ");
        return ada ? `${color === "default" ? "" : `${color} `}${ada}` : "";
      })
      .filter(Boolean)
      .join("; ") || "HABIS SEMUA";
    const kunci = `${String(p.name || "").trim()}|${isi}`;
    if (!ringkas.has(kunci)) ringkas.set(kunci, { nama: String(p.name || "").trim(), isi, series: [] });
    if (p.series) ringkas.get(kunci).series.push(p.series);
  }
  const barisRingkas = products.length > max
    ? `\nSTOK SEMUA ${products.length} produk yang cocok (rincian di atas hanya ${max}; ukuran yang tidak disebut = kosong). Sebelum bilang habis, cek daftar ini:\n` +
      [...ringkas.values()].map((x) => `- ${x.nama}${x.series.length ? ` (${x.series.join(", ")})` : ""}: ${x.isi}`).join("\n")
    : "";
  const barisUkuran = ukuranDiminta
    .map((size) => {
      const ada = products.filter((p) => stokProduk.get(String(p.id)).ada.has(size)).map(labelProduk);
      return `\nUKURAN ${size}: ${ada.length ? `ADA di ${ada.join(", ")}. Selain itu kosong.` : "kosong di semua produk yang cocok."}`;
    })
    .join("");
  // Series yang menumpang stok produk lain (`base_product_id`) = barang fisik yang sama.
  const bareng = new Map();
  for (const p of products) {
    const induk = String(p.base_product_id || p.id);
    bareng.set(induk, [...(bareng.get(induk) || []), p]);
  }
  const kelompok = [...bareng.values()].filter((isi) => isi.length > 1);
  const barisBareng = kelompok.length
    ? `\nSTOK BARENG (untuk warna dan kain yang sama, series ini memakai barang fisik yang sama, JANGAN dijumlahkan): ` +
      `${[...new Set(kelompok.map((isi) => (isi.every((p) => p.series) ? isi.map((p) => p.series).join("/") : isi.map(labelProduk).join(" / "))))].join("; ")}.`
    : "";
  const kainTampil = [...new Set(rowsData.map((r) => r.kain).filter(Boolean))];
  const peringatan = kainTampil.length > 1
    ? `\nPERHATIAN: hasil ini memuat kain ${kainTampil.join(" dan ")}. Produk kain berbeda punya stok BERBEDA walau namanya mirip. ` +
      `Jawab ketersediaan HANYA dari baris kain yang diminta customer; kalau customer belum menyebut kain, tanya dulu atau sebut kainnya di jawaban.`
    : "";
  return (
    `${Math.min(products.length, max)} dari ${products.length} produk cocok` +
    `${q ? ` untuk "${cari}"` : ""}${kainFilter ? ` (kain ${kain})` : ""} (stok = stok efektif; baca bagian "ADA:" untuk ukuran yang tersedia):\n${rows.join("\n")}${barisUkuran}${barisRingkas}${barisBareng}${barisRentang}${peringatan}`
  );
}

export async function fetchJntStatus(baseUrl, awb) {
  const nomor = String(awb || "").trim().toUpperCase();
  if (!nomor) return "";
  try {
    const res = await fetch(
      `${String(baseUrl).replace(/\/+$/, "")}/api/jnt/track?awb=${encodeURIComponent(nomor)}&refresh=1`,
    );
    const json = await res.json().catch(() => null);
    const history = Array.isArray(json?.data?.history) ? json.data.history : [];
    if (!history.length) return "";
    const last = history[history.length - 1];
    return [last.status, last.city_name, last.date_time].filter(Boolean).join(" · ");
  } catch {
    return "";
  }
}

export function buildOngkirText({ rows, kota, kecamatan, berat_gram, configured }) {
  if (configured === false) return "J&T API belum dikonfigurasi di server SAMAQU.";
  if (!Array.isArray(rows) || !rows.length) {
    return `Tidak ada layanan J&T untuk ${kecamatan}, ${kota} (${berat_gram} g).`;
  }
  const lines = rows.map((r) => {
    const nama = r.service || r.serviceCode;
    const etd = r.etd ? ` — ${r.etd}` : "";
    // Promo ongkir (hanya ada kalau admin menyalakannya): sebut tarif J&T asli dan yang dibayar customer.
    if (r.promoLabel && typeof r.payCost === "number") {
      const bayar = r.payCost <= 0 ? "Rp0 (gratis ongkir)" : rupiah(r.payCost);
      return `• ${nama} — tarif J&T ${rupiah(r.cost)}, customer bayar ${bayar} (${String(r.promoLabel).includes("Rp") ? r.promoLabel : `${r.promoLabel}, hemat ${rupiah(r.discount)}`})${etd}`;
    }
    return `• ${nama} — ${rupiah(r.cost)}${etd}`;
  });
  return `Ongkir J&T Depok → ${kecamatan}, ${kota} · ${berat_gram} g\n${lines.join("\n")}`;
}

/**
 * Alamat pada pesanan sah TERAKHIR (daftar `orders` urut terbaru dulu, sudah disaring ke nomor customer itu).
 * Pesanan reseller dilewati: penerimanya pelanggan si reseller. "" = tidak ada yang bisa dipakai.
 */
/**
 * Kelompokkan hasil pencarian pesanan per nomor WA untuk nama yang dicari (semua kata harus ada di nama pemesan).
 * Pesanan reseller dilewati: nama dan nomornya bukan milik pembeli langsung. `orders` urut terbaru dulu.
 */
export function pelangganDariNama(orders, nama, normPhone) {
  const kata = String(nama || "").toLowerCase().split(/\s+/).filter(Boolean);
  const hasil = new Map();
  for (const o of orders || []) {
    const phone = normPhone(o.customer_whatsapp);
    const pemesan = String(o.customer_name || "").toLowerCase();
    if (!kata.length || !phone || o.reseller_id || hasil.has(phone) || !kata.every((k) => pemesan.includes(k))) continue;
    hasil.set(phone, {
      phone,
      nama: String(o.customer_name || "").trim(),
      kota: String(o.shipping_city || "").split(",").pop().trim(),
      terakhir: o.created_at,
    });
  }
  return [...hasil.values()];
}

export function pesananTerakhir(orders) {
  return (orders || []).find((x) =>
    ["diproses", "dikirim", "selesai"].includes(String(x.status || "")) &&
    !x.reseller_id && !["", "-"].includes(String(x.shipping_address || "").trim()));
}

export function alamatTerakhir(orders) {
  const o = pesananTerakhir(orders);
  if (!o) return "";
  const isi = (v) => String(v || "").trim();
  const kota = isi(o.shipping_city).split(",").map((s) => s.trim()).filter(Boolean);
  const kecamatan = isi(o.shipping_kecamatan) || (kota.length > 1 ? kota[0] : "");
  // Data impor lama: kode pos sering hanya tertulis di teks alamat.
  const kodePos = isi(o.shipping_postal_code) || (isi(o.shipping_address).match(/(?<!\d)\d{5}(?!\d)/) || [""])[0];
  const kurang = [!kecamatan && "kecamatan", !isi(o.shipping_province) && "provinsi", !kodePos && "kode pos"].filter(Boolean);
  const barang = (o.order_items || [])
    .map((i) => [i.product_name, i.color !== "default" && i.color, i.size].filter(Boolean).join(" "))
    .filter(Boolean).join("; ");
  return [
    `ALAMAT TERAKHIR (dari ${o.order_number}):`,
    `Penerima: ${isi(o.customer_name) || "-"}`,
    `Alamat: ${[isi(o.shipping_address), kecamatan && `Kecamatan ${kecamatan}`, kota[kota.length - 1], isi(o.shipping_province), kodePos].filter(Boolean).join(", ")}`,
    barang && `Terakhir beli: ${barang}`,
    kurang.length ? `Belum ada: ${kurang.join(", ")}. Tanyakan HANYA ini.` : "",
  ].filter(Boolean).join("\n");
}

/** Bulan acuan produk terlaris (WIB): 7 hari pertama datanya masih sedikit, pakai bulan lalu. */
export function bulanTerlaris(bulan, now = new Date()) {
  if (/^\d{4}-\d{2}$/.test(String(bulan || ""))) return String(bulan);
  const wib = new Date(now.getTime() + 7 * 3600_000);
  if (wib.getUTCDate() <= 7) wib.setUTCMonth(wib.getUTCMonth() - 1, 1);
  return wib.toISOString().slice(0, 7);
}

/**
 * Produk terlaris dari respons /api/ops/best-sellers + stok dari /api/ops/product-variants.
 * `denganJumlah=false` (bot ke customer): hanya urutan, angka penjualan tidak dibocorkan. Omzet tidak pernah ikut.
 */
export function buildBestSellerText({ data, varianJson, kategori, limit, denganJumlah }) {
  const norm = (v) => String(v || "").trim().toLowerCase();
  const kat = norm(kategori);
  const rows = (data?.modes?.series?.rows || [])
    .filter((r) => r.units > 0 && !r.fallback && (!kat || norm(r.category) === kat))
    .slice(0, Number(limit) || 5);
  if (!rows.length) return "Belum ada data penjualan untuk itu. Jangan mengarang produk terlaris.";

  const lines = rows.map((row, i) => {
    const nama = String(row.name || "").split(" — ")[0];
    const varian = (varianJson?.items || []).filter(
      (v) =>
        norm(v.product_name) === norm(nama) &&
        norm(v.series_name) === norm(row.series) &&
        (!row.kain || !v.jenis_kain_name || norm(v.jenis_kain_name) === norm(row.kain)),
    );
    const ready = [
      ...new Set(
        varian.flatMap((v) =>
          Object.entries(v.stock_efektif || v.stock || {}).filter(([, n]) => Number(n) > 0).map(([size]) => size),
        ),
      ),
    ];
    const laku = [...(row.sizes || [])].sort((a, b) => b.units - a.units).slice(0, 3).map((s) => s.label);
    return [
      `${i + 1}. ${nama}${row.series ? ` (${row.series})` : ""}${row.kain ? ` — kain ${row.kain}` : ""}`,
      denganJumlah ? ` — terjual ${row.units} pcs` : "",
      laku.length ? ` — ukuran paling laku: ${laku.join(", ")}` : "",
      varian.length ? (ready.length ? ` — masih ada: ${ready.join(", ")}` : " — STOK HABIS") : " — stok: cek cari_produk",
    ].join("");
  });
  return [
    `Produk terlaris ${data?.period?.label || ""} (urut dari paling laku):`,
    ...lines,
    "Sebelum menawarkan, cek harga dan stok dengan cari_produk. Jangan tawarkan yang STOK HABIS.",
    ...(denganJumlah ? [] : ["Jangan menyebut angka penjualan atau periode (jangan bilang 'bulan ini') ke customer."]),
  ].join("\n");
}
