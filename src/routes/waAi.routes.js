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
const pengaturan = require('../services/waAiPengaturan.service');
const { auth, checkRole } = require('../middlewares/auth');

// Hanya akun superadmin bernama di WA_AI_PENGELOLA (bawaan "borgxy"): isinya chat pribadi pemilik.
const hanyaPengelola = (req, res, next) => {
	const izin = String(process.env.WA_AI_PENGELOLA || 'borgxy').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
	if (!izin.includes(String(req.user?.name || '').trim().toLowerCase())) return res.status(403).json({ success: false, message: 'Khusus akun pengelola WhatsApp' });
	next();
};
const kelola = [auth, checkRole('superadmin'), hanyaPengelola];

const bungkus = (fn) => async (req, res) => {
	try {
		res.json({ success: true, data: await fn(req) });
	} catch (e) {
		res.status(e.status || 500).json({ success: false, message: e.message });
	}
};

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

router.get('/pengaturan', kelola, bungkus(async () => ({
	pengaturan: await pengaturan.ambilPengaturan(),
	persona_bawaan: pengaturan.PERSONA_BAWAAN,
	aturan_tetap: pengaturan.ATURAN_TETAP,
})));

router.put('/pengaturan', kelola, bungkus(async (req) => {
	const nilai = await pengaturan.simpanPengaturan(req.body || {}, req.user.id);
	logger.info(`WA AI: pengaturan disimpan oleh ${req.user.name} (mode ${nilai.mode})`);
	return nilai;
}));

router.get('/status', kelola, bungkus(async () => {
	let waha = null;
	let galatWaha = null;
	try {
		waha = await waAi.statusWaha();
	} catch (e) {
		galatWaha = e.message;
	}
	return {
		waha,
		galat_waha: galatWaha,
		webhook_token: Boolean(process.env.WA_AI_TOKEN),
		llm: Boolean(process.env.GEMA_LLM_URL),
		waha_url: Boolean(process.env.WAHA_URL),
	};
}));

router.get('/qr', kelola, bungkus(() => waAi.qrWaha()));

router.post('/restart', kelola, bungkus(async () => {
	await waAi.restartWaha();
	return { ok: true };
}));

router.get('/kontak', kelola, bungkus(() => waAi.daftarKontak()));

router.get('/jejak', kelola, bungkus(async () => waAi.jejakTerbaru()));

router.post('/uji', kelola, bungkus(async (req) => {
	const { pesan, persona } = req.body || {};
	if (typeof pesan !== 'string' || !pesan.trim()) throw Object.assign(new Error('pesan wajib diisi'), { status: 400 });
	if (persona !== undefined && (typeof persona !== 'string' || persona.length > 8000)) throw Object.assign(new Error('persona harus teks maksimal 8000 karakter'), { status: 400 });
	return waAi.ujiJawaban(pesan, persona);
}));

module.exports = router;
