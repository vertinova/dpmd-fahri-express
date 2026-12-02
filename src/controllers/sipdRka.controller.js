const logger = require('../utils/logger');
const svc = require('../services/sipdRka.service');

// Bungkus handler: GalatSipd dibalas sesuai statusnya, galat lain 500.
const bungkus = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (e) {
    if (e instanceof svc.GalatSipd) return res.status(e.status).json({ success: false, message: e.message });
    logger.error('Error memproses data SIPD:', e);
    res.status(500).json({ success: false, message: 'Gagal memproses data SIPD' });
  }
};

const ringkasan = bungkus((req) => svc.ringkasan(req.query.tahun));
const rincian = bungkus((req) => svc.rincian(req.query.tahun, req.params.idSubBl));
const simpanDaftar = bungkus((req) => svc.simpanDaftar(req.body, req.user.id));
const simpanRka = bungkus((req) =>
  svc.simpanRka({ tahun: req.body?.tahun, idSubBl: req.params.idSubBl, html: req.body?.html }, req.user.id));
const daftarPeta = bungkus(() => svc.daftarPeta());
const ubahPeta = bungkus((req) => svc.ubahPeta(req.body || {}, req.user.id));

module.exports = { ringkasan, rincian, simpanDaftar, simpanRka, daftarPeta, ubahPeta };
