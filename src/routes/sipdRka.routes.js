/**
 * Data RKA SIPD Penganggaran. Ditulis ekstensi Chrome memakai token akun pegawai,
 * dibaca halaman Core Dashboard per bidang. Mengubah peta bidang dibatasi pimpinan.
 */
const express = require('express');
const router = express.Router();
const c = require('../controllers/sipdRka.controller');
const { auth, checkRole } = require('../middlewares/auth');
const { PERAN_INTERNAL_DPMD } = require('../config/peranDpmd');

router.use(auth);
// Sekda sengaja tidak ikut (RKA SIPD disembunyikan & diblok untuk sekda).
router.use(checkRole(...PERAN_INTERNAL_DPMD));

router.get('/ringkasan', c.ringkasan);
router.get('/rka/:idSubBl', c.rincian);
router.post('/sub-kegiatan', c.simpanDaftar);
router.post('/rka/:idSubBl', c.simpanRka);
router.get('/peta', c.daftarPeta);
router.put('/peta', checkRole('superadmin', 'kepala_dinas', 'sekretaris_dinas'), c.ubahPeta);

module.exports = router;
