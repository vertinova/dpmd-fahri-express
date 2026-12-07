/**
 * Rute Kamera Publik — katalog kamera lalu lintas publik.
 * Melihat: superadmin + pengguna berizin "publik" (Akses Pengguna Smart CCTV).
 * Tambah/ubah/hapus: khusus superadmin.
 */

const express = require('express');
const router = express.Router();
const { auth, checkRole } = require('../middlewares/auth');
const { butuhCctv } = require('../middlewares/cctvAccess');
const ctrl = require('../controllers/kameraPublik.controller');

const superadmin = [auth, checkRole('superadmin')];
const pelihat = [auth, butuhCctv('publik')];

router.get('/', ...pelihat, ctrl.daftar);
router.post('/', ...superadmin, ctrl.buat);
router.get('/:id/cuplikan', ...pelihat, ctrl.cuplikan);
router.get('/:id', ...pelihat, ctrl.detail);
router.patch('/:id', ...superadmin, ctrl.ubah);
router.delete('/:id', ...superadmin, ctrl.hapus);

module.exports = router;
