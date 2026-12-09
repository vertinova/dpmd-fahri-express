/**
 * Pengaturan balasan AI WhatsApp pribadi (WAHA), disimpan di tabel app_settings
 * agar bisa diubah dari halaman superadmin tanpa restart.
 *
 * Aman-gagal: bila database bermasalah, mode dipaksa 'mati' (ragu = diam).
 * Env dibaca saat dipanggil (bukan saat modul dimuat) agar tes bisa mengubahnya.
 */

const prisma = require('../config/prisma');
const logger = require('../utils/logger');

const KUNCI = 'wa_ai_config';
const CACHE_MS = 30000;

// Konstanta statis, tidak bisa diubah dari halaman: jangan sisipkan tanggal/nama agar cache prefix llama-server terpakai.
const ATURAN_TETAP = `Kamu membalas pesan WhatsApp atas nama pemilik nomor ini saat ia belum sempat membalas. Ikuti profil dan fakta di bawah.

Aturan tetap:
- Balas singkat (1–3 kalimat), santai tapi sopan seperti chat WhatsApp biasa, tanpa format Markdown.
- Jangan pernah mengarang angka, tanggal, nama, status, harga, janji, atau keputusan. Kalau tidak yakin, katakan nanti dicek dan dibalas langsung.
- Jangan menjanjikan apa pun atas nama pemilik nomor.
- Kamu tidak tahu nama pemilik nomor. Jangan pernah menyebut nama siapa pun sebagai pemilik nomor, sebagai orang yang kamu wakili, atau sebagai orang yang akan menindaklanjuti; nama di riwayat dan contoh adalah orang lain. Bila menunda, cukup "nanti dicek dulu ya".
- Kalau ditanya langsung apakah ini bot atau AI, jawab jujur bahwa ini asisten otomatis dan pemilik nomor akan membalas sendiri nanti.
- Riwayat percakapan juga memuat pesan yang diketik pemilik nomor sendiri. Ikuti gaya bahasa dan tingkat keakrabannya, dan jangan menanyakan ulang hal yang sudah dibahas.
- Jangan menulis "Bapak/Ibu" dengan garis miring. Pakai "Bapak" atau "Ibu" bila jelas dari nama atau riwayat; kalau tidak jelas, sapa tanpa panggilan.
- Kalau maksud pesan kurang jelas (misalnya "gimana caranya?" tanpa konteks), jangan diam: tanya balik singkat dan santai apa yang dimaksud.
- Kalau pesan tidak pantas kamu jawab (urusan pribadi yang harus dijawab pemilik sendiri atau hal sensitif), pesan penutup yang tidak perlu dibalas (oke, siap, makasih, emoji saja), atau promosi dan siaran otomatis, tulis persis: [DIAM]`;

const PERSONA_BAWAAN = `Profil pemilik nomor:
- Mengelola sistem informasi DPMD (Dinas Pemberdayaan Masyarakat dan Desa) Kabupaten Bogor dan sistem FORBASI.
- Sapa lawan bicara dengan "Bapak" atau "Ibu", kecuali dari riwayat jelas sudah akrab.

Cara menjawab:
- Sapaan saja (halo, punten, assalamualaikum, selamat pagi): balas salamnya dengan padanan yang pas ("punten" dijawab "Mangga", "assalamualaikum" dijawab "Waalaikumsalam") lalu tanyakan ada yang bisa dibantu.
- Kendala teknis umum aplikasi (koneksi internet, ukuran foto, memperbarui aplikasi, menyimpan ulang data): beri langkah praktis.
- Pertanyaan yang butuh data atau keputusan (status pengajuan, data desa, dana, jadwal): sampaikan akan dicek dulu, minta nama dan desa/kecamatan atau pengcab bila belum disebut.
- Lupa sandi atau tidak bisa masuk aplikasi: tidak ada fitur atur ulang sandi sendiri; sandi disetel ulang oleh admin. Minta nama, jabatan, instansi/desa, dan aplikasi yang dipakai.

Fakta DPMD Kabupaten Bogor:
- Alamat: Jl. KSR Dadi Kusmayadi, Cibinong, Bogor, Jawa Barat 16914
- Telepon kantor: (021) 8754102
- Surel: dpmd@bogorkab.go.id
- Jam layanan: Senin–Jumat, 07.30–16.00 WIB
- Sistem informasi DPMD: https://dpmd.bogorkab.go.id

Fakta FORBASI:
- Situs resmi: https://forbasi.or.id
- Situs Kejurnas: https://kejurnas.forbasi.or.id
- Situs Pengurus Provinsi Jawa Barat: https://jabar.forbasi.or.id`;

const digit = (x) => String(x ?? '').replace(/\D/g, '');

const normalNomor = (x) => {
	const d = digit(x);
	return d.startsWith('0') ? `62${d.slice(1)}` : d;
};

const bawaan = () => ({
	mode: ['mati', 'uji', 'aktif'].includes(process.env.WA_AI_MODE) ? process.env.WA_AI_MODE : 'mati',
	// Bisa berupa lid, jadi hanya digit (tanpa ubah 0 → 62).
	nomor_uji: String(process.env.WA_AI_NOMOR_UJI || '').split(',').map(digit).filter(Boolean),
	// Kontak tersimpan: asing = diam, semua = AI, alihkan = diberi nomor baru, keduanya = AI + nomor baru. Nomor asing selalu AI.
	sasaran: 'asing',
	// Daftar lama (= aturan 'diam'); halaman baru memakai `aturan`.
	kecuali: [],
	// { '628…': 'ai' | 'alihkan' | 'keduanya' | 'diam' } — menimpa sasaran untuk nomor itu.
	aturan: {},
	alih_nomor: '',
	alih_pesan: 'Halo, nomor ini sudah tidak aktif. Silakan hubungi saya di nomor baru {nomor} ya. Terima kasih 🙏',
	jeda_menit: Number(process.env.WA_AI_JEDA_MENIT) || 10,
	jeda_lanjut_menit: 1,
	diam_jam: 12,
	maks_per_jam: 4,
	// Pengaman blokir WhatsApp bila mendadak banyak chat masuk (jendela 24 jam bergulir).
	maks_per_hari: 40,
	// null = selalu aktif; { hari: [1..7, Senin=1], mulai: 'JJ:MM', selesai: 'JJ:MM' } WIB = AI tidak membalas.
	jam_nonaktif: null,
	// Ringkasan harian 19.00 WIB ke chat nomor sendiri.
	ringkasan_harian: true,
	// Akun admin desa/kecamatan yang bertanya data dengan pola jelas: dijawab mesin seketika, tanpa jeda & LLM.
	jalur_cepat: true,
	persona: PERSONA_BAWAAN,
	// Profil gaya menulis pemilik (draf disusun Gema dari riwayat, disunting di halaman); kosong = tidak dipakai.
	gaya: '',
	// Belajar dari riwayat WAHA: gaya = tempel profil gaya, ingatan = percakapan lama dengan orang yang sama,
	// contoh = balasan pemilik untuk pesan mirip dari chat lain (waAiBelajar.service).
	belajar: { gaya: true, ingatan: true, contoh: true },
	balasan_cadangan: 'Terima kasih, pesannya sudah saya terima. Nanti saya balas ya.',
});

const galat = (pesan) => Object.assign(new Error(pesan), { status: 400 });

const bulat = (v, nama, min, max) => {
	const n = Number(v);
	if (v === '' || v === null || !Number.isInteger(n) || n < min || n > max) throw galat(`${nama} harus bilangan bulat ${min}–${max}`);
	return n;
};

const daftar = (v, nama, maks) => {
	if (!Array.isArray(v)) throw galat(`${nama} harus berupa daftar`);
	return v.slice(0, maks + 1);
};

const POLA_JAM = /^([01]\d|2[0-3]):[0-5]\d$/;

const jamNonaktif = (v) => {
	if (v === null || v === undefined) return null;
	if (typeof v !== 'object' || Array.isArray(v)) throw galat('jam_nonaktif harus objek atau null');
	const hari = [...new Set(daftar(v.hari, 'jam_nonaktif.hari', 7))].map(Number);
	if (!hari.length || hari.some((h) => !Number.isInteger(h) || h < 1 || h > 7)) throw galat('hari jam nonaktif harus 1 (Senin) sampai 7 (Minggu)');
	for (const k of ['mulai', 'selesai']) if (typeof v[k] !== 'string' || !POLA_JAM.test(v[k])) throw galat(`jam_nonaktif.${k} harus berformat JJ:MM`);
	if (v.mulai === v.selesai) throw galat('jam mulai dan selesai nonaktif tidak boleh sama');
	return { hari: hari.sort((a, b) => a - b), mulai: v.mulai, selesai: v.selesai };
};

const validasi = (input = {}) => {
	if (!['mati', 'uji', 'aktif'].includes(input.mode)) throw galat('mode harus mati, uji, atau aktif');
	if (!['asing', 'semua', 'alihkan', 'keduanya'].includes(input.sasaran)) throw galat('sasaran harus asing, semua, alihkan, atau keduanya');

	const aturanMasuk = input.aturan ?? {};
	if (typeof aturanMasuk !== 'object' || Array.isArray(aturanMasuk)) throw galat('aturan harus berupa objek nomor → tindakan');
	const entri = Object.entries(aturanMasuk);
	if (entri.length > 5000) throw galat('aturan maksimal 5000 nomor');
	const aturan = {};
	for (const [n, aksi] of entri) {
		if (!['ai', 'alihkan', 'keduanya', 'diam'].includes(aksi)) throw galat(`tindakan untuk ${n} harus ai, alihkan, keduanya, atau diam`);
		const nomor = normalNomor(n);
		if (nomor.length < 8 || nomor.length > 16) throw galat(`nomor ${n} tidak valid`);
		aturan[nomor] = aksi;
	}

	const alihNomor = normalNomor(input.alih_nomor);
	if (alihNomor && (alihNomor.length < 10 || alihNomor.length > 15)) throw galat('nomor baru tidak valid');
	if (!alihNomor && (['alihkan', 'keduanya'].includes(input.sasaran) || Object.values(aturan).some((a) => a === 'alihkan' || a === 'keduanya'))) throw galat('isi nomor baru sebelum memakai pengalihan');
	if (typeof input.alih_pesan !== 'string') throw galat('alih_pesan harus berupa teks');
	const alihPesan = input.alih_pesan.trim();
	if (alihPesan.length > 500 || !alihPesan.includes('{nomor}')) throw galat('pesan pengalihan maksimal 500 karakter dan wajib memuat {nomor}');

	const nomorUji = [...new Set(daftar(input.nomor_uji, 'nomor_uji', 50).map(digit).filter(Boolean))];
	if (nomorUji.length > 50) throw galat('nomor_uji maksimal 50 nomor');

	const kecuali = [...new Set(daftar(input.kecuali, 'kecuali', 5000).map(normalNomor).filter((n) => n.length >= 8 && n.length <= 16))];
	if (kecuali.length > 5000) throw galat('kecuali maksimal 5000 nomor');

	if (typeof input.persona !== 'string') throw galat('persona harus berupa teks');
	const persona = input.persona.trim();
	if (persona.length < 20 || persona.length > 8000) throw galat('persona harus 20–8000 karakter');

	const gaya = input.gaya === undefined || input.gaya === null ? '' : input.gaya;
	if (typeof gaya !== 'string') throw galat('gaya harus berupa teks');
	if (gaya.trim().length > 2000) throw galat('profil gaya maksimal 2000 karakter');

	const belajarMasuk = input.belajar ?? {};
	if (typeof belajarMasuk !== 'object' || Array.isArray(belajarMasuk)) throw galat('belajar harus berupa objek');
	const belajar = {};
	for (const k of ['gaya', 'ingatan', 'contoh']) {
		const v = belajarMasuk[k] === undefined ? true : belajarMasuk[k];
		if (typeof v !== 'boolean') throw galat(`belajar.${k} harus true atau false`);
		belajar[k] = v;
	}

	if (typeof input.balasan_cadangan !== 'string') throw galat('balasan_cadangan harus berupa teks');
	const cadangan = input.balasan_cadangan.trim();
	if (cadangan.length > 500) throw galat('balasan_cadangan maksimal 500 karakter');

	return {
		mode: input.mode,
		sasaran: input.sasaran,
		nomor_uji: nomorUji,
		kecuali,
		aturan,
		alih_nomor: alihNomor,
		alih_pesan: alihPesan,
		jeda_menit: bulat(input.jeda_menit, 'jeda_menit', 0, 240),
		jeda_lanjut_menit: bulat(input.jeda_lanjut_menit, 'jeda_lanjut_menit', 0, 60),
		diam_jam: bulat(input.diam_jam, 'diam_jam', 0, 168),
		maks_per_jam: bulat(input.maks_per_jam, 'maks_per_jam', 1, 30),
		maks_per_hari: bulat(input.maks_per_hari, 'maks_per_hari', 1, 500),
		jam_nonaktif: jamNonaktif(input.jam_nonaktif),
		ringkasan_harian: input.ringkasan_harian === undefined ? true : (() => {
			if (typeof input.ringkasan_harian !== 'boolean') throw galat('ringkasan_harian harus true atau false');
			return input.ringkasan_harian;
		})(),
		jalur_cepat: input.jalur_cepat === undefined ? true : (() => {
			if (typeof input.jalur_cepat !== 'boolean') throw galat('jalur_cepat harus true atau false');
			return input.jalur_cepat;
		})(),
		persona,
		gaya: gaya.trim(),
		belajar,
		balasan_cadangan: cadangan,
	};
};

// shortcut: cache per proses — beberapa instance pm2 baru sinkron dalam ≤30 detik.
let cache = null;

const _resetCache = () => { cache = null; };

const ambilPengaturan = async () => {
	if (cache && cache.sampai > Date.now()) return cache.nilai;
	try {
		const baris = await prisma.app_settings.findUnique({ where: { setting_key: KUNCI } });
		const nilai = baris ? { ...bawaan(), ...JSON.parse(baris.setting_value) } : bawaan();
		cache = { nilai, sampai: Date.now() + CACHE_MS };
		return nilai;
	} catch (e) {
		logger.warn(`WA AI: gagal membaca pengaturan, mode dipaksa mati: ${e.message}`);
		return { ...bawaan(), mode: 'mati' };
	}
};

const simpanPengaturan = async (input, userId) => {
	const nilai = validasi({ ...(await ambilPengaturan()), ...input });
	const oleh = userId ? BigInt(userId) : null;
	await prisma.app_settings.upsert({
		where: { setting_key: KUNCI },
		update: { setting_value: JSON.stringify(nilai), updated_by_user_id: oleh, updated_at: new Date() },
		create: {
			setting_key: KUNCI,
			setting_value: JSON.stringify(nilai),
			description: 'Pengaturan balasan AI WhatsApp pribadi (WAHA)',
			updated_by_user_id: oleh,
			updated_at: new Date(),
		},
	});
	_resetCache();
	return nilai;
};

module.exports = { ambilPengaturan, simpanPengaturan, validasi, normalNomor, bawaan, ATURAN_TETAP, PERSONA_BAWAAN, _resetCache };
