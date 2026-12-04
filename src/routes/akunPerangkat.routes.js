const express = require('express');
const router = express.Router();
const controller = require('../controllers/akunPerangkat.controller');
const { auth, checkRole } = require('../middlewares/auth');

// 'pemerintahan_desa' = pseudo-role bidang: lolos untuk akun ber-bidang_id 6 (lihat BIDANG_ROLE_MAP di auth.js).
router.use(auth, checkRole(['pemerintahan_desa', 'superadmin', 'sekretaris_dinas']));

router.get('/', controller.daftar);
router.post('/:userId/reset', controller.reset);
router.patch('/:userId/status', controller.ubahStatus);

module.exports = router;
