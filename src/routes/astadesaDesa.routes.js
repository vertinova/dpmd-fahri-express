/**
 * Hasil kuesioner Asta Desa untuk operator desa. Base path: /api/desa/asta-desa
 *
 * Terpisah dari astadesa.routes.js karena rute di sana memuat data warga
 * se-kabupaten. Di sini desanya selalu dari akun yang login, dan isinya hanya
 * hitungan, ditambah daftar keluarga yang nama dan NIK-nya sudah berbintang.
 */

const express = require('express');
const router = express.Router();
const controller = require('../controllers/astadesa.controller');
const { auth, checkRole } = require('../middlewares/auth');
const { requireDesaPermission } = require('../middlewares/desaPermission');

router.use(auth, checkRole('desa'), requireDesaPermission('asta-desa'));
router.get('/', controller.getHasilDesa);
router.get('/keluarga', controller.getKeluargaDesa);

module.exports = router;
