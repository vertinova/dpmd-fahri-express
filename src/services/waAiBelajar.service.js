/**
 * WhatsApp AI belajar dari riwayat chat pemilik (WAHA). Bukan melatih model; AI diberi bahan:
 * - indeks contoh "pesan masuk → balasan yang diketik pemilik" (tabel wa_ai_contoh), dibangun ulang
 *   tiap malam; saat membalas, beberapa contoh yang mirip ditiru gayanya;
 * - draf profil gaya menulis yang disusun Gema dari contoh itu, disunting & disimpan pemilik
 *   di pengaturan (field `gaya`), lalu ditempel statis ke persona.
 * Ingatan per kontak (riwayat lama dengan orang yang sama) ada di waAi.service (keLLM).
 *
 * Privasi: contoh berasal dari chat orang lain, jadi pasangan yang memuat angka panjang, tautan,
 * surel, atau nominal dibuang saat dibangun, chat grup tidak dipakai, dan kolom chat hanya sha1 jid.
 */

const crypto = require('crypto');
const prisma = require('../config/prisma');
const logger = require('../utils/logger');
const { kueri, jalankan } = require('../config/sqlMentah');

const MENIT = 60000;
const JAM = 60 * MENIT;
const KUNCI_INDEKS = 'wa_ai_belajar_indeks';
const KUNCI_DRAF = 'wa_ai_gaya_draf';
const MAKS_PESAN_CHAT = 1000;
const JEDA_JAWAB = 6 * JAM; // ketikan pemilik lebih lama dari ini setelah pesan masuk bukan jawabannya
const MAKS_MASUK = 400;
const MAKS_BALASAN = 250;
const MAKS_CONTOH = 4;

// Data yang tidak boleh terbawa ke chat orang lain: angka panjang (HP, rekening, NIK, nominal), tautan, surel, rupiah.
const RAHASIA = /\d{5,}|\d{2,}[\s.,-]\d{3,}|https?:\/\/|www\.|[^\s@]+@[^\s@]+\.\w|\brp\.?\s?\d/i;

// Balasan yang menyebut orang dengan panggilan + nama ("ke Kang Ical"): nama itu terbawa ke chat lain
// dan pernah membuat AI mengaku asisten orang itu. Nama berhuruf kecil lolos; aturan tetap persona menjaga sisanya.
// Tanpa modifier (?i:) — node produksi lebih lama dari v24 dan menolaknya.
const SEBUT_NAMA = /\b(?:[Kk]ang|[Aa]kang|[Tt]eh|[Tt]eteh|[Aa]a|[Mm]ang|[Bb]i|[Nn]eng|[Mm]as|[Mm]bak|[Mm]ba|[Bb]ang|[Kk]ak|[Pp]ak|[Bb]apak|[Bb]u|[Ii]bu|[Oo]m|[Tt]ante)\s+[A-Z][a-z]{2,}/;

const KATA_UMUM = new Set(`yang dan di ke dari ini itu aja saja sih nih dong deh kok ya iya yah ga gak nggak enggak tidak
bisa ada apa mau sudah udah belum juga atau untuk buat sama dengan lagi kalau kalo jadi tapi terus trus pak bu bapak ibu mas mbak
teh kang om tante kak bang saya aku kamu kmu sya ane gue gua anda nya kan lah pun mah atuh weh tah`.split(/\s+/));

const mdtk = (t) => (t > 1e12 ? t : t * 1000);
const hashChat = (jid) => crypto.createHash('sha1').update(String(jid)).digest('hex');
const pribadi = (jid) => /@(c\.us|lid|s\.whatsapp\.net)$/.test(jid);

/** Kata kunci pencarian: huruf/angka saja (aman untuk to_tsquery), tanpa kata umum & angka murni. */
const kataKunci = (teks) => [...new Set(String(teks || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ')
	.split(/\s+/).filter((k) => k.length >= 3 && !KATA_UMUM.has(k) && !/^\d+$/.test(k)))].slice(0, 12);

/**
 * Pasangan "pesan masuk → balasan yang diketik pemilik" dari riwayat satu chat (fungsi murni, diuji).
 * Pesan masuk berturut-turut digabung, begitu pula ketikan pemilik; kiriman bot (source 'api')
 * memutus pasangan karena itu bukan jawaban pemilik.
 */
const pasanganDari = (pesan) => {
	const hasil = [];
	let masuk = [];
	let waktuMasuk = 0;
	let balasan = [];
	let waktuBalas = 0;
	const tutup = () => {
		const m = masuk.join('\n').slice(-MAKS_MASUK).trim();
		const b = balasan.join('\n').trim();
		if (m.length >= 2 && b && b.length <= MAKS_BALASAN && !RAHASIA.test(m) && !RAHASIA.test(b)) {
			hasil.push({ masuk: m, balasan: b, waktu: waktuBalas });
		}
		masuk = [];
		balasan = [];
	};
	for (const p of [...pesan].filter((x) => Number.isFinite(x?.timestamp)).sort((a, b) => a.timestamp - b.timestamp)) {
		const teks = String(p.body || '').trim();
		const waktu = mdtk(p.timestamp);
		if (p.fromMe && p.source === 'api') { tutup(); continue; }
		if (!teks) continue;
		if (!p.fromMe) {
			if (balasan.length) tutup();
			masuk.push(teks);
			waktuMasuk = waktu;
		} else if (masuk.length) {
			if (!balasan.length && waktu - waktuMasuk > JEDA_JAWAB) { masuk = []; continue; }
			balasan.push(teks);
			waktuBalas = waktu;
		}
	}
	if (balasan.length) tutup();
	return hasil;
};

const ambilSetelan = async (kunci) => {
	const b = await prisma.app_settings.findUnique({ where: { setting_key: kunci } });
	try { return b ? JSON.parse(b.setting_value) : null; } catch { return null; }
};
const simpanSetelan = (kunci, nilai, keterangan) => prisma.app_settings.upsert({
	where: { setting_key: kunci },
	update: { setting_value: JSON.stringify(nilai), updated_at: new Date() },
	create: { setting_key: kunci, setting_value: JSON.stringify(nilai), description: keterangan, updated_at: new Date() },
});

// --- Indeks contoh ---

const bangun = async () => {
	const { wahaGet, session } = require('./waAi.service'); // dimuat saat dipakai: hindari require melingkar
	const t0 = Date.now();
	const jid = [];
	for (let off = 0; off < 20000; off += 100) {
		const c = await wahaGet(`/api/${session()}/chats?limit=100&offset=${off}`);
		if (!Array.isArray(c)) break;
		jid.push(...c.map((x) => String(x?.id?._serialized || x?.id || '')).filter(pribadi));
		if (c.length < 100) break;
	}
	const baris = [];
	let gagal = 0;
	for (const j of jid) {
		try {
			const m = await wahaGet(`/api/${session()}/chats/${encodeURIComponent(j)}/messages?limit=${MAKS_PESAN_CHAT}&sortBy=timestamp&sortOrder=asc&downloadMedia=false`);
			if (!Array.isArray(m)) continue;
			const h = hashChat(j);
			for (const p of pasanganDari(m)) baris.push([h, p.masuk, p.balasan, p.waktu]);
		} catch {
			gagal += 1;
		}
	}
	// WAHA bermasalah: pertahankan indeks lama daripada menggantinya dengan yang kosong/bolong.
	if (!jid.length || gagal > jid.length / 2) throw new Error(`riwayat WAHA tidak terbaca (${gagal} dari ${jid.length} chat gagal)`);
	await prisma.$transaction(async (tx) => {
		await jalankan('DELETE FROM wa_ai_contoh', [], tx);
		for (let i = 0; i < baris.length; i += 200) {
			const potong = baris.slice(i, i + 200);
			await jalankan(`INSERT INTO wa_ai_contoh (chat, masuk, balasan, waktu) VALUES ${potong.map(() => '(?, ?, ?, ?)').join(', ')}`, potong.flat(), tx);
		}
	}, { timeout: 5 * MENIT });
	const status = { jumlah: baris.length, chat: jid.length, gagal, waktu: Date.now(), durasi_ms: Date.now() - t0 };
	await simpanSetelan(KUNCI_INDEKS, status, 'Status indeks contoh balasan WhatsApp AI');
	logger.info(`WA AI: indeks contoh ${baris.length} pasangan dari ${jid.length} chat (${Math.round(status.durasi_ms / 1000)} dtk, ${gagal} gagal)`);
	return status;
};

let membangun = null;
/** Bangun ulang indeks; panggilan serentak berbagi satu proses. */
const bangunIndeks = () => {
	if (!membangun) {
		membangun = bangun()
			.catch(async (e) => {
				const lama = await ambilSetelan(KUNCI_INDEKS).catch(() => null);
				await simpanSetelan(KUNCI_INDEKS, { ...(lama || {}), galat: e.message, waktu_galat: Date.now() }, 'Status indeks contoh balasan WhatsApp AI').catch(() => {});
				throw e;
			})
			.finally(() => { membangun = null; });
	}
	return membangun;
};

const jamWib = (ms) => new Date(ms + 7 * JAM).getUTCHours();

/** Dipanggil berkala: bangun saat belum pernah ada, atau sekali tiap malam 01.00–04.59 WIB. */
const periksaIndeks = async (sekarang = Date.now()) => {
	if (membangun) return false;
	const s = await ambilSetelan(KUNCI_INDEKS);
	const terakhir = Math.max(s?.waktu || 0, s?.waktu_galat || 0);
	const perlu = !s?.waktu ? sekarang - terakhir > JAM : jamWib(sekarang) >= 1 && jamWib(sekarang) < 5 && sekarang - terakhir > 20 * JAM;
	if (!perlu) return false;
	await bangunIndeks();
	return true;
};

/** Contoh balasan pemilik untuk pesan yang mirip, tidak dari chat yang sedang dibalas. */
const cariContoh = async (pesan, kecualiJid = [], maks = MAKS_CONTOH) => {
	const kata = kataKunci(pesan);
	if (!kata.length) return [];
	const kecuali = [...new Set(kecualiJid.map(hashChat))];
	const q = kata.join(' | ');
	const baris = await kueri(
		`SELECT masuk, balasan FROM wa_ai_contoh WHERE cari @@ to_tsquery('simple', ?)${kecuali.length ? ` AND chat NOT IN (${kecuali.map(() => '?').join(', ')})` : ''}
		 ORDER BY ts_rank(cari, to_tsquery('simple', ?)) DESC, waktu DESC LIMIT 40`,
		[q, ...kecuali, q],
	);
	// Satu kata umum yang sama belum berarti mirip: pesan berkata kunci ≥2 butuh ≥2 yang cocok.
	const minimal = Math.min(2, kata.length);
	const hasil = [];
	const sudah = new Set();
	for (const b of baris) {
		const cocok = kataKunci(b.masuk).filter((k) => kata.includes(k)).length;
		const kunci = b.balasan.toLowerCase();
		if (cocok < minimal || sudah.has(kunci) || SEBUT_NAMA.test(b.balasan)) continue;
		sudah.add(kunci);
		hasil.push({ masuk: b.masuk, balasan: b.balasan, cocok });
	}
	return hasil.sort((a, b) => b.cocok - a.cocok).slice(0, maks);
};

/** Bagian prompt sistem untuk contoh (kosong bila tak ada). */
const catatanContoh = (contoh) => (contoh?.length
	? `Contoh cara pemilik nomor dulu membalas pesan yang mirip (dari percakapan dengan orang LAIN). Tiru gaya, panjang, dan sikapnya saja. JANGAN menyalin nama, tempat, angka, janji, atau fakta dari contoh ini, dan jangan menyebut bahwa ada contoh.\n${contoh.map((c) => `- Pesan: "${c.masuk.slice(-200).replace(/\s+/g, ' ')}" → Pemilik: "${c.balasan.replace(/\s+/g, ' ')}"`).join('\n')}`
	: '');

// --- Draf profil gaya (Gema) ---

const PERINTAH_GAYA = `Kamu menganalisis gaya menulis seseorang di WhatsApp. Di bawah ada contoh pesan yang ia terima dan balasan yang ia ketik sendiri.
Susun profil gaya menulisnya dalam 8–12 butir pendek berbahasa Indonesia (awali tiap butir dengan "- "), mencakup: panjang balasan, sapaan dan panggilan yang dipakai, campuran bahasa (Indonesia/Sunda/Jawa/Inggris), singkatan dan ejaan khas, emoji dan tanda baca, cara membuka dan menutup, cara menunda atau menolak, dan nadanya. Sertakan beberapa frasa khas yang sering ia pakai dalam tanda kutip.
JANGAN menyebut nama orang, nomor, tempat, instansi, atau isi urusan tertentu. Tulis butirnya saja tanpa pembuka atau penutup.`;

const susunGaya = async () => {
	const url = process.env.GEMA_LLM_URL;
	if (!url) throw new Error('GEMA_LLM_URL belum diisi');
	// ±150 pasangan ≈ 4 rb token: muat di konteks Gema dan selesai ±1 menit di CPU.
	const sampel = await kueri('SELECT masuk, balasan FROM wa_ai_contoh ORDER BY random() LIMIT 150');
	if (sampel.length < 20) throw new Error('contoh dari riwayat belum cukup; perbarui indeks dulu');
	const bahan = sampel.map((c) => `Pesan: ${c.masuk.slice(-120).replace(/\s+/g, ' ')}\nBalasan: ${c.balasan.slice(0, 160).replace(/\s+/g, ' ')}`).join('\n\n');
	const headers = { 'Content-Type': 'application/json' };
	if (process.env.GEMA_LLM_KEY) headers.Authorization = `Bearer ${process.env.GEMA_LLM_KEY}`;
	const r = await fetch(`${url.replace(/\/$/, '')}/chat/completions`, {
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: process.env.GEMA_LLM_MODEL || 'gemma-4-26b-a4b',
			messages: [{ role: 'system', content: PERINTAH_GAYA }, { role: 'user', content: bahan }],
			temperature: 0.2,
			max_tokens: 600,
			stream: false,
			chat_template_kwargs: { enable_thinking: false },
		}),
		signal: AbortSignal.timeout(5 * MENIT),
	});
	if (!r.ok) throw new Error(`LLM HTTP ${r.status}`);
	const teks = (await r.json()).choices?.[0]?.message?.content?.trim();
	if (!teks) throw new Error('LLM mengembalikan jawaban kosong');
	return teks.slice(0, 2000);
};

let menyusun = null;
/** Mulai menyusun draf di latar (±1–2 menit); hasil dibaca lewat statusBelajar(). */
const mulaiSusunGaya = async () => {
	if (menyusun) return { status: 'berjalan' };
	await simpanSetelan(KUNCI_DRAF, { status: 'berjalan', mulai: Date.now() }, 'Draf profil gaya WhatsApp AI');
	menyusun = susunGaya()
		.then((teks) => simpanSetelan(KUNCI_DRAF, { status: 'selesai', teks, waktu: Date.now() }, 'Draf profil gaya WhatsApp AI'))
		.catch((e) => {
			logger.warn(`WA AI: draf gaya gagal: ${e.message}`);
			return simpanSetelan(KUNCI_DRAF, { status: 'gagal', galat: e.message, waktu: Date.now() }, 'Draf profil gaya WhatsApp AI');
		})
		.catch(() => {})
		.finally(() => { menyusun = null; });
	return { status: 'berjalan' };
};

const statusBelajar = async () => {
	const indeks = await ambilSetelan(KUNCI_INDEKS);
	let draf = await ambilSetelan(KUNCI_DRAF);
	// Backend dimulai ulang saat menyusun: status di DB masih "berjalan" padahal prosesnya hilang.
	if (draf?.status === 'berjalan' && !menyusun) draf = { ...draf, status: 'gagal', galat: 'terputus karena backend dimulai ulang' };
	return { indeks: { ...(indeks || {}), sedang: Boolean(membangun) }, gaya_draf: draf };
};

const _reset = () => { membangun = null; menyusun = null; };

module.exports = {
	pasanganDari, kataKunci, cariContoh, catatanContoh, bangunIndeks, periksaIndeks, mulaiSusunGaya, statusBelajar, hashChat, RAHASIA, _reset,
};
