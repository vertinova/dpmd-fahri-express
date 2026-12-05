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
const router = express.Router();

const HOST_SAH = new Set(['restreamer', 'restreamer2']);
const PATH_SAH = /^[A-Za-z0-9/_.-]+\.(m3u8|ts)$/;

router.get('/:host/*', async (req, res) => {
	const host = req.params.host;
	const rest = req.params[0] || '';
	if (!HOST_SAH.has(host)) return res.status(400).json({ success: false, message: 'Host tidak diizinkan' });
	if (rest.includes('..') || !PATH_SAH.test(rest)) return res.status(400).json({ success: false, message: 'Path tidak valid' });

	let target = `https://${host}.kotabogor.go.id/memfs/${rest}`;
	const ses = req.query.session;
	if (typeof ses === 'string' && /^[A-Za-z0-9_-]+$/.test(ses)) target += `?session=${ses}`;

	try {
		const hulu = await fetch(target, { headers: { 'User-Agent': 'DPMD-CCTV-Proxy' } });
		res.status(hulu.status);
		const ct = hulu.headers.get('content-type');
		if (ct) res.set('Content-Type', ct);
		res.set('Access-Control-Allow-Origin', '*');
		// m3u8 selalu segar; segmen .ts boleh di-cache sebentar.
		res.set('Cache-Control', rest.endsWith('.m3u8') ? 'no-cache' : 'public, max-age=10');
		if (!hulu.body) return res.end();
		return Readable.fromWeb(hulu.body).pipe(res);
	} catch (err) {
		return res.status(502).json({ success: false, message: 'Gagal mengambil stream' });
	}
});

module.exports = router;
