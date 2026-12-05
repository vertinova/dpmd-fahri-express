/**
 * Controller Kamera Publik (khusus superadmin). Logika ada di kameraPublik.service.js.
 */

const logger = require('../utils/logger');
const svc = require('../services/kameraPublik.service');

const kosong = (res) => res.status(404).json({ success: false, message: 'Data tidak ditemukan' });
const gagal = (res, err, pesan = 'Terjadi kesalahan pada server') => {
  logger.error(`[KameraPublik] ${pesan}:`, err.message);
  return res.status(500).json({ success: false, message: pesan });
};
// id bukan angka → 404 (hindari BigInt() melempar)
const idSah = (v) => /^\d+$/.test(String(v));

const daftar = async (req, res) => {
  try {
    return res.json({ success: true, data: await svc.daftar() });
  } catch (err) {
    return gagal(res, err, 'Gagal memuat kamera publik');
  }
};

const buat = async (req, res) => {
  const { data, galat } = svc.siapkan(req.body);
  if (galat) return res.status(400).json({ success: false, message: galat });
  try {
    const baris = await svc.buat(data, req.user?.id);
    return res.status(201).json({ success: true, data: baris });
  } catch (err) {
    return gagal(res, err, 'Gagal menyimpan kamera publik');
  }
};

const detail = async (req, res) => {
  if (!idSah(req.params.id)) return kosong(res);
  try {
    const baris = await svc.detail(req.params.id);
    return baris ? res.json({ success: true, data: baris }) : kosong(res);
  } catch (err) {
    return gagal(res, err);
  }
};

const ubah = async (req, res) => {
  if (!idSah(req.params.id)) return kosong(res);
  const { data, galat } = svc.siapkan(req.body, true);
  if (galat) return res.status(400).json({ success: false, message: galat });
  try {
    if (!(await svc.detail(req.params.id))) return kosong(res);
    const baris = await svc.ubah(req.params.id, data);
    svc.lupakanCuplikan(req.params.id);
    return res.json({ success: true, data: baris });
  } catch (err) {
    return gagal(res, err, 'Gagal mengubah kamera publik');
  }
};

const hapus = async (req, res) => {
  if (!idSah(req.params.id)) return kosong(res);
  try {
    if (!(await svc.detail(req.params.id))) return kosong(res);
    await svc.hapus(req.params.id);
    svc.lupakanCuplikan(req.params.id);
    return res.json({ success: true, message: 'Kamera publik dihapus' });
  } catch (err) {
    return gagal(res, err, 'Gagal menghapus kamera publik');
  }
};

const cuplikan = async (req, res) => {
  if (!idSah(req.params.id)) return kosong(res);
  try {
    const { buf, waktu } = await svc.cuplikan(req.params.id);
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'private, max-age=30');
    // Umur (bukan jam absolut) supaya selisih jam PC pengguna tidak berpengaruh.
    res.set('X-Cuplikan-Umur', String(Math.max(0, Date.now() - waktu)));
    res.set('Access-Control-Expose-Headers', 'X-Cuplikan-Umur');
    return res.send(buf);
  } catch (err) {
    if (err.kode === 404) return kosong(res);
    if (err.kode === 422) return res.status(422).json({ success: false, message: err.message });
    // 502 = sumber kamera bermasalah (bukan server kita); tidak perlu log error per kartu.
    return res.status(502).json({ success: false, message: 'Sumber kamera tidak merespons' });
  }
};

module.exports = { daftar, buat, detail, ubah, hapus, cuplikan };
