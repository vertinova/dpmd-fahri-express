/**
 * Webhook WAHA untuk balasan AI WhatsApp. Base path: /api/wa-ai
 *
 * Tanpa JWT (WAHA bukan pengguna), tapi dijaga token bersama di header
 * `x-wa-token` (env WA_AI_TOKEN). Token kosong = endpoint mati (404).
 */

const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const waAi = require('../services/waAi.service');

const tokenSama = (diberi) => {
	const a = Buffer.from(String(diberi || ''));
	const b = Buffer.from(process.env.WA_AI_TOKEN);
	return a.length === b.length && crypto.timingSafeEqual(a, b);
};

router.post('/webhook', (req, res) => {
	if (!process.env.WA_AI_TOKEN) return res.status(404).json({ success: false, message: 'Not found' });
	if (!tokenSama(req.headers['x-wa-token'])) return res.status(401).json({ success: false, message: 'Token tidak valid' });

	// Balas WAHA dulu; pemrosesan (jeda bermenit-menit) berjalan di latar.
	res.json({ success: true });
	waAi.terima(req.body).catch((e) => logger.error('WA AI: gagal memproses webhook:', e.message));
});

module.exports = router;
