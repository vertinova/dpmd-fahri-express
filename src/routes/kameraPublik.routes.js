/**
 * Rute Kamera Publik — katalog kamera lalu lintas publik, khusus superadmin.
 */

const express = require('express');
const router = express.Router();
const { auth, checkRole } = require('../middlewares/auth');
const ctrl = require('../controllers/kameraPublik.controller');

const superadmin = [auth, checkRole('superadmin')];

router.get('/', ...superadmin, ctrl.daftar);
router.post('/', ...superadmin, ctrl.buat);
router.get('/:id/cuplikan', ...superadmin, ctrl.cuplikan);
router.get('/:id', ...superadmin, ctrl.detail);
router.patch('/:id', ...superadmin, ctrl.ubah);
router.delete('/:id', ...superadmin, ctrl.hapus);

module.exports = router;
