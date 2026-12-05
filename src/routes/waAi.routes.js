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
const akunWa = require('../services/waAiAkun.service');
const ujiMutu = require('../services/waAiUjiMutu.service');
const belajar = require('../services/waAiBelajar.service');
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
	const lama = await pengaturan.ambilPengaturan();
	const nilai = await pengaturan.simpanPengaturan(req.body || {}, req.user.id);
	logger.info(`WA AI: pengaturan disimpan oleh ${req.user.name} (mode ${nilai.mode})`);
	// Profil gaya & sakelar belajar ikut membentuk jawaban, jadi perubahannya juga diuji ulang.
	const berubah = nilai.persona !== lama.persona ? 'persona'
		: nilai.gaya !== (lama.gaya || '') || JSON.stringify(nilai.belajar) !== JSON.stringify(lama.belajar) ? 'belajar dari riwayat' : null;
	if (berubah) ujiMutu.jalankan(nilai.persona, `${berubah} diubah ${req.user.name}`);
	return nilai;
}));

// Belajar dari riwayat chat: indeks contoh (dibangun tiap malam / tombol), draf profil gaya, coba cari contoh.
router.get('/belajar', kelola, bungkus(() => belajar.statusBelajar()));
router.post('/belajar/indeks', kelola, bungkus(async (req) => {
	logger.info(`WA AI: indeks contoh diperbarui manual oleh ${req.user.name}`);
	belajar.bangunIndeks().catch((e) => logger.warn(`WA AI: indeks contoh gagal: ${e.message}`));
	return { status: 'berjalan' };
}));
router.post('/belajar/gaya', kelola, bungkus(() => belajar.mulaiSusunGaya()));
router.post('/belajar/cari', kelola, bungkus(async (req) => {
	const { pesan } = req.body || {};
	if (typeof pesan !== 'string' || !pesan.trim() || pesan.length > 1000) throw Object.assign(new Error('pesan wajib diisi (maks 1000 karakter)'), { status: 400 });
	return belajar.cariContoh(pesan);
}));

// Uji mutu: pesan contoh dijalankan ulang otomatis tiap persona berubah, atau dari tombol di halaman.
router.get('/uji-mutu', kelola, bungkus(async () => {
	const tambahan = await ujiMutu.kasusTambahan();
	return { jumlah_kasus: ujiMutu.KASUS.length + tambahan.length, kasus_tambahan: tambahan, hasil: await ujiMutu.hasilTerakhir() };
}));
// Kasus tambahan dibuat dari jejak (jawaban AI yang keliru) agar ikut diuji tiap persona berubah.
router.post('/uji-mutu/kasus', kelola, bungkus((req) => ujiMutu.tambahKasus(req.body || {}, req.user.name)));
router.delete('/uji-mutu/kasus/:id', kelola, bungkus(async (req) => {
	await ujiMutu.hapusKasus(String(req.params.id));
	return { ok: true };
}));
router.post('/uji-mutu', kelola, bungkus(async (req) => ujiMutu.jalankan((await pengaturan.ambilPengaturan()).persona, `dijalankan ${req.user.name}`)));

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
		// DB bermasalah jangan sampai menyembunyikan status sesi WAHA.
		...(await waAi.ringkasan().catch(() => ({}))),
	};
}));

// Permintaan reset sandi yang dicatat AI; sandi hanya berubah lewat "setujui" di sini.
const idPermintaan = (req) => {
	if (!/^\d{1,18}$/.test(String(req.params.id))) throw Object.assign(new Error('id tidak valid'), { status: 400 });
	return req.params.id;
};
router.get('/permintaan', kelola, bungkus(() => akunWa.daftarPermintaan()));
router.get('/tak-terjawab', kelola, bungkus(() => akunWa.daftarTakTerjawab()));
router.post('/tak-terjawab/:id/selesai', kelola, bungkus((req) => akunWa.selesaiTakTerjawab(req.params.id)));
router.get('/permintaan/:id/kandidat', kelola, bungkus((req) => akunWa.kandidat(idPermintaan(req))));
router.post('/permintaan/:id/setujui', kelola, bungkus(async (req) => {
	const hasil = await akunWa.setujui(idPermintaan(req), req.body?.akun_id, req.user, waAi);
	logger.info(`WA AI: permintaan reset sandi #${req.params.id} disetujui oleh ${req.user.name} (${hasil.status})`);
	return hasil;
}));
router.post('/permintaan/:id/tolak', kelola, bungkus((req) => akunWa.tolak(idPermintaan(req), req.user, waAi)));

// Sama dengan perintah "AI on/off [N jam|menit]" dari chat ke nomor sendiri.
router.put('/paksa', kelola, bungkus(async (req) => {
	const { status, menit } = req.body || {};
	if (!['on', 'off'].includes(status)) throw Object.assign(new Error('status harus on atau off'), { status: 400 });
	if (menit != null && (!Number.isInteger(menit) || menit < 1 || menit > 10080)) throw Object.assign(new Error('menit harus 1–10080'), { status: 400 });
	const nilai = await waAi.aturPaksa(status, menit ? menit * 60000 : null);
	logger.info(`WA AI: ${waAi.ringkasPaksa(nilai)} (oleh ${req.user.name})`);
	return nilai;
}));

router.get('/qr', kelola, bungkus(() => waAi.qrWaha()));

router.post('/restart', kelola, bungkus(async () => {
	await waAi.restartWaha();
	return { ok: true };
}));

router.get('/kontak', kelola, bungkus(() => waAi.daftarKontak()));

router.get('/jejak', kelola, bungkus(async () => waAi.jejakTerbaru()));

router.post('/chat/:chatId/lanjutkan', kelola, bungkus(async (req) => {
	const { chatId } = req.params;
	if (!/^[0-9]{5,20}@(c\.us|lid)$/.test(chatId)) throw Object.assign(new Error('chatId tidak valid'), { status: 400 });
	const hasil = await waAi.lanjutkanAi(chatId);
	logger.info(`WA AI: ${chatId} dilanjutkan AI oleh ${req.user.name} (${hasil.antre} pesan)`);
	return hasil;
}));

router.post('/uji', kelola, bungkus(async (req) => {
	const { pesan, persona, gaya, belajar: bel } = req.body || {};
	if (typeof pesan !== 'string' || !pesan.trim()) throw Object.assign(new Error('pesan wajib diisi'), { status: 400 });
	if (persona !== undefined && (typeof persona !== 'string' || persona.length > 8000)) throw Object.assign(new Error('persona harus teks maksimal 8000 karakter'), { status: 400 });
	if (gaya !== undefined && (typeof gaya !== 'string' || gaya.length > 2000)) throw Object.assign(new Error('gaya harus teks maksimal 2000 karakter'), { status: 400 });
	const sakelar = bel && typeof bel === 'object' ? Object.fromEntries(['gaya', 'contoh'].filter((k) => typeof bel[k] === 'boolean').map((k) => [k, bel[k]])) : undefined;
	return waAi.ujiJawaban(pesan, persona, { gaya, belajar: sakelar });
}));

module.exports = router;
