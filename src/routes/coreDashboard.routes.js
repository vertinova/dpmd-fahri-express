const express = require('express');
const router = express.Router();
const c = require('../controllers/coreDashboard.controller');
const { auth, checkRole } = require('../middlewares/auth');
const { PERAN_PELIHAT_CORE } = require('../config/peranDpmd');

// Ringkasan & rapor wilayah: seluruh staf internal DPMD
router.use(auth, checkRole(PERAN_PELIHAT_CORE));

router.get('/ringkasan', c.getRingkasan);
router.get('/wilayah', c.getWilayah);
router.get('/rapor/kecamatan/:id', c.getRaporKecamatan);
router.get('/rapor/desa/:id', c.getRaporDesa);

module.exports = router;
