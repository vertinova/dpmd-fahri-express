/**
 * Kerja Sama Desa — rute sisi DPMD (Bidang SPKED).
 * Base path: /api/dpmd/kerjasama-desa
 *
 * HANYA BACA. Tidak ada POST/PUT/DELETE di sini, dan itu bukan kebetulan yang
 * menunggu dilengkapi: yang disepakati adalah DPMD memantau, bukan memverifikasi.
 * Menambah rute tulis di berkas ini berarti mengubah kesepakatan itu, bukan
 * sekadar menambah fitur.
 */

const express = require('express');
const multer = require('multer');
const router = express.Router();
const controller = require('../controllers/kerjasamaDesaMonitoring.controller');
const { auth, checkRole } = require('../middlewares/auth');
const { PERAN_PEMANTAU_SPKED } = require('../config/peranDpmd');

// Staf DPMD + Tenaga Ahli. Yang terakhir hanya membaca — dan karena seluruh
// berkas ini memang hanya baca, tidak ada yang perlu dibatasi lebih jauh.
router.use(auth, checkRole(PERAN_PEMANTAU_SPKED));

// Bahan penyaring: katalog bidang/jenis, daftar kecamatan, tahun yang ada datanya.
router.get('/meta', controller.meta);

// Empat angka kepala + sebaran bidang + peringkat kecamatan.
router.get('/statistik', controller.statistik);

// Isi kartu "Cakupan Perdes Desa" saat diklik.
router.get('/desa-belum-legalitas', controller.desaBelumLegalitas);

// Tabel monitoring transaksi.
router.get('/', controller.daftar);

// Unduh ZIP (Excel + dokumen). POST hanya karena membawa Excel buatan peramban;
// tidak ada data yang ditulis, jadi kesepakatan "hanya baca" di atas tetap berlaku.
const terimaExcel = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
router.post('/zip', terimaExcel.single('excel'), controller.unduhZip);

module.exports = router;
