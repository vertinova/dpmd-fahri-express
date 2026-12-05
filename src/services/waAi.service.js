/**
 * Balasan otomatis WhatsApp pribadi (lewat WAHA) oleh LLM lokal Gema.
 *
 * Hanya membalas bila pemilik belum membalas dalam N menit. Mode, sasaran, aturan
 * per nomor, jadwal, dan persona diambil dari database (waAiPengaturan.service).
 * Riwayat chat di WAHA adalah acuan utama (balasan pemilik, konteks LLM); state per
 * chat (masa diam, antrean, jadwal balasan, riwayat cadangan) dan jejak disimpan di
 * tabel wa_ai_chat & wa_ai_jejak agar tidak hilang saat backend restart.
 * Serba aman-gagal: ragu = diam.
 *
 * Env WAHA_* dan GEMA_LLM_* dibaca saat dipanggil agar tes bisa mengubahnya.
 */

const logger = require('../utils/logger');
const prisma = require('../config/prisma');
const { kueri, jalankan } = require('../config/sqlMentah');
const alerts = require('./serverAlerts.service');
const { ambilPengaturan, ATURAN_TETAP } = require('./waAiPengaturan.service');
const akunWa = require('./waAiAkun.service');
const belajar = require('./waAiBelajar.service');

const MAKS_RIWAYAT = 12;
const MAKS_ANTRE = 10;
const MAKS_PANJANG_PESAN = 1000;
const MAKS_JEJAK = 200;
const MENIT = 60000;
const JAM = 60 * MENIT;
// 60 (dulu 30): selain 24 jam terakhir, juga bahan ingatan percakapan lama dengan orang yang sama.
const AMBIL_WAHA = 60;
const MAKS_INGATAN = 16;
const INGATAN_HARI = 90;
const SIMPAN_HARI = 30;
const KUNCI_PAKSA = 'wa_ai_paksa';
const KUNCI_ALERT = 'wa_ai:sesi';

// State per percakapan, kuncinya nomor HP ("628…@c.us") agar pesan yang datang sebagai @lid dan
// balasan pemilik yang tercatat sebagai @c.us (atau sebaliknya) jatuh ke percakapan yang sama.
// Map ini hanya cache di atas tabel wa_ai_chat; boleh dibuang kapan saja.
const chat = new Map();
const memuat = new Map();
// lid → nomor HP; pemetaannya tetap, jadi di-cache tanpa kedaluwarsa (gagal tidak di-cache).
const petaLid = new Map();

const muat = async (kunci) => {
	const [b] = await kueri('SELECT diam_sampai, jadwal_balas, antre, riwayat, balasan, meta FROM wa_ai_chat WHERE chat_id = ?', [kunci]);
	const meta = b?.meta && typeof b.meta === 'object' ? b.meta : {};
	return {
		diamSampai: Number(b?.diam_sampai) || 0,
		jadwal: b?.jadwal_balas == null ? null : Number(b.jadwal_balas),
		antre: Array.isArray(b?.antre) ? b.antre : [],
		riwayat: Array.isArray(b?.riwayat) ? b.riwayat : [],
		balasan: Array.isArray(b?.balasan) ? b.balasan : [],
		alihTerakhir: Number(meta.alihTerakhir) || 0,
		terusTerakhir: Number(meta.terusTerakhir) || 0, // kalimat serah-terima terakhir ke pengirim
		catatan: typeof meta.catatan === 'string' ? meta.catatan : '', // ingatan AI tentang kontak ini
		pemilikTerakhir: Number(meta.pemilikTerakhir) || 0, // waktu terakhir pemilik mengetik dari HP
		ambilAlih: Number(meta.ambilAlih) || 0, // "Lanjutkan dengan AI": balasan pemilik sebelum ini diabaikan
		transkrip: Array.isArray(meta.transkrip) ? meta.transkrip : [], // [{ id, ts, teks }] transkrip suara / isi gambar terakhir
		chatId: meta.chatId || null, // jid tujuan balasan (tempat pesan terakhir datang)
		aksi: meta.aksi || null,
		nomor: meta.nomor || null,
		jid: new Set(Array.isArray(meta.jid) ? meta.jid : []),
		kiriman: [],
		timer: null,
		sibuk: false,
		slot: false,
		kontak: null,
		tulis: null,
		terakhir: Date.now(),
	};
};

// DB gagal = lempar: pesan tidak diproses (ragu = diam).
const ambil = async (kunci) => {
	if (chat.has(kunci)) return chat.get(kunci);
	if (!memuat.has(kunci)) {
		memuat.set(kunci, muat(kunci).then((s) => {
			chat.set(kunci, s);
			return s;
		}).finally(() => memuat.delete(kunci)));
	}
	return memuat.get(kunci);
};

// Tulisan per chat diantrekan dan memotret state saat dijalankan, jadi tulisan terakhir selalu state terbaru.
const simpan = (kunci, s) => {
	s.tulis = (s.tulis || Promise.resolve()).then(() => jalankan(
		`INSERT INTO wa_ai_chat (chat_id, diam_sampai, jadwal_balas, antre, riwayat, balasan, meta, diperbarui)
		 VALUES (?, ?, ?, CAST(? AS JSONB), CAST(? AS JSONB), CAST(? AS JSONB), CAST(? AS JSONB), NOW())
		 ON CONFLICT (chat_id) DO UPDATE SET diam_sampai = EXCLUDED.diam_sampai, jadwal_balas = EXCLUDED.jadwal_balas,
		   antre = EXCLUDED.antre, riwayat = EXCLUDED.riwayat, balasan = EXCLUDED.balasan, meta = EXCLUDED.meta, diperbarui = NOW()`,
		[kunci, s.diamSampai, s.jadwal, JSON.stringify(s.antre), JSON.stringify(s.riwayat), JSON.stringify(s.balasan),
			JSON.stringify({ alihTerakhir: s.alihTerakhir, terusTerakhir: s.terusTerakhir, catatan: s.catatan, pemilikTerakhir: s.pemilikTerakhir, ambilAlih: s.ambilAlih, transkrip: s.transkrip, chatId: s.chatId, aksi: s.aksi, nomor: s.nomor, jid: [...s.jid] })],
	)).catch((e) => logger.warn(`WA AI: gagal menyimpan state ${kunci}: ${e.message}`));
	return s.tulis;
};

// Riwayat cadangan (bila riwayat WAHA tak terbaca): peran berselang-seling, diawali user.
const tambahRiwayat = (s, role, teks) => {
	const akhir = s.riwayat[s.riwayat.length - 1];
	if (akhir?.role === role) akhir.content = `${akhir.content}\n${teks}`.slice(-2 * MAKS_PANJANG_PESAN);
	else s.riwayat.push({ role, content: teks });
	s.riwayat = s.riwayat.slice(-MAKS_RIWAYAT);
	while (s.riwayat.length && s.riwayat[0].role !== 'user') s.riwayat.shift();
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

const kirimTeks = async (chatId, text) => {
	const r = await waha('/api/sendText', { session: session(), chatId, text });
	if (!r.ok) throw new Error(`sendText HTTP ${r.status}`);
};

// Jejak aktivitas untuk halaman pengelola. Gagal simpan cukup dicatat di log.
const catat = (jenis, chatId, { nama, teks, alasan } = {}) => jalankan(
	'INSERT INTO wa_ai_jejak (waktu, jenis, chat_id, nama, teks, alasan) VALUES (?, ?, ?, ?, ?, ?)',
	[new Date(), jenis, chatId || null, nama || null, teks ? String(teks).slice(0, 200) : null, alasan || null],
).catch((e) => logger.warn(`WA AI: gagal mencatat jejak ${jenis}: ${e.message}`));

const jejakTerbaru = async () => (await kueri(
	`SELECT waktu, jenis, chat_id AS "chatId", nama, teks, alasan FROM wa_ai_jejak ORDER BY waktu DESC, id DESC LIMIT ${MAKS_JEJAK}`,
)).map((b) => ({ ...b, waktu: new Date(b.waktu).toISOString() }));

const balasan24Jam = async () => Number((await kueri(
	"SELECT COUNT(*)::int AS n FROM wa_ai_jejak WHERE jenis IN ('dibalas', 'dialihkan') AND waktu > NOW() - INTERVAL '24 hours'",
))[0]?.n) || 0;

// --- Perintah "AI on/off" dari chat ke nomor sendiri ---

let paksa; // undefined = belum dimuat; null = tidak ada; { status: 'on'|'off', sampai: ms|null }

const ambilPaksa = async () => {
	if (paksa === undefined) {
		const b = await prisma.app_settings.findUnique({ where: { setting_key: KUNCI_PAKSA } });
		paksa = b ? JSON.parse(b.setting_value) : null;
	}
	if (paksa?.sampai && paksa.sampai <= Date.now()) paksa = null;
	return paksa;
};

// status 'on' tanpa durasi = kembali ke jadwal biasa.
const aturPaksa = async (status, durasiMs) => {
	const nilai = status === 'on' && !durasiMs ? null : { status, sampai: durasiMs ? Date.now() + durasiMs : null };
	const teks = JSON.stringify(nilai);
	await prisma.app_settings.upsert({
		where: { setting_key: KUNCI_PAKSA },
		update: { setting_value: teks, updated_at: new Date() },
		create: { setting_key: KUNCI_PAKSA, setting_value: teks, description: 'Perintah AI on/off WhatsApp AI', updated_at: new Date() },
	});
	paksa = nilai;
	return nilai;
};

const jamWib = (ms) => new Date(ms).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', hour: '2-digit', minute: '2-digit' });
const jamSaja = (ms) => new Date(ms).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const alasanPemilik = (s) => `pemilik baru membalas (terakhir ${s.pemilikTerakhir ? jamSaja(s.pemilikTerakhir) : '—'}, AI diam sampai ${jamWib(s.diamSampai)})`;

const ringkasPaksa = (p) => {
	if (!p) return 'AI aktif mengikuti pengaturan dan jadwal.';
	const sampai = p.sampai ? `sampai ${jamWib(p.sampai)}` : 'sampai Anda kirim "AI on"';
	return p.status === 'off' ? `AI dimatikan ${sampai}.` : `AI aktif ${sampai}, jam nonaktif diabaikan.`;
};

const POLA_PERINTAH = /^ai\s+(on|off)(?:\s+(\d{1,3})\s*(jam|menit))?$/i;

const parsePerintah = (teks) => {
	const m = POLA_PERINTAH.exec(String(teks || '').trim());
	if (!m) return null;
	return { status: m[1].toLowerCase(), durasi: m[2] ? Number(m[2]) * (m[3].toLowerCase() === 'jam' ? JAM : MENIT) : null };
};

// Hari ISO (1 = Senin … 7 = Minggu) dan menit sejak tengah malam, WIB (tanpa musim panas).
const waktuWibAngka = (ms) => {
	const d = new Date(ms + 7 * JAM);
	return { hari: d.getUTCDay() || 7, menit: d.getUTCHours() * 60 + d.getUTCMinutes() };
};

const keMenit = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// Rentang boleh melewati tengah malam (mis. 22:00–06:00); hari mengacu ke tanggal saat ini.
const dalamJamNonaktif = (j, ms) => {
	if (!j) return false;
	const { hari, menit } = waktuWibAngka(ms);
	if (!j.hari.includes(hari)) return false;
	const a = keMenit(j.mulai);
	const b = keMenit(j.selesai);
	return a < b ? menit >= a && menit < b : menit >= a || menit < b;
};

const alasanNonaktif = async (cfg, ms) => {
	const p = await ambilPaksa();
	if (p?.status === 'off') return 'dimatikan lewat perintah';
	if (p?.status !== 'on' && dalamJamNonaktif(cfg.jam_nonaktif, ms)) return 'jam nonaktif';
	return null;
};

// --- Kontak & riwayat WAHA ---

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

const jenisMedia = (m) => String(m?.type || m?._data?.type || '');
const adalahSuara = (m) => String(m?.media?.mimetype || '').startsWith('audio/') || jenisMedia(m) === 'ptt';
// Stiker juga image/webp: bukan isi yang perlu dibaca.
const adalahGambar = (m) => String(m?.media?.mimetype || '').startsWith('image/') && jenisMedia(m) !== 'sticker';

// Teks satu pesan WAHA (webhook maupun riwayat), beserta kutipan yang dibalasnya.
// Riwayat WAHA tidak memuat transkrip suara / isi gambar: diambil dari s.transkrip (id, atau timestamp bila id beda bentuk).
const teksPesan = (m, s = null) => {
	let t = String(m?.body || '').trim().slice(0, MAKS_PANJANG_PESAN);
	const tr = m?.hasMedia && s ? s.transkrip.find((x) => x.id === m.id || (x.ts === m.timestamp && !m.fromMe)) : null;
	if (tr) t = tr.teks; // sudah memuat keterangan gambar bila ada
	if (!t && m?.hasMedia) t = adalahSuara(m) ? '[mengirim pesan suara]' : adalahGambar(m) ? '[mengirim gambar]' : '[mengirim lampiran tanpa teks]';
	const kutip = String(m?.replyTo?.body || '').trim().slice(0, 200);
	return t && kutip ? `(membalas "${kutip}") ${t}` : t;
};

// --- Media: berkas dari WAHA → whisper.cpp (suara) / Gemma visi (gambar), keduanya di CT 108 ---

const unduhMedia = async (p, maksByte) => {
	let media = p.media;
	if (!media?.url && p.id) {
		// Webhook tanpa media: minta WAHA mengunduhnya.
		const chatJid = p.fromMe ? p.to : p.from;
		media = (await wahaGet(`/api/${session()}/chats/${encodeURIComponent(chatJid)}/messages/${encodeURIComponent(p.id)}?downloadMedia=true`))?.media;
	}
	if (!media?.url) throw new Error('berkas tidak tersedia dari WAHA');
	// WAHA menulis URL berkas dengan host internalnya sendiri (localhost:3000).
	const r = await fetch(`${process.env.WAHA_URL}${new URL(media.url).pathname}`, {
		headers: { 'X-Api-Key': process.env.WAHA_API_KEY || '' },
		signal: AbortSignal.timeout(30000),
	});
	if (!r.ok) throw new Error(`unduh media HTTP ${r.status}`);
	const isi = Buffer.from(await r.arrayBuffer());
	if (isi.length > maksByte) throw new Error('berkas terlalu besar');
	return { isi, mimetype: media.mimetype || '' };
};

// Voice note opus ±2 KB/detik: 1 MB ≈ 8 menit. Lebih dari itu tidak ditranskripsi.
const MAKS_SUARA_BYTE = 1024 * 1024;
const MAKS_GAMBAR_BYTE = 5 * 1024 * 1024;

// Gambar → teks untuk alur biasa. GEMA_VISI_URL = llama-server terpisah dengan --mmproj (gema-visi :8092),
// supaya Gema tidak di-restart dan cache-reuse-nya tetap jalan. Gagal = tetap "[mengirim gambar]".
const jelaskanGambar = async (p) => {
	if (!process.env.GEMA_VISI_URL || !adalahGambar(p)) return null;
	const { isi, mimetype } = await unduhMedia(p, MAKS_GAMBAR_BYTE);
	const headers = { 'Content-Type': 'application/json' };
	if (process.env.GEMA_LLM_KEY) headers.Authorization = `Bearer ${process.env.GEMA_LLM_KEY}`;
	const r = await fetch(`${process.env.GEMA_VISI_URL.replace(/\/$/, '')}/chat/completions`, {
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: process.env.GEMA_LLM_MODEL || 'gemma-4-26b-a4b',
			messages: [{
				role: 'user',
				content: [
					{ type: 'text', text: 'Gambar ini dikirim seseorang lewat WhatsApp. Jelaskan dalam bahasa Indonesia, maks 4 kalimat: gambar apa (foto, screenshot aplikasi/situs, dokumen), lalu salin PERSIS teks penting yang terlihat (judul halaman, pesan error, kode, angka, status). Jangan menebak hal yang tidak terlihat.' },
					{ type: 'image_url', image_url: { url: `data:${mimetype.split(';')[0] || 'image/jpeg'};base64,${isi.toString('base64')}` } },
				],
			}],
			temperature: 0,
			max_tokens: 250,
			stream: false,
			chat_template_kwargs: { enable_thinking: false },
		}),
		signal: AbortSignal.timeout(120000),
	});
	if (!r.ok) throw new Error(`visi HTTP ${r.status}`);
	return String((await r.json())?.choices?.[0]?.message?.content || '').replace(/\s+/g, ' ').trim().slice(0, MAKS_PANJANG_PESAN) || null;
};

const transkripsi = async (p) => {
	if (!process.env.WHISPER_URL || !adalahSuara(p)) return null;
	const { isi, mimetype } = await unduhMedia(p, MAKS_SUARA_BYTE);
	const fd = new FormData();
	fd.append('file', new Blob([isi], { type: mimetype || 'audio/ogg' }), 'suara.ogg');
	fd.append('language', 'id');
	fd.append('temperature', '0');
	fd.append('response_format', 'json');
	const w = await fetch(`${process.env.WHISPER_URL.replace(/\/$/, '')}/inference`, { method: 'POST', body: fd, signal: AbortSignal.timeout(180000) });
	if (!w.ok) throw new Error(`whisper HTTP ${w.status}`);
	return String((await w.json())?.text || '').replace(/\s+/g, ' ').trim().slice(0, MAKS_PANJANG_PESAN) || null;
};

const mdtk = (t) => (t > 1e12 ? t : t * 1000);

// Pesan terakhir percakapan langsung dari WAHA (semua jid yang pernah terlihat), urut lama → baru.
// null bila tidak satu pun bisa dibaca — pemanggil lalu memakai riwayat cadangan.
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

// Riwayat WAHA (GOWS 2026.10.1, dicek 29 Nov) menandai kiriman lewat API dengan source 'api',
// pesan dari HP dengan 'app'. Pencocokan teks+waktu hanya cadangan.
const dariBot = (s, m) => {
	if (m.source === 'api') return true;
	if (m.source === 'app') return false;
	return s.kiriman.some((k) => k.teks === String(m.body || '').trim() && Math.abs(k.waktu - mdtk(m.timestamp)) < 10 * MENIT);
};

const pesanPemilik = (s, riwayat) => riwayat.filter((m) => m.fromMe && !dariBot(s, m) && mdtk(m.timestamp) > s.ambilAlih);

// true bila pemilik mengetik di chat ini dalam masa diam (sekaligus memperpanjang masa diam).
const pemilikBaru = (s, riwayat, cfg) => {
	const pemilik = pesanPemilik(s, riwayat);
	if (!pemilik.length) return false;
	const terakhir = mdtk(pemilik[pemilik.length - 1].timestamp);
	s.pemilikTerakhir = Math.max(s.pemilikTerakhir, terakhir);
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

const tanggalPendek = (ms) => new Date(ms).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' });

// Ingatan per kontak: pesan lebih lama dari 24 jam dengan orang yang SAMA, diringkas jadi catatan
// (bukan giliran chat) agar AI tahu topik & keakraban tanpa mengira itu pertanyaan yang belum dijawab.
const catatanIngatan = (riwayat, s) => {
	const baris = riwayat
		.filter((m) => { const umur = Date.now() - mdtk(m.timestamp); return umur >= 24 * JAM && umur < INGATAN_HARI * 24 * JAM; })
		.map((m) => [m, teksPesan(m, s)])
		.filter(([, t]) => t)
		.slice(-MAKS_INGATAN)
		.map(([m, t]) => `[${tanggalPendek(mdtk(m.timestamp))}] ${m.fromMe ? 'Saya' : 'Dia'}: ${t.replace(/\s+/g, ' ').slice(0, 200)}`);
	return baris.length ? `(Catatan percakapan lama dengan orang ini, sudah lewat dan tidak perlu dijawab ulang:\n${baris.join('\n')})` : '';
};

// Riwayat WAHA → pesan LLM: pesan pemilik dan bot sama-sama "assistant" agar AI meniru gaya pemilik
// dan tahu apa yang sudah dijawab. Giliran hanya 24 jam terakhir; selalu diakhiri pesan pengirim.
// ingatan = pesan lebih lama dengan orang yang sama ikut sebagai catatan di giliran pertama.
const keLLM = (riwayat, antre, s = null, ingatan = false) => {
	const hasil = [];
	for (const m of riwayat.filter((x) => Date.now() - mdtk(x.timestamp) < 24 * JAM)) {
		const content = teksPesan(m, s);
		if (!content) continue;
		const role = m.fromMe ? 'assistant' : 'user';
		const akhir = hasil[hasil.length - 1];
		if (akhir?.role === role) akhir.content += `\n${content}`;
		else hasil.push({ role, content });
	}
	if (hasil[hasil.length - 1]?.role !== 'user') hasil.push({ role: 'user', content: antre });
	const potong = hasil.slice(-MAKS_RIWAYAT);
	// Template chat wajib diawali user: giliran nomor ini di depan dilipat jadi catatan, bukan dibuang —
	// tanpa itu balasan seperti "Bebas sok aja" terbaca tanpa pertanyaan yang sedang dijawabnya.
	if (potong[0]?.role === 'assistant' && potong[1]) {
		const awal = potong.shift();
		potong[0] = { role: 'user', content: `(Sebelumnya nomor ini menulis: "${awal.content.slice(-500)}")\n${potong[0].content}` };
	}
	while (potong[0]?.role === 'assistant') potong.shift();
	const lama = ingatan ? catatanIngatan(riwayat, s) : '';
	if (lama && potong[0]) potong[0] = { role: 'user', content: `${lama}\n\n${potong[0].content}` };
	return potong;
};

// Profil gaya (pengaturan `gaya`) ditempel statis di ujung persona: cache prefix llama-server tetap terpakai.
const personaDengan = (cfg, dasar = cfg.persona) => (cfg.belajar?.gaya !== false && cfg.gaya?.trim()
	? `${dasar}\n\nGaya menulis pemilik nomor (disusun dari riwayat chat-nya; ikuti selama tidak bertentangan dengan aturan di atas):\n${cfg.gaya.trim()}`
	: dasar);

// Contoh dari chat lain: tambahan saja, jadi galat DB/indeks tidak boleh menggagalkan balasan.
const contohMirip = async (cfg, pesan, kecualiJid = []) => {
	if (cfg.belajar?.contoh === false) return [];
	try {
		return await belajar.cariContoh(pesan, kecualiJid);
	} catch (e) {
		logger.warn(`WA AI: contoh mirip tidak tersedia: ${e.message}`);
		return [];
	}
};

const MAKS_PUTARAN_ALAT = 3;

// Aplikasi akun harus disebut pengirim sendiri: model tak boleh menebaknya dari percakapan lain (DPMD/FORBASI/ASTA DESA tertukar).
const KATA_APLIKASI = {
	// Nama program DPMD juga dihitung: "lupa password bumdes" jelas akun DPMD.
	dpmd: /\b(dpmd|bankeu|spked|bumdes|bum\s*desa|kelembagaan|posyandu|perdes|produk\s*hukum|aparatur|nipd|kerja\s*sama\s*desa|admin\s*desa)\b/i,
	forbasi: /\b(forbasi|kta|kejurnas|kejurda)\b/i,
	astadesa: /\b(asta\s*desa|asta|sensus)\b/i,
};
const aplikasiDisebut = (sistem, pesan) => KATA_APLIKASI[sistem]?.test(pesan
	.filter((m) => m.role === 'user').slice(-4)
	// Lipatan keLLM berisi tulisan nomor ini sendiri, bukan ucapan pengirim.
	.map((m) => String(m.content || '').replace(/^\(Sebelumnya nomor ini menulis: "[\s\S]*?"\)\n/, ''))
	.join('\n')) || false;

/**
 * Alat yang boleh dipakai model untuk satu pengirim. Data DPMD hanya bila nomor WA cocok
 * dengan tepat satu akun DPMD yang boleh memakai Gema; data FORBASI diputuskan FORBASI sendiri
 * (data pribadi hanya bila nomor terdaftar di akunnya). Reset sandi hanya DICATAT.
 */

const susunAlat = async (chatId, s, kontak, pesan = []) => {
	const nomor = s.nomor || '';
	const definisi = [];
	const peta = {};
	const catatan = [];
	const tambah = (name, description, properties, required, fn) => {
		definisi.push({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
		peta[name] = fn;
	};

	let pelaku = null;
	let wilayah = null;
	try {
		const akun = await akunWa.akunDpmd(nomor);
		pelaku = akunWa.pelakuGema(akun);
		if (!pelaku) wilayah = await akunWa.wilayahAkun(akun);
	} catch (e) {
		logger.warn(`WA AI: gagal mencocokkan akun DPMD ${nomor}: ${e.message}`);
	}
	if (wilayah) {
		const nama = wilayah.desa ? `Desa ${wilayah.desa.nama}, Kecamatan ${wilayah.kecamatan?.nama || '—'}` : `Kecamatan ${wilayah.kecamatan.nama}`;
		catatan.push(`Pengirim adalah akun admin ${nama} di sistem DPMD. Data yang boleh disampaikan hanya milik ${wilayah.desa ? 'desanya' : 'desa-desa di kecamatannya'}.`);
		tambah(wilayah.desa ? 'data_desa_saya' : 'data_kecamatan_saya',
			`Data DPMD untuk ${nama} saja: profil desa, aparatur, BUM Desa, produk hukum, kelembagaan, usulan Bantuan Keuangan beserta posisi berkas & catatan revisi, LPJ, dan keuangan/dana desa. Panggil hanya bila pertanyaannya butuh data.`,
			{ pertanyaan: { type: 'string', description: 'Pertanyaan data, kalimat lengkap' } }, ['pertanyaan'],
			({ pertanyaan }) => akunWa.tanyaWilayah(pertanyaan, wilayah));
	}
	if (pelaku) {
		catatan.push(`Pengirim terdaftar di sistem DPMD sebagai ${pelaku.name} (${pelaku.role}).`);
		tambah('data_dpmd', 'Ambil data sistem informasi DPMD Kabupaten Bogor (desa, kecamatan, BUMDes, aparatur, bantuan keuangan beserta posisi berkas & catatan revisi, LPJ, produk hukum, kelembagaan, pegawai) sesuai hak akses akun pengirim. Panggil hanya bila pertanyaannya butuh data.',
			{ pertanyaan: { type: 'string', description: 'Pertanyaan data, kalimat lengkap' } }, ['pertanyaan'],
			({ pertanyaan }) => akunWa.tanyaDpmd(pertanyaan, pelaku, nomor));
	}
	if (akunWa.forbasiSiap() && nomor) {
		tambah('data_forbasi', 'Jawab pertanyaan seputar FORBASI (KTA, kejurda, kejurnas, lisensi, tiket helpdesk, cara memakai situs FORBASI). Status pribadi hanya muncul bila nomor pengirim terdaftar di akun FORBASI.',
			{ pertanyaan: { type: 'string', description: 'Pertanyaan pengirim tentang FORBASI' } }, ['pertanyaan'],
			({ pertanyaan }) => akunWa.tanyaForbasi(pertanyaan, nomor));
	}
	tambah('catat_permintaan_reset_sandi', 'Catat permintaan pengirim agar sandi akunnya disetel ulang. Panggil hanya bila pengirim jelas lupa sandi/minta reset DAN sudah menyebut sendiri aplikasinya (dpmd, forbasi, atau astadesa). FORBASI juga wajib username/email; DPMD wajib program (tiap program punya akun sendiri), username tidak perlu. Sandi TIDAK langsung berubah; admin meninjau dulu.',
		{ sistem: { type: 'string', enum: ['dpmd', 'forbasi', 'astadesa'] }, akun: { type: 'string', description: 'Nama akun, email, atau username bila pengirim menyebutnya' }, program: { type: 'string', enum: Object.keys(akunWa.PROGRAM_DPMD), description: 'Wajib untuk dpmd: program/menu tempat akun itu dipakai, sesuai jawaban pengirim' } }, ['sistem'],
		({ sistem, akun, program }) => {
			if (!aplikasiDisebut(sistem, pesan)) return 'TIDAK dicatat: pengirim belum menyebut sendiri aplikasinya. Jangan menebak; tanyakan dulu "akunnya di aplikasi apa?" tanpa menyebutkan pilihan nama aplikasi, lalu panggil lagi setelah ia menjawab.';
			if (sistem === 'astadesa') return 'TIDAK dicatat: sandi ASTA DESA hanya bisa direset super admin ASTA DESA. Katakan permintaannya diteruskan ke admin, lalu panggil teruskan_ke_pemilik.';
			return akunWa.catatPermintaan({ sistem, kata: akun, program, nomor, jid: s.chatId, namaWa: kontak?.nama });
		});

	tambah('teruskan_ke_pemilik', 'Teruskan percakapan ke pemilik nomor (ia mendapat notifikasi). Panggil bila kamu ragu, jawabannya butuh keputusan atau data yang tidak ada di alat, atau pengirim minta bicara langsung dengan pemilik. Setelah itu balas singkat bahwa pertanyaannya diteruskan dan akan dibalas langsung.',
		{ ringkasan: { type: 'string', description: 'Ringkasan masalah pengirim dalam satu kalimat' } }, ['ringkasan'],
		async ({ ringkasan }) => {
			await teruskan(chatId, s, { nama: kontak?.nama, ringkasan, alasan: 'AI meneruskan' });
			return 'Sudah diteruskan ke pemilik nomor. Balas singkat ke pengirim bahwa pertanyaannya diteruskan dan akan dibalas langsung.';
		});
	tambah('ingat_tentang_kontak', 'Simpan catatan singkat tentang lawan bicara untuk percakapan berikutnya: nama, desa/instansi, jabatan, masalah yang sedang diurus. Tulis ulang catatan LENGKAP (menggantikan yang lama), maks 3 kalimat. Jangan simpan sandi, NIK, atau data sensitif.',
		{ catatan: { type: 'string', description: 'Catatan lengkap terbaru' } }, ['catatan'],
		async ({ catatan: c }) => {
			s.catatan = String(c || '').replace(/\d{15,}/g, '[angka panjang dihapus]').trim().slice(0, 600);
			await simpan(chatId, s);
			return 'Tersimpan.';
		});

	tambah('kontak_admin_desa', 'Nama dan nomor WhatsApp Admin Desa (pengelola akun operator desa) dari satu desa di Kabupaten Bogor. Pakai bila pengirim adalah perangkat/staf desa yang lupa sandi, minta reset, atau belum punya akun untuk fitur tertentu: akun operator desa diurus Admin Desa-nya.',
		{ desa: { type: 'string', description: 'Nama desa' }, kecamatan: { type: 'string', description: 'Nama kecamatan bila disebut' } }, ['desa'],
		(args) => akunWa.kontakAdminDesa(args));

	tambah('panduan_aplikasi', 'Alur & langkah resmi memakai tiga aplikasi: dpmd (Sistem Informasi DPMD: Bantuan Keuangan, LPJ, aparatur, BUMDes, produk hukum, presensi, akun/2FA, dll.), forbasi (KTA, klub, kejurda/kejurnas, lisensi, akun), astadesa (ASTA DESA/Sensus Desa Presisi: pendataan keluarga, kuesioner, foto & titik rumah, akun petugas, dasbor). Panggil untuk pertanyaan "bagaimana caranya", "di menu mana", "kenapa ditolak/tidak bisa", "statusnya artinya apa".',
		{
			pertanyaan: { type: 'string', description: 'Pertanyaan pengirim, kalimat lengkap' },
			aplikasi: { type: 'string', enum: ['dpmd', 'forbasi', 'astadesa'], description: 'Aplikasi yang ditanyakan' },
		}, ['pertanyaan', 'aplikasi'],
		async ({ pertanyaan, aplikasi }) => {
			const hasil = await akunWa.panduanAplikasi(pertanyaan, Boolean(pelaku || wilayah), aplikasi);
			// Bahan menambah dokumen alur; uji mutu (tanpa chatId) tidak dicatat.
			if (s.chatId && hasil.startsWith(akunWa.PANDUAN_KOSONG)) akunWa.catatTakTerjawab({ aplikasi, pertanyaan, chatId: s.chatId, nama: kontak?.nama });
			return hasil;
		});

	// ASTA DESA mengikuti aturan aplikasinya (internal DPMD); akun desa/kecamatan hanya wilayahnya sendiri.
	const cakupanAsta = pelaku ? {}
		: wilayah?.desa ? { kecamatan: wilayah.kecamatan?.nama, desa: wilayah.desa.nama }
			: wilayah ? { kecamatan: wilayah.kecamatan.nama } : null;
	if (akunWa.astaSiap()) {
		tambah('cek_asta_desa', 'Periksa langsung server dan data ASTA DESA (ASTA GEODESA) untuk keluhan teknis: aplikasi lambat/loading terus/tidak bisa dibuka/server down, foto hilang atau tidak masuk, kuesioner tidak terkirim, draf tertahan. Tanpa desa: status server saja. Dengan desa (dan nama petugas/enumerator bila disebut): angka kuesioner per petugas (status, tanpa foto rumah, draf, simpan terakhir). Hanya angka, tanpa data pribadi.',
			{ desa: { type: 'string', description: 'Nama desa' }, kecamatan: { type: 'string', description: 'Nama kecamatan bila disebut' }, petugas: { type: 'string', description: 'Nama petugas/enumerator bila disebut' } }, [],
			(args) => akunWa.cekAsta(args));
	}
	if (cakupanAsta && akunWa.astaSiap()) {
		tambah('data_asta_desa', `Angka pendataan ASTA DESA (Sensus Desa Presisi): jumlah keluarga & jiwa terdata, pendataan 7 hari terakhir, status data; per desa, per kecamatan, atau se-kabupaten.${cakupanAsta.kecamatan ? ` Akun ini hanya boleh ${cakupanAsta.desa ? `Desa ${cakupanAsta.desa}` : `Kecamatan ${cakupanAsta.kecamatan}`}.` : ''} Hanya angka agregat, tanpa data pribadi.`,
			{ kecamatan: { type: 'string', description: 'Nama kecamatan bila disebut' }, desa: { type: 'string', description: 'Nama desa bila disebut' } }, [],
			(args) => akunWa.tanyaAsta(args, cakupanAsta));
	}

	if (s.catatan) catatan.unshift(`Catatan tentang lawan bicara dari percakapan sebelumnya: ${s.catatan}`);
	catatan.push('Ingatan: bila tahu hal baru yang berguna tentang lawan bicara (desa, jabatan, masalahnya), panggil ingat_tentang_kontak. Ragu atau tidak bisa menjawab dengan yakin: panggil teruskan_ke_pemilik, jangan mengarang.');
	catatan.push('Alat: pakai data_dpmd/data_forbasi untuk pertanyaan data dan sampaikan hasilnya ringkas dengan bahasa chat; jangan menambah angka atau status yang tidak ada di hasil alat. Bila alat gagal atau tidak tersedia, katakan nanti dicek dan dibalas langsung.');
	catatan.push('Cara memakai aplikasi DPMD, FORBASI, atau ASTA DESA (alur, menu, syarat, arti status, pesan galat): panggil panduan_aplikasi dengan aplikasi yang sesuai (bila tidak jelas, tanya balik "aplikasi apa?" tanpa menyebutkan pilihan nama aplikasi), lalu sampaikan langkahnya berurutan sesuai panduan (boleh diringkas, jangan menambah atau mengubah langkah) beserta tautannya. Bila tidak ada panduan yang cocok, jangan mengarang langkah: panggil teruskan_ke_pemilik. Angka pendataan ASTA DESA hanya dari data_asta_desa.');
	catatan.push('Fakta tetap: aplikasi DPMD (termasuk presensi/absensi perangkat desa dan pegawai) adalah aplikasi web (PWA), TIDAK ada di Play Store maupun App Store, dan bisa dipakai di Android maupun iPhone. Jangan pernah bilang aplikasi DPMD hanya untuk Android atau harus diunduh dari Play Store/App Store. Soal memasang aplikasi/absensi di HP (termasuk iPhone): panggil panduan_aplikasi aplikasi dpmd, lalu arahkan langkah pasang PWA (iPhone: buka dpmd.bogorkab.go.id di Safari, tekan Bagikan, lalu Tambah ke Layar Utama).');
	catatan.push('Lupa sandi atau masalah akun (tidak bisa masuk, akun terkunci, belum punya akun): bila pengirim belum menyebut sendiri aplikasinya, SELALU tanyakan dulu "akunnya di aplikasi apa?" tanpa menyebutkan pilihan nama aplikasi — jangan menebak dari obrolan lain, siapa pengirimnya, atau hasil alat. DPMD: setiap program punya akun sendiri, jadi tanyakan dulu akun itu untuk program/menu apa (mis. Bantuan Keuangan, BUMDes, Kerja Sama Desa, Kelembagaan, Perangkat Desa/Profil/Produk Hukum, presensi perangkat desa, Admin Desa, kecamatan, atau dinas) dan nama desanya bila akun desa; username tidak perlu ditanyakan. Lalu panggil catat_permintaan_reset_sandi dengan program itu. FORBASI: tanyakan username/email bila belum disebut, lalu panggil catat_permintaan_reset_sandi. Sampaikan admin akan memeriksa dan sandi baru dikirim lewat chat ini. Jangan pernah menyebut, menebak, atau mengarang sandi.');
	catatan.push('Akun operator desa per program dikelola Admin Desa desa itu (menu Manajemen Akun). Bila catat_permintaan_reset_sandi menjawab "TIDAK dicatat", sampaikan nama dan nomor WhatsApp Admin Desa di jawabannya apa adanya; bila desanya belum jelas, tanyakan lalu pakai kontak_admin_desa. Akun Admin Desa sendiri, presensi perangkat desa, kecamatan, dinas, dan pegawai DPMD dicatat untuk admin DPMD.');
	const pic = await nomorPicAsta();
	catatan.push(`ASTA DESA: keluhan teknis (loading terus, server down, foto hilang/tidak masuk, kuesioner atau draf tidak terkirim, galat): JANGAN bilang tidak punya akses ke server. Panggil cek_asta_desa (langsung untuk cek server; bila menyangkut foto/kuesioner tanyakan dulu desa dan nama petugas/enumeratornya bila belum disebut), lalu jelaskan hasilnya dan langkah perbaikannya; boleh lengkapi dengan panduan_aplikasi. teruskan_ke_pemilik hanya bila hasil pengecekan tidak menjelaskan masalahnya, dan tanyakan data yang kurang SEBELUM meneruskan, bukan sesudahnya. Pertanyaan teknis aplikasi (cara pakai, menu, galat, status data) jawab dengan panduan_aplikasi atau data_asta_desa. Pertanyaan di luar teknis aplikasi (regulasi, kebijakan, aturan pendataan, honor, jadwal, target dari pemerintah) yang tidak bisa kamu jawab dari alat: ${pic ? `arahkan ke PIC ASTA DESA di DPMD, Ayu, WhatsApp +${pic}` : 'katakan akan dicek, lalu panggil teruskan_ke_pemilik'}. Jangan mengarang aturan.`);
	return { definisi, peta, catatan: catatan.join('\n') };
};

// Nama & catatan alat ditaruh di ujung prompt sistem supaya awalan statis tetap terpakai cache llama-server.
const tanyaLLM = async (riwayat, persona, kontak, alat = null, tambahan = '') => {
	const url = process.env.GEMA_LLM_URL;
	if (!url) throw new Error('GEMA_LLM_URL belum diisi');
	const headers = { 'Content-Type': 'application/json' };
	if (process.env.GEMA_LLM_KEY) headers.Authorization = `Bearer ${process.env.GEMA_LLM_KEY}`;
	let sistem = `${ATURAN_TETAP}\n\n${persona}`;
	if (kontak?.nama) {
		sistem += `\n\nNama lawan bicara (${kontak.tersimpan ? 'di buku kontak pemilik' : 'nama profil WhatsApp-nya'}): ${kontak.nama.slice(0, 60)}. Sapa dengan namanya bila wajar, misalnya "Pak Budi"; abaikan bila itu bukan nama orang.`;
	}
	if (alat?.catatan) sistem += `\n\n${alat.catatan}`;
	// Paling akhir: berubah tiap pesan (contoh mirip), jadi bagian statis di depannya tetap ter-cache.
	if (tambahan) sistem += `\n\n${tambahan}`;
	const pesan = [{ role: 'system', content: sistem }, ...riwayat];

	for (let putaran = 0; putaran <= MAKS_PUTARAN_ALAT; putaran += 1) {
		// Putaran terakhir tanpa alat: model wajib menjawab dengan teks.
		const pakaiAlat = alat?.definisi?.length && putaran < MAKS_PUTARAN_ALAT;
		const r = await fetch(`${url.replace(/\/$/, '')}/chat/completions`, {
			method: 'POST',
			headers,
			body: JSON.stringify({
				model: process.env.GEMA_LLM_MODEL || 'gemma-4-26b-a4b',
				messages: pesan,
				...(pakaiAlat ? { tools: alat.definisi } : {}),
				temperature: 0.3,
				max_tokens: 300,
				stream: false,
				chat_template_kwargs: { enable_thinking: false },
			}),
			signal: AbortSignal.timeout(90000),
		});
		if (!r.ok) throw new Error(`LLM HTTP ${r.status}`);
		const json = await r.json();
		const m = json.choices?.[0]?.message || {};
		const panggilan = pakaiAlat && Array.isArray(m.tool_calls) ? m.tool_calls : [];
		if (!panggilan.length) {
			const isi = m.content?.trim();
			if (!isi) throw new Error('LLM mengembalikan jawaban kosong');
			return isi;
		}
		pesan.push({ role: 'assistant', content: m.content || null, tool_calls: panggilan });
		for (const [i, c] of panggilan.entries()) {
			let isi;
			const fn = alat.peta[c.function?.name];
			let args = null;
			try { args = JSON.parse(c.function?.arguments || '{}'); } catch { /* argumen rusak */ }
			if (!fn) isi = 'Alat tidak ada.';
			else if (!args || typeof args !== 'object') isi = 'Argumen tidak valid.';
			else {
				try {
					isi = String(await fn(args));
				} catch (e) {
					logger.warn(`WA AI: alat ${c.function.name} gagal: ${e.message}`);
					isi = `Alat gagal: ${e.message}`;
				}
			}
			pesan.push({ role: 'tool', tool_call_id: c.id || `call_${putaran}_${i}`, content: isi });
		}
	}
	throw new Error('LLM belum menjawab setelah memakai alat');
};

// --- Eskalasi ke pemilik ---

const JEDA_SERAH = 6 * JAM;
const JEDA_PUSH = 30 * MENIT;
const PESAN_SERAH = 'Baik, pertanyaannya saya teruskan dulu ya. Nanti saya balas langsung 🙏';
const pushTerakhir = new Map(); // chatId → waktu push terakhir (memori; cukup untuk meredam banjir)

/** Beri tahu pemilik (push) bahwa chat ini perlu dibalas; opsional kirim kalimat serah-terima ke pengirim. */
const teruskan = async (chatId, s, { nama, ringkasan, alasan, kirimPesan = false }) => {
	const teks = String(ringkasan || '').trim().slice(0, 300);
	catat('diteruskan', chatId, { nama, teks, alasan });
	const now = Date.now();
	if (now - (pushTerakhir.get(chatId) || 0) >= JEDA_PUSH) {
		pushTerakhir.set(chatId, now);
		akunWa.pushPengelola({
			title: `WhatsApp perlu Anda balas: ${nama || `+${s.nomor || nomorDari(chatId)}`}`,
			body: `${alasan}${teks ? `: ${teks.slice(0, 160)}` : ''}`,
			type: 'wa_ai_teruskan',
		}).catch((e) => logger.warn(`WA AI: push eskalasi gagal: ${e.message}`));
	}
	if (!kirimPesan || !s.chatId || now - (s.terusTerakhir || 0) < JEDA_SERAH) return;
	try {
		await kirimTeks(s.chatId, PESAN_SERAH);
		s.terusTerakhir = now;
		s.kiriman = [...s.kiriman, { teks: PESAN_SERAH, waktu: now }].slice(-20);
		await simpan(chatId, s);
	} catch (e) {
		logger.warn(`WA AI: kalimat serah-terima ke ${chatId} gagal: ${e.message}`);
	}
};

// --- Alur balasan ---

let berjalan = 0; // balasan yang sudah lolos batas harian tapi belum selesai

const kirimBalasan = async (chatId, s) => {
	if (!s.antre.length || Date.now() < s.diamSampai) return simpan(chatId, s);
	const cfg = await ambilPengaturan();
	if (cfg.mode !== 'uji' && cfg.mode !== 'aktif') return;
	const kontak = s.kontak?.nilai;
	const nama = kontak?.nama;
	const diam = async (alasan) => {
		s.antre = [];
		await simpan(chatId, s);
		catat('diabaikan', chatId, { nama, alasan });
	};

	const nonaktif = await alasanNonaktif(cfg, Date.now());
	if (nonaktif) return diam(nonaktif);

	s.balasan = s.balasan.filter((t) => Date.now() - t < JAM);
	const batas = s.balasan.length >= cfg.maks_per_jam ? 'batas balasan per chat per jam'
		: (await balasan24Jam()) + berjalan >= cfg.maks_per_hari ? 'batas balasan harian' : null;
	if (batas) {
		logger.warn(`WA AI: chat ${chatId} tidak dibalas (${batas})`);
		const ringkasan = s.antre.join(' / ');
		await diam(batas);
		// Jangan diam begitu saja: pemilik diberi tahu; per jam = pengirim juga diberi kalimat serah-terima.
		await teruskan(chatId, s, { nama, ringkasan, alasan: batas, kirimPesan: batas !== 'batas balasan harian' });
		return;
	}
	// Dipesan tanpa await sejak cek di atas: chat serentak tidak bisa sama-sama lolos batas harian.
	s.slot = true;
	berjalan += 1;

	// Acuan: riwayat chat di WAHA. Menangkap balasan pemilik yang event webhook-nya
	// terlewat atau datang dengan jid lain, dan memberi AI konteks percakapan yang utuh.
	const dariWaha = await riwayatWaha(s);
	const aksi = s.aksi;
	if (dariWaha) {
		if (pemilikBaru(s, dariWaha, cfg)) return diam(alasanPemilik(s));
		// Pernah diajak bicara pemilik walau tak ada di buku kontak: AI ikut diam bila kontak tersimpan diam.
		// Nomor baru (nomor pribadi) TIDAK ikut diberikan: hanya untuk kontak di buku kontak atau aturan per nomor.
		// Kecuali pemilik sendiri menekan "Lanjutkan dengan AI" untuk chat ini.
		if (aksi === 'ai' && cfg.mode === 'aktif' && s.nomor && !s.ambilAlih && pesanPemilik(s, dariWaha).length
			&& tindakan(cfg, s.nomor, true).aksi === 'diam') return diam('pernah Anda balas');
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
		tambahRiwayat(s, 'user', antre);
		await simpan(chatId, s);
		const pesan = dariWaha ? keLLM(dariWaha, antre, s, cfg.belajar?.ingatan !== false) : s.riwayat;
		ket = dariWaha ? `konteks: ${pesan.length} giliran dari riwayat WAHA` : 'riwayat WAHA tidak tersedia, konteks cadangan';
		if (dariWaha && pesan[0]?.content.startsWith('(Catatan percakapan lama')) ket += ' + ingatan lama';

		if (cfg.jalur_cepat) {
			jawaban = await akunWa.jawabCepat(s.nomor, antre)
				.catch((e) => logger.warn(`WA AI: jalur cepat gagal, lanjut ke LLM: ${e.message}`)) || null;
			if (jawaban) ket = 'jalur cepat: data aplikasi tanpa LLM';
		}
		if (!jawaban) try {
			const contoh = await contohMirip(cfg, antre, s.jid);
			if (contoh.length) ket += ` + ${contoh.length} contoh mirip`;
			jawaban = await tanyaLLM(pesan, personaDengan(cfg), kontak, await susunAlat(chatId, s, kontak, pesan), belajar.catatanContoh(contoh));
		} catch (e) {
			if (!cfg.balasan_cadangan && !alih) {
				catat('gagal', chatId, { nama, alasan: e.message });
				logger.warn(`WA AI: LLM gagal (${e.message}), tanpa balasan cadangan`);
				return simpan(chatId, s);
			}
			logger.warn(`WA AI: LLM gagal (${e.message}), memakai balasan cadangan`);
			jawaban = cfg.balasan_cadangan || null;
			ket = 'cadangan';
		}

		if (jawaban && /\[DIAM\]/i.test(jawaban)) {
			jawaban = null;
			if (!alih) {
				catat('diam_ai', chatId, { nama, alasan: ket });
				return simpan(chatId, s);
			}
		}
	}
	const teks = [jawaban, alih].filter(Boolean).join('\n\n');

	// Pemilik membalas selama LLM berpikir.
	if (Date.now() < s.diamSampai) return;

	const body = { session: session(), chatId: s.chatId };
	for (const path of ['/api/sendSeen', '/api/startTyping']) {
		try { await waha(path, body); } catch { /* abaikan */ }
	}
	await new Promise((r) => setTimeout(r, 3000 + Math.random() * 5000));
	try { await waha('/api/stopTyping', body); } catch { /* abaikan */ }
	if (Date.now() < s.diamSampai) return; // pemilik membalas saat "mengetik"
	// Cek terakhir langsung ke WAHA: pemilik bisa membalas selama LLM berpikir tanpa webhook sampai.
	const terkini = await riwayatWaha(s);
	if (terkini && pemilikBaru(s, terkini, cfg)) return diam('pemilik membalas saat AI menyiapkan jawaban');
	await kirimTeks(s.chatId, teks);
	s.kiriman = [...s.kiriman, { teks: teks.trim(), waktu: Date.now() }].slice(-20);
	if (alih) s.alihTerakhir = Date.now();
	s.balasan.push(Date.now());

	if (!jawaban) catat('dialihkan', chatId, { nama, teks });
	else {
		catat('dibalas', chatId, { nama, teks, alasan: alih ? `${ket} + nomor baru` : ket });
		tambahRiwayat(s, 'assistant', teks);
	}
	await simpan(chatId, s);
};

const balas = async (chatId) => {
	const s = await ambil(chatId);
	clearTimeout(s.timer);
	s.timer = null;
	// LLM di CPU bisa >1 menit: jangan biarkan dua balasan berjalan bersamaan (dobel kirim, riwayat rusak).
	if (s.sibuk) return jadwalkan(chatId, s, 1);
	s.sibuk = true;
	try {
		s.jadwal = null;
		await kirimBalasan(chatId, s);
	} finally {
		s.sibuk = false;
		if (s.slot) berjalan -= 1;
		s.slot = false;
	}
};

const pasangTimer = (chatId, s, ms) => {
	clearTimeout(s.timer);
	s.timer = setTimeout(() => balas(chatId).catch((e) => {
		catat('gagal', chatId, { alasan: e.message });
		logger.error(`WA AI: gagal membalas ${chatId}:`, e.message);
	}), Math.max(0, ms));
	s.timer.unref?.();
};

const jadwalkan = (chatId, s, menit) => {
	s.jadwal = Date.now() + menit * MENIT;
	pasangTimer(chatId, s, menit * MENIT);
	return simpan(chatId, s);
};

// Tombol "Lanjutkan dengan AI" di halaman pengelola: akhiri masa diam chat ini dan
// jawab sekarang pesan masuk yang belum terjawab (sesudah kiriman terakhir dari nomor ini).
const lanjutkanAi = async (chatId) => {
	const s = await ambil(chatId);
	if (!s.chatId) throw Object.assign(new Error('Chat ini belum pernah masuk ke WhatsApp AI'), { status: 404 });
	s.diamSampai = 0;
	s.ambilAlih = Date.now();
	const riwayat = await riwayatWaha(s);
	if (riwayat) {
		let i = riwayat.length;
		while (i > 0 && !riwayat[i - 1].fromMe) i -= 1;
		const belum = riwayat.slice(i).map((m) => String(m.body || '').trim()).filter(Boolean);
		if (belum.length) s.antre = belum.slice(-MAKS_ANTRE);
	}
	const n = s.antre.length;
	catat('ambil_alih', chatId, { nama: s.kontak?.nilai?.nama, alasan: n ? `AI melanjutkan, ${n} pesan akan dijawab` : 'AI melanjutkan; menunggu pesan berikutnya' });
	if (n) await jadwalkan(chatId, s, 0);
	else await simpan(chatId, s);
	return { antre: n };
};

// --- Sesi WAHA (diisi pemantau sesi) ---

let saya = null; // me dari status sesi: { id: '628…@c.us', lid: '…@lid' }

const nomorDari = (id) => String(id || '').split('@')[0];

const keDiriSendiri = (p, nomor) => p.to === p.from
	|| Boolean(saya && (nomor === nomorDari(saya.id) || [saya.id, saya.lid].filter(Boolean).includes(p.to)));

const jalankanPerintah = async (jid, teks) => {
	const cmd = parsePerintah(teks);
	if (!cmd) return;
	const nilai = await aturPaksa(cmd.status, cmd.durasi);
	catat('perintah', jid, { teks, alasan: ringkasPaksa(nilai) });
	await kirimTeks(jid, ringkasPaksa(nilai));
};

const terima = async (body) => {
	const cfg = await ambilPengaturan();
	if (cfg.mode !== 'uji' && cfg.mode !== 'aktif') return;
	if (body?.event !== 'message.any' || !body.payload) return;
	const p = body.payload;
	const now = Date.now();

	if (chat.size > 500) {
		for (const [k, v] of chat) {
			if (!v.timer && !v.sibuk && now - v.terakhir > 24 * JAM) chat.delete(k);
		}
	}

	const asal = p.fromMe ? p.to : p.from;
	if (typeof asal !== 'string' || !(asal.endsWith('@c.us') || asal.endsWith('@lid'))) return;
	if (p.fromMe && p.source === 'api') return; // balasan bot sendiri

	const nomor = await keNomor(asal);
	if (p.fromMe && keDiriSendiri(p, nomor)) return jalankanPerintah(asal, teksPesan(p));

	const chatId = nomor ? `${nomor}@c.us` : asal;
	const s = await ambil(chatId);
	s.jid.add(asal);
	s.terakhir = now;
	let teks = teksPesan(p);

	if (p.fromMe) {
		// Pemilik mengetik dari HP: diam dulu. Pesan yang belum dijawab AI dianggap sudah dijawab pemilik.
		s.diamSampai = now + cfg.diam_jam * JAM;
		s.pemilikTerakhir = now;
		s.ambilAlih = 0; // pemilik mengetik lagi: kembali ke aturan biasa
		clearTimeout(s.timer);
		s.timer = null;
		s.jadwal = null;
		if (s.antre.length) tambahRiwayat(s, 'user', s.antre.join('\n'));
		s.antre = [];
		// Hanya chat yang memang dilayani AI yang riwayatnya disimpan.
		if (teks && s.riwayat.length) tambahRiwayat(s, 'assistant', teks);
		await simpan(chatId, s);
		catat('pemilik_membalas', chatId);
		return;
	}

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
	// Pesan suara ditranskripsi hanya untuk chat yang memang dilayani; gagal = tetap "[mengirim pesan suara]".
	if (!String(p.body || '').trim() && adalahSuara(p)) {
		try {
			const hasil = await transkripsi(p);
			if (hasil) {
				teks = `[pesan suara] ${hasil}`;
				s.transkrip = [...s.transkrip, { id: p.id, ts: p.timestamp, teks }].slice(-10);
			}
		} catch (e) {
			logger.warn(`WA AI: transkripsi pesan suara ${chatId} gagal: ${e.message}`);
		}
	}
	// Gambar dibaca model visi (±15 dtk, berbagi slot dengan Gema): tidak saat masa diam pemilik.
	if (adalahGambar(p) && now >= s.diamSampai) {
		try {
			const hasil = await jelaskanGambar(p);
			if (hasil) {
				const keterangan = String(p.body || '').trim() ? `${teks}\n` : '';
				teks = `${keterangan}[gambar] ${hasil}`;
				s.transkrip = [...s.transkrip, { id: p.id, ts: p.timestamp, teks }].slice(-10);
			}
		} catch (e) {
			logger.warn(`WA AI: membaca gambar ${chatId} gagal: ${e.message}`);
		}
	}
	if (!teks) return;

	if (now < s.diamSampai) {
		// Tetap masuk riwayat cadangan agar AI paham konteks saat masa diam usai.
		tambahRiwayat(s, 'user', teks);
		await simpan(chatId, s);
		return catat('diabaikan', chatId, { nama: info?.nama, teks, alasan: alasanPemilik(s) });
	}

	// Hanya dipanggil saat orang itu mengirim chat; tidak ada kiriman massal ke daftar kontak.
	s.aksi = t.aksi;
	s.nomor = nomor;
	s.chatId = asal; // balas ke jid tempat pesan terakhir datang
	s.antre.push(teks);
	if (s.antre.length > MAKS_ANTRE) s.antre.shift();
	catat('masuk', chatId, { nama: info?.nama, teks });
	// Percakapan yang sudah dijawab AI (30 menit terakhir) tidak perlu menunggu pemilik lagi.
	const lanjut = s.balasan.some((x) => now - x < 30 * MENIT);
	// Jalur cepat: akun desa/kecamatan menanyakan data dengan pola jelas → tanpa jeda (pengaman lain tetap berlaku).
	const cepat = cfg.jalur_cepat && t.aksi !== 'alihkan'
		&& await akunWa.siapCepat(nomor, s.antre.join('\n')).catch((e) => logger.warn(`WA AI: cek jalur cepat gagal: ${e.message}`));
	await jadwalkan(chatId, s, cepat ? 0 : lanjut ? cfg.jeda_lanjut_menit : cfg.jeda_menit);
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

// PIC ASTA DESA di DPMD: nomornya dibaca dari buku kontak pemilik, tidak ditanam di repo.
const NAMA_PIC_ASTA = 'ayu dpmd';
let picAsta = null; // { pada, nomor|null }
const nomorPicAsta = async () => {
	if (picAsta && Date.now() - picAsta.pada < 60 * 60 * 1000) return picAsta.nomor;
	try {
		const k = (await daftarKontak()).find((x) => x.nama.trim().toLowerCase() === NAMA_PIC_ASTA);
		picAsta = { pada: Date.now(), nomor: k?.nomor || null };
	} catch (e) {
		logger.warn(`WA AI: gagal membaca kontak PIC ASTA DESA: ${e.message}`);
		return picAsta?.nomor || null;
	}
	return picAsta.nomor;
};
const _resetPicAsta = () => { picAsta = null; };

// Uji mutu memakai alat sungguhan sebagai pengirim tak dikenal: alat baca dijalankan, alat yang
// mengubah sesuatu (catat reset sandi, teruskan, ingat) hanya dicatat sebagai "dipanggil".
const ALAT_BACA = new Set(['panduan_aplikasi', 'kontak_admin_desa', 'cek_asta_desa']);

// gaya/belajar = isi draf di halaman (belum disimpan); kosong = pakai yang tersimpan.
const ujiJawaban = async (pesan, persona, { denganAlat = false, gaya, belajar: bel } = {}) => {
	const cfg = { ...(await ambilPengaturan()) };
	if (gaya !== undefined) cfg.gaya = gaya;
	if (bel) cfg.belajar = { ...cfg.belajar, ...bel };
	const dipanggil = [];
	let alat = null;
	if (denganAlat) {
		alat = await susunAlat('uji@c.us', { nomor: '', catatan: '', chatId: null }, null);
		for (const [nama, asli] of Object.entries(alat.peta)) {
			alat.peta[nama] = async (args) => {
				dipanggil.push(nama);
				return ALAT_BACA.has(nama) ? asli(args) : '(uji: alat tidak dijalankan, anggap berhasil)';
			};
		}
	}
	// Sama dengan balasan sungguhan: profil gaya + contoh mirip ikut, agar uji mutu juga menguji hasil belajar.
	const contoh = await contohMirip(cfg, pesan);
	const jawaban = await tanyaLLM([{ role: 'user', content: String(pesan).slice(0, 1000) }], personaDengan(cfg, persona || cfg.persona), null, alat, belajar.catatanContoh(contoh));
	return { jawaban, diam: /\[DIAM\]/i.test(jawaban), alat: dipanggil, contoh };
};

const ringkasan = async () => ({
	paksa: await ambilPaksa(),
	balasan_24jam: await balasan24Jam(),
	permintaan_menunggu: await akunWa.jumlahMenunggu(),
});

// --- Latar: pemantau sesi, pemulihan jadwal setelah restart, pembersihan ---

// Tiga sampel beruntun (±6 menit) sebelum peringatan, agar restart WAHA singkat tidak memicu push.
const pantauSesi = async () => {
	const cfg = await ambilPengaturan();
	if ((cfg.mode !== 'uji' && cfg.mode !== 'aktif') || !process.env.WAHA_URL) return alerts.periksa(KUNCI_ALERT, false);
	let st = null;
	let galat = null;
	try {
		st = await statusWaha();
		if (st.me?.id) saya = st.me;
	} catch (e) {
		galat = e.message;
	}
	alerts.periksa(KUNCI_ALERT, st?.status !== 'WORKING', {
		level: 'critical',
		kategori: 'aplikasi',
		title: 'Sesi WhatsApp AI terputus',
		message: galat ? `WAHA tidak bisa dihubungi (${galat}). AI tidak membalas chat.` : `Status sesi WAHA: ${st?.status || '?'}. AI tidak membalas chat.`,
		dampak: 'Chat WhatsApp tidak dibalas AI sampai sesi tersambung lagi.',
		mitigasi: 'Buka menu WhatsApp AI di sidebar superadmin, lalu restart sesi atau pindai ulang QR dari HP.',
	});
};

// Balasan yang terjadwal sebelum restart dilanjutkan; yang sudah lewat >30 menit dibatalkan (pemilik mungkin sudah membalas).
const pulihkanJadwal = async () => {
	const baris = await kueri('SELECT chat_id FROM wa_ai_chat WHERE jadwal_balas IS NOT NULL');
	for (const { chat_id: chatId } of baris) {
		const s = await ambil(chatId);
		if (!s.jadwal || s.timer) continue;
		if (Date.now() - s.jadwal > 30 * MENIT) {
			s.jadwal = null;
			s.antre = [];
			await simpan(chatId, s);
			catat('diabaikan', chatId, { alasan: 'jadwal terlewat saat backend mati' });
		} else {
			pasangTimer(chatId, s, s.jadwal - Date.now());
		}
	}
};

const bersihkan = async () => {
	await jalankan(`DELETE FROM wa_ai_chat WHERE diperbarui < NOW() - INTERVAL '${SIMPAN_HARI} days' AND jadwal_balas IS NULL`);
	await jalankan(`DELETE FROM wa_ai_jejak WHERE waktu < NOW() - INTERVAL '${SIMPAN_HARI} days'`);
	// Pertanyaan tanpa panduan: cukup 90 hari sebagai bahan menulis dokumen alur.
	await jalankan("DELETE FROM wa_ai_tak_terjawab WHERE waktu < NOW() - INTERVAL '90 days'");
};

// --- Ringkasan harian ke chat nomor sendiri (19.00 WIB) ---

const KUNCI_RINGKASAN = 'wa_ai_ringkasan_terakhir';
const JAM_RINGKASAN = 19;
const tanggalWib = (ms) => new Date(ms + 7 * JAM).toISOString().slice(0, 10);

const susunRingkasan = async () => {
	const per = await kueri(`SELECT jenis, COUNT(*)::int AS n, COUNT(DISTINCT chat_id)::int AS c FROM wa_ai_jejak
		WHERE waktu > NOW() - INTERVAL '24 hours' GROUP BY jenis`);
	const hit = (j, k = 'n') => per.find((x) => x.jenis === j)?.[k] || 0;
	// Diteruskan ke pemilik dan belum ia balas sesudahnya.
	const tunggu = await kueri(`SELECT DISTINCT ON (t.chat_id) t.chat_id, t.nama, t.teks FROM wa_ai_jejak t
		WHERE t.jenis = 'diteruskan' AND t.waktu > NOW() - INTERVAL '24 hours'
		  AND NOT EXISTS (SELECT 1 FROM wa_ai_jejak p WHERE p.chat_id = t.chat_id AND p.jenis = 'pemilik_membalas' AND p.waktu > t.waktu)
		ORDER BY t.chat_id, t.waktu DESC LIMIT 10`);
	const reset = await akunWa.jumlahMenunggu();
	if (!hit('masuk') && !tunggu.length && !reset) return null;
	const baris = [
		'📋 Ringkasan WhatsApp AI (24 jam terakhir)',
		`• ${hit('masuk', 'c')} orang chat · ${hit('dibalas')} dibalas AI · ${hit('dialihkan')} diberi nomor baru · ${hit('diteruskan', 'c')} diteruskan ke Anda`,
	];
	if (tunggu.length) {
		baris.push('• Menunggu balasan Anda:');
		for (const t of tunggu) baris.push(`  - ${t.nama || `+${nomorDari(t.chat_id)}`}${t.teks ? `: "${String(t.teks).slice(0, 80)}"` : ''}`);
	}
	if (reset) baris.push(`• Permintaan reset sandi menunggu persetujuan: ${reset}`);
	baris.push('Kirim "AI off" ke chat ini untuk menjeda AI.');
	return baris.join('\n');
};

let ringkasanTerakhir; // tanggal WIB ringkasan terakhir (cache dari app_settings)

const periksaRingkasan = async () => {
	const cfg = await ambilPengaturan();
	if (cfg.mode === 'mati' || cfg.ringkasan_harian === false || !saya?.id) return;
	const now = Date.now();
	const hari = tanggalWib(now);
	if (new Date(now + 7 * JAM).getUTCHours() < JAM_RINGKASAN) return;
	if (ringkasanTerakhir === undefined) {
		ringkasanTerakhir = (await prisma.app_settings.findUnique({ where: { setting_key: KUNCI_RINGKASAN } }))?.setting_value || null;
	}
	if (ringkasanTerakhir === hari) return;
	// Ditandai dulu: restart atau galat kirim tidak boleh membuat ringkasan terkirim dua kali.
	ringkasanTerakhir = hari;
	await prisma.app_settings.upsert({
		where: { setting_key: KUNCI_RINGKASAN },
		update: { setting_value: hari, updated_at: new Date() },
		create: { setting_key: KUNCI_RINGKASAN, setting_value: hari, description: 'Tanggal ringkasan harian WhatsApp AI terakhir', updated_at: new Date() },
	});
	const teks = await susunRingkasan();
	if (teks) await kirimTeks(saya.id, teks);
};

let mulai = false;
const start = () => {
	if (mulai) return;
	mulai = true;
	const aman = (nama, fn) => () => fn().catch((e) => logger.warn(`WA AI: ${nama} gagal: ${e.message}`));
	setTimeout(aman('pemulihan jadwal', pulihkanJadwal), 15000).unref();
	setTimeout(aman('pemantau sesi', pantauSesi), 30000).unref();
	setInterval(aman('pemantau sesi', pantauSesi), 2 * MENIT).unref();
	setInterval(aman('pembersihan', bersihkan), 6 * JAM).unref();
	setInterval(aman('ringkasan harian', periksaRingkasan), MENIT).unref();
	// Indeks contoh dari riwayat: dibangun pertama kali ±5 menit setelah start, lalu tiap malam 01.00–04.59 WIB.
	setTimeout(aman('indeks contoh', () => belajar.periksaIndeks()), 5 * MENIT).unref();
	setInterval(aman('indeks contoh', () => belajar.periksaIndeks()), 15 * MENIT).unref();
};

const _reset = () => {
	for (const s of chat.values()) clearTimeout(s.timer);
	chat.clear();
	memuat.clear();
	petaLid.clear();
	paksa = undefined;
	ringkasanTerakhir = undefined;
	pushTerakhir.clear();
	saya = null;
	berjalan = 0;
};

module.exports = {
	terima, jejakTerbaru, lanjutkanAi, statusWaha, qrWaha, restartWaha, daftarKontak, ujiJawaban, ringkasan, aturPaksa, ringkasPaksa,
	start, pantauSesi, pulihkanJadwal, periksaRingkasan, susunRingkasan, dalamJamNonaktif, parsePerintah, kirimTeks, catat, _reset, _resetPicAsta,
	// Dipakai waAiBelajar.service (indeks contoh) dan tes.
	wahaGet, session, keLLM, personaDengan,
};
