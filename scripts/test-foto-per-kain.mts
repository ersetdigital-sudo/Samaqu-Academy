// Foto dan video dicari per series + warna + KAIN: B-01 dan C-01 tidak boleh saling menimpa atau tertukar.
import assert from "node:assert/strict";
import { buildAcademyPhotoMap, buildAcademyVideoMap, lookupMedia } from "../supabase/functions/_shared/wa/tools-core.mjs";

const baris = (series: string, colors: string, fabric: string, image: string, videoUrl = "") => ({
  data: { category: "Thobe", series, colors, fabric, image, videoUrl },
});
const c01 = baris("Imalah", "Superblack", "C-01", "foto-c01");
const b01 = baris("Imalah", "Superblack", "B-01", "foto-b01", "video-b01");

for (const rows of [[c01, b01], [b01, c01]]) {
  const foto = buildAcademyPhotoMap(rows);
  assert.equal(lookupMedia(foto, "Imalah", "Superblack", "B-01"), "foto-b01");
  assert.equal(lookupMedia(foto, "Imalah", "Superblack", "C-01"), "foto-c01");
  const video = buildAcademyVideoMap(rows);
  assert.equal(lookupMedia(video, "Imalah", "Superblack", "B-01"), "video-b01");
  assert.equal(lookupMedia(video, "Imalah", "Superblack", "C-01"), "");
}
// Hanya ada foto kain lain: tetap kosong.
assert.equal(lookupMedia(buildAcademyPhotoMap([c01]), "Imalah", "Superblack", "B-01"), "");
// Kain entri tidak diisi: tetap dipakai seperti sebelumnya.
assert.equal(lookupMedia(buildAcademyPhotoMap([baris("Karim", "Navy", "", "foto-navy")]), "Karim", "Navy", "B-01"), "foto-navy");
// Kain lain terbaca duluan, entri tanpa kain menyusul: entri tanpa kain tetap ketemu.
assert.equal(
  lookupMedia(buildAcademyPhotoMap([baris("Karim", "Navy", "C-01", "foto-c01"), baris("Karim", "Navy", "", "foto-navy")]), "Karim", "Navy", "B-01"),
  "foto-navy",
);
console.log("OK foto per kain");
