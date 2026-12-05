/**
 * Reverse-proxy HLS kamera publik Kota Bogor (restreamer BSW).
 *
 * Tujuan: browser membatasi ~6 koneksi per host (HTTP/1.1), sehingga puluhan
 * HLS dari restreamer.kotabogor.go.id tak bisa diputar serentak. Dengan
 * menyajikan ulang lewat origin aplikasi (yang di produksi dilayani nginx
 * HTTP/2, multiplex satu koneksi), batas itu hilang.
 *
 * Keamanan: ini proxy, jadi WAJIB allowlist ketat agar bukan open-proxy/SSRF.
 * Hanya GET, hanya host restreamer resmi, hanya berkas .m3u8/.ts, tanpa "..".
 */

const express = require('express');
const { Readable } = require('stream');
const { auth } = require('../middlewares/auth');
const router = express.Router();

// restreamer, restreamer2 … restreamer8 (BSW menambah host seiring jumlah kamera).
// Domain tetap .kotabogor.go.id, jadi pola ini tidak membuka SSRF.
const HOST_SAH = /^restreamer\d{0,2}$/;
const PATH_SAH = /^[A-Za-z0-9/_.-]+\.(m3u8|ts)$/;

// Wajib login: tanpa ini proxy jadi relay bandwidth terbuka, dan permintaannya
// (±1/dtk per stream) jatuh ke keranjang rate-limit IP kantor bersama.
router.get('/:host/*', auth, async (req, res) => {
	const host = req.params.host;
	const rest = req.params[0] || '';
	if (!HOST_SAH.test(host)) return res.status(400).json({ success: false, message: 'Host tidak diizinkan' });
	if (rest.includes('..') || !PATH_SAH.test(rest)) return res.status(400).json({ success: false, message: 'Path tidak valid' });

	let target = `https://${host}.kotabogor.go.id/memfs/${rest}`;
	const ses = req.query.session;
	if (typeof ses === 'string' && /^[A-Za-z0-9_-]+$/.test(ses)) target += `?session=${ses}`;

	// Putus ke hulu bila browser sudah pergi (segmen basi/ganti halaman), dan
	// jangan menunggu header hulu lebih dari 10 dtk (sumber BSW kadang macet).
	const ac = new AbortController();
	res.on('close', () => ac.abort());
	const batas = setTimeout(() => ac.abort(), 10000);
	try {
		const hulu = await fetch(target, { headers: { 'User-Agent': 'DPMD-CCTV-Proxy' }, signal: ac.signal });
		clearTimeout(batas);
		res.status(hulu.status);
		const ct = hulu.headers.get('content-type');
		if (ct) res.set('Content-Type', ct);
		res.set('Access-Control-Allow-Origin', '*');
		// m3u8 selalu segar; segmen .ts boleh di-cache sebentar.
		res.set('Cache-Control', rest.endsWith('.m3u8') ? 'no-cache' : 'public, max-age=10');
		if (!hulu.body) return res.end();
		return Readable.fromWeb(hulu.body).on('error', () => res.destroy()).pipe(res);
	} catch (err) {
		clearTimeout(batas);
		if (res.headersSent || res.destroyed) return undefined;
		return res.status(502).json({ success: false, message: 'Gagal mengambil stream' });
	}
});

module.exports = router;
