const logger = require('../utils/logger');
const { kueri } = require('../config/sqlMentah');

const SQL_SIMPAN = `INSERT INTO "absensi_ditolak" ("user_id","kelompok","jenis","tanggal","status_http","kode","alasan","latitude","longitude","akurasi","jarak","radius","titik")
SELECT ?, ?, ?, (now() AT TIME ZONE 'Asia/Jakarta')::date, ?, ?, ?, ?, ?, ?, ?, ?, ?
WHERE (SELECT COUNT(*) FROM "absensi_ditolak" WHERE "user_id" = ? AND "tanggal" = (now() AT TIME ZONE 'Asia/Jakarta')::date) < 30`;

// Angka dalam rentang, selain itu null.
const angka = (v, min, maks) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) && n >= min && n <= maks ? n : null;
};

/**
 * Mencatat penolakan (400/403 success:false) clock-in/clock-out ke absensi_ditolak.
 * Respons dikirim dulu; penyimpanan fire-and-forget, maksimal 30 baris per user per hari.
 */
const catatAbsenDitolak = (jenis) => (req, res, next) => {
  const jsonAsli = res.json.bind(res);
  res.json = (body) => {
    const hasil = jsonAsli(body);
    const status = res.statusCode;
    const pesan = String(body?.message || '');
    if ((status === 400 || status === 403) && body && body.success === false && req.user?.id
      && !pesan.startsWith('Anda sudah melakukan absen')) {
      setImmediate(() => {
        const info = res.locals?.absenDitolak || {};
        const uid = String(req.user.id);
        kueri(SQL_SIMPAN, [
          uid, req.kelompokAbsensi || 'pegawai', jenis, status,
          body.code ? String(body.code).slice(0, 40) : null, pesan.slice(0, 500),
          angka(req.body?.latitude, -90, 90), angka(req.body?.longitude, -180, 180),
          angka(req.body?.akurasi, 0, 100000),
          angka(info.jarak, 0, Infinity), angka(info.radius, 0, Infinity),
          info.titik ? String(info.titik).slice(0, 150) : null,
          uid,
        ]).catch((e) => logger.warn('[Absensi] Gagal mencatat absen ditolak:', e?.message || e));
      });
    }
    return hasil;
  };
  next();
};

module.exports = { catatAbsenDitolak };
