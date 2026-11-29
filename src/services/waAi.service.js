/**
 * Balasan otomatis WhatsApp kantor DPMD (lewat WAHA) oleh LLM lokal Gema.
 *
 * Hanya membalas bila pemilik belum membalas dalam N menit. Mode, sasaran, daftar
 * pengecualian, dan persona diambil dari database (waAiPengaturan.service).
 * Serba aman-gagal: ragu = diam.
 *
 * Env WAHA_* dan GEMA_LLM_* dibaca saat dipanggil agar tes bisa mengubahnya.
 */

const logger = require('../utils/logger');
const { ambilPengaturan, ATURAN_TETAP } = require('./waAiPengaturan.service');

const MAKS_RIWAYAT = 10;
const MAKS_ANTRE = 10;
const MAKS_PANJANG_PESAN = 1000;
const MAKS_JEJAK = 200;
const JAM = 3600 * 1000;

// shortcut: state di memori — restart pm2 menghapus antrean & masa diam; pindah ke tabel bila itu jadi masalah.
const chat = new Map();

const ambil = (chatId) => {
	let s = chat.get(chatId);
	if (!s) {
		s = { antre: [], timer: null, diamSampai: 0, riwayat: [], balasan: [], kontak: null, terakhir: Date.now() };
		chat.set(chatId, s);
	}
	return s;
};

const session = () => process.env.WAHA_SESSION || 'default';

const waha = (path, body) => fetch(`${process.env.WAHA_URL}${path}`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json', 'X-Api-Key': process.env.WAHA_API_KEY || '' },
	body: JSON.stringify(body),
	signal: AbortSignal.timeout(15000),
});

const wahaGet = async (path) => {
	const r = await fetch(`${process.env.WAHA_URL}${path}`, {
		headers: { 'X-Api-Key': process.env.WAHA_API_KEY || '' },
		signal: AbortSignal.timeout(15000),
	});
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	return r.json();
};

// Jejak aktivitas terakhir di memori (hilang saat restart), untuk halaman pengelola.
const jejak = [];

const catat = (jenis, chatId, { nama, teks, alasan } = {}) => {
	jejak.push({
		waktu: new Date().toISOString(),
		jenis,
		chatId,
		nama: nama || null,
		teks: teks ? String(teks).slice(0, 200) : null,
		alasan: alasan || null,
	});
	if (jejak.length > MAKS_JEJAK) jejak.shift();
};

const jejakTerbaru = () => [...jejak].reverse();

// { pn, tersimpan, nama } bila pasti, null bila tidak tahu (error/respons aneh) — null tidak di-cache.
// Mesin GOWS tidak mengisi isMyContact: penandanya `name` (nama di buku kontak HP). Kontak @lid
// tidak pernah ber-name walau milik keluarga, jadi dipetakan ke nomor HP dulu; gagal dipetakan = diam.
const infoKontak = async (chatId) => {
	const s = ambil(chatId);
	const now = Date.now();
	if (s.kontak && s.kontak.sampai > now) return s.kontak.nilai;
	try {
		let id = chatId;
		if (id.endsWith('@lid')) {
			id = (await wahaGet(`/api/${session()}/lids/${encodeURIComponent(id)}`))?.pn;
			if (!id) return null;
		}
		const json = await wahaGet(`/api/contacts?contactId=${encodeURIComponent(id)}&session=${session()}`);
		if (typeof json?.id !== 'string') return null;
		const tersimpan = typeof json.isMyContact === 'boolean' ? json.isMyContact : Boolean(String(json.name || '').trim());
		const nama = String(json.name || json.pushname || '').trim() || null;
		const nilai = { pn: String(id).split('@')[0], tersimpan, nama };
		s.kontak = { nilai, sampai: now + JAM };
		return nilai;
	} catch (e) {
		logger.warn(`WA AI: gagal memeriksa kontak ${chatId}: ${e.message}`);
		return null;
	}
};

const tanyaLLM = async (riwayat, persona) => {
	const url = process.env.GEMA_LLM_URL;
	if (!url) throw new Error('GEMA_LLM_URL belum diisi');
	const headers = { 'Content-Type': 'application/json' };
	if (process.env.GEMA_LLM_KEY) headers.Authorization = `Bearer ${process.env.GEMA_LLM_KEY}`;
	const r = await fetch(`${url.replace(/\/$/, '')}/chat/completions`, {
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: process.env.GEMA_LLM_MODEL || 'gemma-4-26b-a4b',
			messages: [{ role: 'system', content: `${ATURAN_TETAP}

${persona}` }, ...riwayat],
			temperature: 0.3,
			max_tokens: 300,
			stream: false,
			chat_template_kwargs: { enable_thinking: false },
		}),
		signal: AbortSignal.timeout(90000),
	});
	if (!r.ok) throw new Error(`LLM HTTP ${r.status}`);
	const json = await r.json();
	const isi = json.choices?.[0]?.message?.content?.trim();
	if (!isi) throw new Error('LLM mengembalikan jawaban kosong');
	return isi;
};

const kirimBalasan = async (chatId, s) => {
	if (!s.antre.length || Date.now() < s.diamSampai) return;
	const cfg = await ambilPengaturan();
	const nama = s.kontak?.nilai?.nama;

	s.balasan = s.balasan.filter((t) => Date.now() - t < JAM);
	if (s.balasan.length >= cfg.maks_per_jam) {
		s.antre = [];
		catat('diabaikan', chatId, { nama, alasan: 'batas balasan per jam' });
		logger.warn(`WA AI: chat ${chatId} melewati batas ${cfg.maks_per_jam} balasan/jam, diabaikan`);
		return;
	}

	// Templat chat Gemma menolak dua pesan user beruntun (sisa kiriman yang gagal/disela petugas): gabungkan.
	const akhir = s.riwayat[s.riwayat.length - 1];
	if (akhir?.role === 'user') akhir.content += `\n${s.antre.join('\n')}`;
	else s.riwayat.push({ role: 'user', content: s.antre.join('\n') });
	s.antre = [];

	let jawaban;
	let cadangan = false;
	try {
		jawaban = await tanyaLLM(s.riwayat, cfg.persona);
	} catch (e) {
		if (!cfg.balasan_cadangan) {
			catat('gagal', chatId, { nama, alasan: e.message });
			logger.warn(`WA AI: LLM gagal (${e.message}), tanpa balasan cadangan`);
			return;
		}
		logger.warn(`WA AI: LLM gagal (${e.message}), memakai balasan cadangan`);
		jawaban = cfg.balasan_cadangan;
		cadangan = true;
	}

	if (/\[DIAM\]/i.test(jawaban)) {
		catat('diam_ai', chatId, { nama });
		return;
	}

	// Petugas membalas selama LLM berpikir.
	if (Date.now() < s.diamSampai) return;

	const body = { session: session(), chatId };
	for (const path of ['/api/sendSeen', '/api/startTyping']) {
		try { await waha(path, body); } catch { /* abaikan */ }
	}
	await new Promise((r) => setTimeout(r, 3000 + Math.random() * 5000));
	try { await waha('/api/stopTyping', body); } catch { /* abaikan */ }
	if (Date.now() < s.diamSampai) return; // petugas membalas saat "mengetik"
	const r = await waha('/api/sendText', { ...body, text: jawaban });
	if (!r.ok) throw new Error(`sendText HTTP ${r.status}`);

	catat('dibalas', chatId, { nama, teks: jawaban, alasan: cadangan ? 'cadangan' : null });
	s.riwayat.push({ role: 'assistant', content: jawaban });
	s.riwayat = s.riwayat.slice(-MAKS_RIWAYAT);
	if (s.riwayat[0]?.role !== 'user') s.riwayat.shift();
	s.balasan.push(Date.now());
};

const balas = async (chatId) => {
	const s = ambil(chatId);
	s.timer = null;
	// LLM di CPU bisa >1 menit: jangan biarkan dua balasan berjalan bersamaan (dobel kirim, riwayat rusak).
	if (s.sibuk) return jadwalkan(chatId, 1);
	s.sibuk = true;
	try {
		await kirimBalasan(chatId, s);
	} finally {
		s.sibuk = false;
	}
};

const jadwalkan = (chatId, menit) => {
	const s = ambil(chatId);
	clearTimeout(s.timer);
	s.timer = setTimeout(() => balas(chatId).catch((e) => {
		catat('gagal', chatId, { alasan: e.message });
		logger.error(`WA AI: gagal membalas ${chatId}:`, e.message);
	}), menit * 60000);
	s.timer.unref?.();
};

const terima = async (body) => {
	const cfg = await ambilPengaturan();
	if (cfg.mode !== 'uji' && cfg.mode !== 'aktif') return;
	if (body?.event !== 'message.any' || !body.payload) return;
	const p = body.payload;
	const now = Date.now();

	if (chat.size > 500) {
		for (const [k, v] of chat) {
			if (!v.timer && now - v.terakhir > 24 * JAM) chat.delete(k);
		}
	}

	const chatId = p.fromMe ? p.to : p.from;
	if (typeof chatId !== 'string' || !(chatId.endsWith('@c.us') || chatId.endsWith('@lid'))) return;
	const s = ambil(chatId);

	if (p.fromMe) {
		if (p.source === 'api') return; // balasan bot sendiri
		// Pemilik mengetik dari HP: diam dulu.
		s.diamSampai = now + cfg.diam_jam * JAM;
		clearTimeout(s.timer);
		s.timer = null;
		s.antre = [];
		catat('pemilik_membalas', chatId);
		return;
	}

	if (now < s.diamSampai) return catat('diabaikan', chatId, { alasan: 'pemilik baru membalas' });

	let info = null;
	if (cfg.mode === 'uji') {
		const nomor = chatId.split('@')[0];
		if (!cfg.nomor_uji.includes(nomor)) return catat('diabaikan', chatId, { alasan: 'mode uji' });
	} else {
		info = await infoKontak(chatId);
		if (!info) return catat('diabaikan', chatId, { alasan: 'kontak tidak bisa diperiksa' });
		if (cfg.kecuali.includes(info.pn)) return catat('diabaikan', chatId, { nama: info.nama, alasan: 'dikecualikan' });
		if (cfg.sasaran === 'asing' && info.tersimpan) return catat('diabaikan', chatId, { nama: info.nama, alasan: 'kontak tersimpan' });
	}

	let teks = String(p.body || '').trim().slice(0, MAKS_PANJANG_PESAN);
	if (!teks && p.hasMedia) teks = '[mengirim lampiran tanpa teks]';
	if (!teks) return;

	s.antre.push(teks);
	if (s.antre.length > MAKS_ANTRE) s.antre.shift();
	s.terakhir = now;
	catat('masuk', chatId, { nama: info?.nama, teks });
	// Percakapan yang sudah dijawab AI (30 menit terakhir) tidak perlu menunggu pemilik lagi.
	const lanjut = s.balasan.some((t) => now - t < 30 * 60000);
	jadwalkan(chatId, lanjut ? cfg.jeda_lanjut_menit : cfg.jeda_menit);
};

// --- Untuk halaman pengelola ---

const statusWaha = async () => {
	const json = await wahaGet(`/api/sessions/${session()}`);
	return { status: json.status, me: json.me || null, engine: json.engine?.engine || null };
};

const qrWaha = async () => {
	const r = await fetch(`${process.env.WAHA_URL}/api/${session()}/auth/qr?format=image`, {
		headers: { 'X-Api-Key': process.env.WAHA_API_KEY || '', Accept: 'application/json' },
		signal: AbortSignal.timeout(15000),
	});
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	const { mimetype, data } = await r.json();
	return { mimetype, data };
};

const restartWaha = async () => {
	const r = await waha(`/api/sessions/${session()}/restart`, {});
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
};

const daftarKontak = async () => {
	const json = await wahaGet(`/api/contacts/all?session=${session()}&limit=10000`);
	const unik = new Map();
	for (const c of Array.isArray(json) ? json : []) {
		if (typeof c?.id !== 'string' || !c.id.endsWith('@c.us') || !String(c.name || '').trim()) continue;
		const nomor = c.id.split('@')[0];
		if (!unik.has(nomor)) unik.set(nomor, { nomor, nama: c.name.trim(), profil: c.pushname || null });
	}
	return [...unik.values()].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
};

const ujiJawaban = async (pesan, persona) => {
	const cfg = await ambilPengaturan();
	const jawaban = await tanyaLLM([{ role: 'user', content: String(pesan).slice(0, 1000) }], persona || cfg.persona);
	return { jawaban, diam: /\[DIAM\]/i.test(jawaban) };
};

const _reset = () => {
	for (const s of chat.values()) clearTimeout(s.timer);
	chat.clear();
	jejak.length = 0;
};

module.exports = { terima, jejakTerbaru, statusWaha, qrWaha, restartWaha, daftarKontak, ujiJawaban, _reset };
