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
const AMBIL_WAHA = 30;

// State per percakapan, kuncinya nomor HP ("628…@c.us") agar pesan yang datang sebagai @lid dan
// balasan pemilik yang tercatat sebagai @c.us (atau sebaliknya) jatuh ke percakapan yang sama.
// Riwayat & masa diam utama dibaca ulang dari WAHA, jadi restart pm2 tidak lagi membuat AI menyela.
const chat = new Map();
// lid → nomor HP; pemetaannya tetap, jadi di-cache tanpa kedaluwarsa (gagal tidak di-cache).
const petaLid = new Map();

const ambil = (kunci) => {
	let s = chat.get(kunci);
	if (!s) {
		s = { antre: [], timer: null, diamSampai: 0, riwayat: [], balasan: [], kiriman: [], jid: new Set(), chatId: null, kontak: null, terakhir: Date.now() };
		chat.set(kunci, s);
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

// Nomor HP (digit) untuk chatId; @lid dipetakan lewat WAHA. null bila tidak bisa dipetakan.
const keNomor = async (chatId) => {
	if (chatId.endsWith('@c.us')) return chatId.split('@')[0];
	if (petaLid.has(chatId)) return petaLid.get(chatId);
	try {
		const pn = (await wahaGet(`/api/${session()}/lids/${encodeURIComponent(chatId)}`))?.pn;
		if (!pn) return null;
		const nomor = String(pn).split('@')[0];
		petaLid.set(chatId, nomor);
		return nomor;
	} catch (e) {
		logger.warn(`WA AI: gagal memetakan ${chatId}: ${e.message}`);
		return null;
	}
};

// { pn, tersimpan, nama } bila pasti, null bila tidak tahu (error/respons aneh) — null tidak di-cache.
// Mesin GOWS tidak mengisi isMyContact: penandanya `name` (nama di buku kontak HP). Kontak @lid
// tidak pernah ber-name walau milik keluarga, jadi diperiksa lewat nomor HP-nya.
const infoKontak = async (s, nomor) => {
	const now = Date.now();
	if (s.kontak && s.kontak.sampai > now) return s.kontak.nilai;
	try {
		const json = await wahaGet(`/api/contacts?contactId=${encodeURIComponent(`${nomor}@c.us`)}&session=${session()}`);
		if (typeof json?.id !== 'string') return null;
		const tersimpan = typeof json.isMyContact === 'boolean' ? json.isMyContact : Boolean(String(json.name || '').trim());
		const nama = String(json.name || json.pushname || '').trim() || null;
		const nilai = { pn: nomor, tersimpan, nama };
		s.kontak = { nilai, sampai: now + JAM };
		return nilai;
	} catch (e) {
		logger.warn(`WA AI: gagal memeriksa kontak ${nomor}: ${e.message}`);
		return null;
	}
};

// Teks satu pesan WAHA (webhook maupun riwayat), beserta kutipan yang dibalasnya.
const teksPesan = (m) => {
	let t = String(m?.body || '').trim().slice(0, MAKS_PANJANG_PESAN);
	if (!t && m?.hasMedia) t = '[mengirim lampiran tanpa teks]';
	const kutip = String(m?.replyTo?.body || '').trim().slice(0, 200);
	return t && kutip ? `(membalas "${kutip}") ${t}` : t;
};

const mdtk = (t) => (t > 1e12 ? t : t * 1000);

// Pesan terakhir percakapan langsung dari WAHA (semua jid yang pernah terlihat), urut lama → baru.
// null bila tidak satu pun bisa dibaca — pemanggil lalu memakai riwayat memori seperti dulu.
const riwayatWaha = async (s) => {
	const semua = new Map();
	let berhasil = false;
	for (const jid of s.jid) {
		try {
			const json = await wahaGet(`/api/${session()}/chats/${encodeURIComponent(jid)}/messages?limit=${AMBIL_WAHA}&sortBy=timestamp&sortOrder=desc&downloadMedia=false`);
			if (!Array.isArray(json)) continue;
			berhasil = true;
			for (const m of json) {
				if (m && Number.isFinite(m.timestamp)) semua.set(String(m.id ?? `${jid}:${m.timestamp}:${m.body}`), m);
			}
		} catch (e) {
			logger.warn(`WA AI: gagal membaca riwayat ${jid}: ${e.message}`);
		}
	}
	return berhasil ? [...semua.values()].sort((a, b) => a.timestamp - b.timestamp) : null;
};

// Riwayat GOWS menandai kiriman lewat API dengan source='api' dan ketikan HP dengan 'app' (dicek di
// server 29 Nov: 10 api vs 188 app) — tahan restart. Teks+waktu di memori hanya cadangan bila source kosong.
const dariBot = (s, m) => {
	if (m.source === 'api') return true;
	if (m.source === 'app') return false;
	const teks = String(m.body || '').trim();
	return s.kiriman.some((k) => k.teks === teks && Math.abs(k.waktu - mdtk(m.timestamp)) < 10 * 60000);
};

const pesanPemilik = (s, riwayat) => riwayat.filter((m) => m.fromMe && !dariBot(s, m));

// true bila pemilik mengetik di chat ini dalam masa diam (sekaligus memperpanjang masa diam memori).
const pemilikBaru = (s, riwayat, cfg) => {
	const pemilik = pesanPemilik(s, riwayat);
	if (!pemilik.length) return false;
	const terakhir = mdtk(pemilik[pemilik.length - 1].timestamp);
	if (Date.now() - terakhir >= cfg.diam_jam * JAM) return false;
	s.diamSampai = Math.max(s.diamSampai, terakhir + cfg.diam_jam * JAM);
	return true;
};

// "+62 895-3645-47298" dari "62895364547298".
const formatNomor = (n) => `+${n.slice(0, 2)} ${n.slice(2, 5)}-${n.slice(5, 9)}-${n.slice(9)}`;

/**
 * Tindakan untuk satu nomor: 'ai' | 'alihkan' | 'keduanya' (jawaban AI + pesan nomor baru) | 'diam'.
 * Aturan per nomor menang; lalu daftar kecuali lama; nomor asing → AI; kontak tersimpan → ikut `sasaran`.
 */
const tindakan = (cfg, nomor, tersimpan) => {
	const khusus = cfg.aturan?.[nomor];
	if (khusus) return { aksi: khusus, alasan: 'aturan nomor' };
	if (cfg.kecuali.includes(nomor)) return { aksi: 'diam', alasan: 'dikecualikan' };
	if (!tersimpan) return { aksi: 'ai' };
	const aksi = { semua: 'ai', alihkan: 'alihkan', keduanya: 'keduanya' }[cfg.sasaran] || 'diam';
	return { aksi, alasan: 'kontak tersimpan' };
};

// Riwayat WAHA → pesan LLM: pesan pemilik dan bot sama-sama "assistant" agar AI meniru gaya pemilik
// dan tahu apa yang sudah dijawab. Hanya 24 jam terakhir; selalu diakhiri pesan pengirim.
const keLLM = (riwayat, antre) => {
	const hasil = [];
	for (const m of riwayat.filter((x) => Date.now() - mdtk(x.timestamp) < 24 * JAM)) {
		const content = teksPesan(m);
		if (!content) continue;
		const role = m.fromMe ? 'assistant' : 'user';
		const akhir = hasil[hasil.length - 1];
		if (akhir?.role === role) akhir.content += `\n${content}`;
		else hasil.push({ role, content });
	}
	if (hasil[hasil.length - 1]?.role !== 'user') hasil.push({ role: 'user', content: antre });
	const potong = hasil.slice(-MAKS_RIWAYAT);
	while (potong[0]?.role === 'assistant') potong.shift();
	return potong;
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

	// Sumber kebenaran: riwayat chat di WAHA. Menangkap balasan pemilik yang event webhook-nya
	// terlewat atau datang dengan jid lain, dan memberi AI konteks percakapan yang utuh.
	const dariWaha = await riwayatWaha(s);
	const diam = (alasan) => {
		s.antre = [];
		catat('diabaikan', chatId, { nama, alasan });
	};
	let aksi = s.aksi;
	if (dariWaha) {
		if (pemilikBaru(s, dariWaha, cfg)) return diam('pemilik baru membalas');
		// Pernah diajak bicara pemilik = bukan orang asing walau tak ada di buku kontak: perlakukan seperti kontak tersimpan.
		if (aksi === 'ai' && cfg.mode === 'aktif' && s.nomor && pesanPemilik(s, dariWaha).length) {
			const t = tindakan(cfg, s.nomor, true);
			if (t.aksi === 'diam') return diam('pernah Anda balas');
			aksi = t.aksi;
		}
	}

	// Ambil & kosongkan antrean SEBELUM menunggu LLM: pesan yang masuk selama LLM berpikir masuk giliran berikutnya.
	const antre = s.antre.join('\n');
	s.antre = [];
	const pakaiAi = aksi === 'ai' || aksi === 'keduanya';
	const pakaiAlih = aksi === 'alihkan' || aksi === 'keduanya';

	// Pesan nomor baru: paling banyak sekali sehari per orang (juga terlihat dari riwayat WAHA setelah restart).
	let alih = null;
	if (pakaiAlih) {
		const sudah = Date.now() - (s.alihTerakhir || 0) < 24 * JAM
			|| (dariWaha || []).some((m) => m.fromMe && Date.now() - mdtk(m.timestamp) < 24 * JAM && String(m.body || '').replace(/\D/g, '').includes(cfg.alih_nomor));
		if (!cfg.alih_nomor) { if (!pakaiAi) return diam('nomor baru belum diisi'); }
		else if (!sudah) alih = cfg.alih_pesan.replaceAll('{nomor}', formatNomor(cfg.alih_nomor));
		else if (!pakaiAi) return diam('nomor baru sudah diberikan hari ini');
	}

	let jawaban = null;
	let ket = null;
	if (pakaiAi) {
		// Templat chat Gemma menolak dua pesan user beruntun (sisa kiriman yang gagal/disela petugas): gabungkan.
		const akhir = s.riwayat[s.riwayat.length - 1];
		if (akhir?.role === 'user') akhir.content += `\n${antre}`;
		else s.riwayat.push({ role: 'user', content: antre });
		const pesan = dariWaha ? keLLM(dariWaha, antre) : s.riwayat;
		ket = dariWaha ? `konteks: ${pesan.length} giliran dari riwayat WAHA` : 'riwayat WAHA tidak tersedia, konteks memori';

		try {
			jawaban = await tanyaLLM(pesan, cfg.persona);
		} catch (e) {
			if (!cfg.balasan_cadangan && !alih) {
				catat('gagal', chatId, { nama, alasan: e.message });
				logger.warn(`WA AI: LLM gagal (${e.message}), tanpa balasan cadangan`);
				return;
			}
			logger.warn(`WA AI: LLM gagal (${e.message}), memakai balasan cadangan`);
			jawaban = cfg.balasan_cadangan || null;
			ket = 'cadangan';
		}

		if (jawaban && /\[DIAM\]/i.test(jawaban)) {
			jawaban = null;
			if (!alih) {
				catat('diam_ai', chatId, { nama, alasan: ket });
				return;
			}
		}
	}
	const teks =[jawaban, alih].filter(Boolean).join('\n\n');

	// Petugas membalas selama LLM berpikir.
	if (Date.now() < s.diamSampai) return;

	const body = { session: session(), chatId: s.chatId };
	for (const path of ['/api/sendSeen', '/api/startTyping']) {
		try { await waha(path, body); } catch { /* abaikan */ }
	}
	await new Promise((r) => setTimeout(r, 3000 + Math.random() * 5000));
	try { await waha('/api/stopTyping', body); } catch { /* abaikan */ }
	if (Date.now() < s.diamSampai) return; // petugas membalas saat "mengetik"
	// Cek terakhir langsung ke WAHA: pemilik bisa membalas selama LLM berpikir tanpa webhook sampai.
	const terkini = await riwayatWaha(s);
	if (terkini && pemilikBaru(s, terkini, cfg)) {
		catat('diabaikan', chatId, { nama, alasan: 'pemilik membalas saat AI menyiapkan jawaban' });
		return;
	}
	const r = await waha('/api/sendText', { ...body, text: teks });
	if (!r.ok) throw new Error(`sendText HTTP ${r.status}`);
	s.kiriman = [...s.kiriman, { teks: teks.trim(), waktu: Date.now() }].slice(-20);
	if (alih) s.alihTerakhir = Date.now();
	s.balasan.push(Date.now());

	if (!jawaban) return catat('dialihkan', chatId, { nama, teks });
	catat('dibalas', chatId, { nama, teks, alasan: alih ? `${ket} + nomor baru` : ket });
	s.riwayat.push({ role: 'assistant', content: teks });
	s.riwayat = s.riwayat.slice(-MAKS_RIWAYAT);
	if (s.riwayat[0]?.role !== 'user') s.riwayat.shift();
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

	const asal = p.fromMe ? p.to : p.from;
	if (typeof asal !== 'string' || !(asal.endsWith('@c.us') || asal.endsWith('@lid'))) return;
	if (p.fromMe && p.source === 'api') return; // balasan bot sendiri

	const nomor = await keNomor(asal);
	const chatId = nomor ? `${nomor}@c.us` : asal;
	const s = ambil(chatId);
	s.jid.add(asal);

	if (p.fromMe) {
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
	let t;
	if (cfg.mode === 'uji') {
		if (![asal.split('@')[0], nomor].some((x) => cfg.nomor_uji.includes(x))) return catat('diabaikan', chatId, { alasan: 'mode uji' });
		t = tindakan(cfg, nomor || asal.split('@')[0], false);
	} else {
		info = nomor && await infoKontak(s, nomor);
		if (!info) return catat('diabaikan', chatId, { alasan: 'kontak tidak bisa diperiksa' });
		t = tindakan(cfg, info.pn, info.tersimpan);
	}
	if (t.aksi === 'diam') return catat('diabaikan', chatId, { nama: info?.nama, alasan: t.alasan });

	const teks = teksPesan(p);
	if (!teks) return;

	// Hanya dipanggil saat orang itu mengirim chat; tidak ada kiriman massal ke daftar kontak.
	s.aksi = t.aksi;
	s.nomor = nomor;
	s.chatId = asal; // balas ke jid tempat pesan terakhir datang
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
	petaLid.clear();
	jejak.length = 0;
};

module.exports = { terima, jejakTerbaru, statusWaha, qrWaha, restartWaha, daftarKontak, ujiJawaban, _reset };
