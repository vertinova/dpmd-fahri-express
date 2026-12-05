/**
 * Layanan Kamera Publik: CRUD katalog + validasi. Tanpa enkripsi/go2rtc/RTSP.
 */

const prisma = require('../config/prisma');

const PROTOKOL = ['iframe', 'hls', 'mjpeg', 'image'];

const teks = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * Validasi & normalisasi isi. `parsial` true untuk PATCH (hanya field yang dikirim).
 * Mengembalikan { data } atau { galat }.
 */
function siapkan(body = {}, parsial = false) {
  const data = {};
  const ada = (k) => body[k] !== undefined;

  for (const k of ['nama', 'provinsi', 'url', 'sumber_nama']) {
    if (parsial && !ada(k)) continue;
    const v = teks(body[k]);
    if (!v) return { galat: `${k} wajib diisi` };
    data[k] = v;
  }
  for (const k of ['kota', 'sumber_url']) {
    if (ada(k)) data[k] = teks(body[k]) || null;
  }
  if (!parsial || ada('protokol')) {
    if (!PROTOKOL.includes(body.protokol)) return { galat: `protokol harus salah satu dari: ${PROTOKOL.join(', ')}` };
    data.protokol = body.protokol;
  }
  for (const [k, min, max] of [['lat', -11, 6], ['lng', 95, 141]]) {
    if (parsial && !ada(k)) continue;
    const n = body[k] === '' || body[k] === null ? NaN : Number(body[k]);
    if (!Number.isFinite(n) || n < min || n > max) return { galat: `${k} harus angka antara ${min} dan ${max} (wilayah Indonesia)` };
    data[k] = n;
  }
  if (ada('aktif')) data.aktif = Boolean(body.aktif);
  return { data };
}

const daftar = () =>
  prisma.kamera_publik.findMany({ orderBy: [{ provinsi: 'asc' }, { kota: 'asc' }, { nama: 'asc' }] });
const detail = (id) => prisma.kamera_publik.findUnique({ where: { id: BigInt(id) } });
const buat = (data, userId) => prisma.kamera_publik.create({ data: { ...data, created_by: userId ?? null } });
const ubah = (id, data) =>
  prisma.kamera_publik.update({ where: { id: BigInt(id) }, data: { ...data, updated_at: new Date() } });
const hapus = (id) => prisma.kamera_publik.delete({ where: { id: BigInt(id) } });

module.exports = { PROTOKOL, siapkan, daftar, detail, buat, ubah, hapus };
