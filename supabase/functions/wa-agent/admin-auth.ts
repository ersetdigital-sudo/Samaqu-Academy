/**
 * Kunci server-ke-server dari panel admin SAMAQU (sama dengan yang dipakai `wa-admin`). Kosong/pendek = jalur mati.
 * Murni supaya bisa diuji: npx tsx scripts/test-admin-closing.mts
 */
export function adminDariProxy(headers: Headers, secret: string): string | null {
  const given = headers.get('x-samaqu-proxy') || '';
  if (!secret || secret.length < 24 || given.length !== secret.length) return null;
  let beda = 0;
  for (let i = 0; i < secret.length; i++) beda |= secret.charCodeAt(i) ^ given.charCodeAt(i);
  if (beda !== 0) return null;
  return (headers.get('x-samaqu-admin') || '').trim().slice(0, 200) || null;
}
