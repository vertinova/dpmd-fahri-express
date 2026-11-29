/**
 * Balasan otomatis WhatsApp kantor DPMD (lewat WAHA) oleh LLM lokal Gema.
 *
 * Hanya membalas bila petugas belum membalas dalam N menit, dan hanya untuk
 * nomor yang TIDAK tersimpan di kontak HP (supaya keluarga/teman tidak pernah
 * dibalas AI). Serba aman-gagal: ragu = diam.
 *
 * Env dibaca saat dipanggil (bukan saat modul dimuat) agar tes bisa mengubahnya.
 */

const logger = require('../utils/logger');

const DIAM_JAM = 12;
const MAKS_BALASAN_PER_JAM = 4;
const MAKS_RIWAYAT = 10;
const MAKS_ANTRE = 10;
const MAKS_PANJANG_PESAN = 1000;
const JAM = 3600 * 1000;

const CADANGAN = 'Terima kasih, pesan Anda sudah kami terima. Petugas DPMD Kabupaten Bogor akan membalas pada jam layanan (Senin–Jumat, 07.30–16.00 WIB).';

// Konstanta statis: jangan sisipkan tanggal/nama agar cache prefix llama-server terpakai.
const PROMPT = `Kamu admin WhatsApp Dinas Pemberdayaan Masyarakat dan Desa (DPMD) Kabupaten Bogor yang membalas saat petugas belum sempat. Gayamu seperti admin kantor yang ramah di WhatsApp: santai tapi sopan, menyapa "Bapak/Ibu", singkat (1–3 kalimat), tanpa format Markdown, tanpa basa-basi panjang.

Cara menjawab:
- Pesan berisi sapaan saja (halo, pak, bu, punten, assalamualaikum, selamat pagi, dan sejenisnya): balas salamnya singkat dengan padanan yang pas ("punten" dijawab "Mangga", "assalamualaikum" dijawab "Waalaikumsalam", "halo" dijawab "Halo") lalu tanyakan "Ada yang bisa dibantu?"
- Pertanyaan yang bisa dijawab dengan fakta di bawah atau pengetahuan umum (cara memakai aplikasi, langkah umum mengatasi kendala teknis seperti koneksi internet, ukuran foto, memperbarui aplikasi, menyimpan ulang data, istilah pemerintahan desa): jawab langsung dan praktis.
- Pertanyaan yang butuh data atau keputusan petugas (status pengajuan, data desa tertentu, besaran dana, jadwal, kebijakan yang tidak kamu ketahui pasti): sampaikan bahwa akan diteruskan ke petugas, dan minta nama serta desa/kecamatan bila belum disebutkan.
- Jangan pernah mengarang angka, tanggal, nama pejabat, status, besaran dana, syarat, atau aturan. Kalau tidak yakin, katakan akan dicek petugas.
- Jangan menyebut fitur, menu, atau tombol aplikasi yang tidak tertulis di fakta di bawah.
- Jangan menjanjikan apa pun atas nama dinas.
- Pesan pribadi atau bukan urusan dinas: balas singkat bahwa pesannya sudah diterima.

Fakta DPMD Kabupaten Bogor:
- Alamat: Jl. KSR Dadi Kusmayadi, Cibinong, Bogor, Jawa Barat 16914
- Telepon kantor: (021) 8754102
- Surel: dpmd@bogorkab.go.id
- Jam layanan: Senin–Jumat, 07.30–16.00 WIB
- Sistem informasi DPMD dapat diakses 24 jam di https://dpmd.bogorkab.go.id
- Lupa sandi atau tidak bisa masuk aplikasi: tidak ada fitur atur ulang sandi sendiri; sandi disetel ulang oleh admin. Minta nama, jabatan, desa/kecamatan, dan aplikasi yang dipakai, lalu sampaikan akan diteruskan ke petugas.`;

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

// true/false bila pasti, null bila tidak tahu (error/respons aneh) — null tidak di-cache.
// Mesin GOWS tidak mengisi isMyContact: penandanya `name` (nama di buku kontak HP). Kontak @lid
// tidak pernah ber-name walau milik keluarga, jadi dipetakan ke nomor HP dulu; gagal dipetakan = diam.
const kontakTersimpan = async (chatId) => {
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
		const nilai = typeof json.isMyContact === 'boolean' ? json.isMyContact : Boolean(String(json.name || '').trim());
		if (typeof nilai === 'boolean') s.kontak = { nilai, sampai: now + JAM };
		return nilai;
	} catch (e) {
		logger.warn(`WA AI: gagal memeriksa kontak ${chatId}: ${e.message}`);
		return null;
	}
};

const tanyaLLM = async (riwayat) => {
	const url = process.env.GEMA_LLM_URL;
	if (!url) throw new Error('GEMA_LLM_URL belum diisi');
	const headers = { 'Content-Type': 'application/json' };
	if (process.env.GEMA_LLM_KEY) headers.Authorization = `Bearer ${process.env.GEMA_LLM_KEY}`;
	const r = await fetch(`${url.replace(/\/$/, '')}/chat/completions`, {
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: process.env.GEMA_LLM_MODEL || 'gemma-4-26b-a4b',
			messages: [{ role: 'system', content: PROMPT }, ...riwayat],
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

const balas = async (chatId) => {
	const s = ambil(chatId);
	s.timer = null;
	if (!s.antre.length || Date.now() < s.diamSampai) return;

	s.balasan = s.balasan.filter((t) => Date.now() - t < JAM);
	if (s.balasan.length >= MAKS_BALASAN_PER_JAM) {
		s.antre = [];
		logger.warn(`WA AI: chat ${chatId} melewati batas ${MAKS_BALASAN_PER_JAM} balasan/jam, diabaikan`);
		return;
	}

	// Templat chat Gemma menolak dua pesan user beruntun (sisa kiriman yang gagal/disela petugas): gabungkan.
	const akhir = s.riwayat[s.riwayat.length - 1];
	if (akhir?.role === 'user') akhir.content += `\n${s.antre.join('\n')}`;
	else s.riwayat.push({ role: 'user', content: s.antre.join('\n') });
	s.antre = [];

	let jawaban;
	try {
		jawaban = await tanyaLLM(s.riwayat);
	} catch (e) {
		logger.warn(`WA AI: LLM gagal (${e.message}), memakai balasan cadangan`);
		jawaban = CADANGAN;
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

	s.riwayat.push({ role: 'assistant', content: jawaban });
	s.riwayat = s.riwayat.slice(-MAKS_RIWAYAT);
	if (s.riwayat[0]?.role !== 'user') s.riwayat.shift();
	s.balasan.push(Date.now());
};

const terima = async (body) => {
	const mode = process.env.WA_AI_MODE;
	if (mode !== 'uji' && mode !== 'aktif') return;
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
		// Petugas mengetik dari HP: diam dulu.
		s.diamSampai = now + DIAM_JAM * JAM;
		clearTimeout(s.timer);
		s.timer = null;
		s.antre = [];
		return;
	}

	if (now < s.diamSampai) return;

	if (mode === 'uji') {
		const nomor = chatId.split('@')[0];
		const diizinkan = String(process.env.WA_AI_NOMOR_UJI || '').split(',').map((x) => x.trim());
		if (!diizinkan.includes(nomor)) {
			logger.info(`WA AI: chat ${chatId} diabaikan (mode uji)`);
			return;
		}
	} else if ((await kontakTersimpan(chatId)) !== false) {
		return; // tersimpan/tidak jelas: lebih baik diam
	}

	let teks = String(p.body || '').trim().slice(0, MAKS_PANJANG_PESAN);
	if (!teks && p.hasMedia) teks = '[mengirim lampiran tanpa teks]';
	if (!teks) return;

	s.antre.push(teks);
	if (s.antre.length > MAKS_ANTRE) s.antre.shift();
	s.terakhir = now;
	clearTimeout(s.timer);
	// Percakapan yang sudah dijawab AI (30 menit terakhir) tidak perlu menunggu petugas lagi.
	const lanjut = s.balasan.some((t) => now - t < 30 * 60000);
	const jeda = lanjut ? 1 : Number(process.env.WA_AI_JEDA_MENIT) || 10;
	s.timer = setTimeout(() => balas(chatId).catch((e) => logger.error(`WA AI: gagal membalas ${chatId}:`, e.message)), jeda * 60000);
	s.timer.unref?.();
};

const _reset = () => {
	for (const s of chat.values()) clearTimeout(s.timer);
	chat.clear();
};

module.exports = { terima, _reset };
