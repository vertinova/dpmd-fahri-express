const express = require('express');
const router = express.Router();
const controller = require('../controllers/pemdes-profil-desa.controller');
const { auth, checkRole } = require('../middlewares/auth');
const { PERAN_PELIHAT_CORE } = require('../config/peranDpmd');

router.use(auth);
router.use(checkRole(PERAN_PELIHAT_CORE));

router.get('/', controller.getAllProfilDesa);
router.get('/stats', controller.getStats);
router.get('/:desaId', controller.getProfilDesaDetail);

module.exports = router;