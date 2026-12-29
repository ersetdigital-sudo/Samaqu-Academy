/**
 * Pemeriksa stok sebelum rekap dan closing. Sebelumnya cek stok hanya mengandalkan model memanggil cari_produk, jadi
 * customer yang mendesak ("keduanya M semua") bisa lolos padahal size itu 0 (kejadian 6 Des 2026).
 * Fail-open: produk/warna/size yang tidak bisa dicocokkan dilewati; yang ditolak hanya stok yang JELAS kurang.
 * Fungsi murni supaya bisa diuji.
 */
export type StockShortage = { name: string; size: string; wanted: number; stock: number; ready: string[] };

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
const normSize = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/^2XL$/, 'XXL');
const ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

export function findStockShortages(items: any[], variantItems: any[]): StockShortage[] {
  const want = new Map<string, { item: any; size: string; color: string; qty: number }>();
  for (const item of items || []) {
    const productId = norm(item?.product_id);
    const size = normSize(item?.size);
    if (!productId || !size) continue;
    const color = norm(item?.color) || 'default';
    const key = `${productId}|${color}|${size}`;
    const qty = Math.max(1, Number(item?.quantity) || 1);
    const prev = want.get(key);
    want.set(key, { item, size, color, qty: (prev?.qty || 0) + qty });
  }

  const out: StockShortage[] = [];
  for (const { item, size, color, qty } of want.values()) {
    const rows = (variantItems || []).filter((v) => norm(v?.product_id) === norm(item.product_id));
    if (!rows.length) continue;
    const row = rows.find((v) => norm(v?.color) === color) || (rows.length === 1 ? rows[0] : null);
    const map = row?.stock_efektif;
    if (!row || !map || typeof map !== 'object' || !(size in map)) continue;
    const stock = Number(map[size]);
    if (!Number.isFinite(stock) || stock >= qty) continue;
    const ready = Object.entries(map)
      .filter(([, n]) => Number(n) > 0)
      .map(([s]) => s)
      .sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    out.push({ name: String(item.product_name || item.product_id), size, wanted: qty, stock, ready });
  }
  return out;
}

/**
 * Ukuran baju yang tidak dijual di produk itu (mis. Broken White 3XL). Dicek terpisah karena findStockShortages melewati
 * ukuran yang tidak dikenal, jadi invoice bisa terbit memakai harga ukuran lain. null = aman.
 */
export function ukuranTidakDijual(items: any[], variantItems: any[]): string | null {
  for (const item of items || []) {
    const size = normSize(item?.size);
    if (!/^(XS|S|M|L|X{1,3}L|[2-5]XL)$/.test(size)) continue;
    const semua = new Set(
      (variantItems || []).filter((v) => norm(v?.product_id) === norm(item?.product_id)).flatMap((v) => Object.keys(v?.stock_efektif || {})),
    );
    if (!semua.size || semua.has(size)) continue;
    return `${item.product_name || item.product_id} tidak punya ukuran ${size}. Ukuran yang dijual: ${[...semua].join(', ')}. Rekap BELUM dibuat. Jangan menjanjikan ukuran itu; kalau customer tetap membutuhkannya, panggil teruskan_admin.`;
  }
  return null;
}

export function stockShortageText(shortages: StockShortage[], opts: { sudahTransfer?: boolean } = {}): string {
  const lines = shortages.map((s) =>
    s.stock <= 0
      ? `- ${s.name} size ${s.size}: HABIS.${s.ready.length ? ` Size yang masih ada: ${s.ready.join(', ')}.` : ' Tidak ada size lain yang masih ada.'}`
      : `- ${s.name} size ${s.size}: sisa ${s.stock}, diminta ${s.wanted}.`,
  );
  return `Stok tidak cukup:\n${lines.join('\n')}\nRekap/closing BELUM dibuat. Beri tahu customer apa adanya dan tawarkan size lain yang masih ada atau produk pengganti. Jangan menurut kalau customer memaksa size yang habis. Panggil cari_produk kalau perlu memastikan.${
    opts.sudahTransfer
      ? ' Customer SUDAH transfer: minta maaf singkat, tawarkan size lain atau pengembalian dana, lalu panggil teruskan_admin berisi barang, size diminta, stok, dan nominal transfer.'
      : ''
  }`;
}
