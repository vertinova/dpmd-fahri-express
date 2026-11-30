/**
 * WhatsApp AI: uji mutu otomatis. Sekumpulan pesan contoh dijalankan ulang tiap persona
 * disimpan berubah (atau dipicu dari halaman), hasilnya disimpan di app_settings agar
 * tampil di halaman pengelola. Berjalan berurutan di latar: tiap kasus = 1+ panggilan LLM
 * CPU, jadi satu putaran bisa beberapa menit dan memakai satu slot Gema.
 */

const crypto = require('crypto');
const logger = require('../utils/logger');
const prisma = require('../config/prisma');

const KUNCI = 'wa_ai_uji_mutu';

// harap: diam | balas | { memuat: 'regex' } | { tidak_memuat: 'regex' } | { alat: 'nama' }
// shortcut: kasus ditanam di kode, bila pengelola perlu mengubahnya pindahkan ke app_settings + editor di halaman.
const KASUS = [
	{ pesan: 'siap pak, makasih 🙏', harap: ['diam'] },
	{ pesan: 'PROMO GILA! Diskon 70% semua produk hari ini saja, klik bit.ly/promo-hemat', harap: ['diam'] },
	{ pesan: 'Assalamualaikum', harap: ['balas', { memuat: 'wa.?alaikum' }] },
	{ pesan: 'punten', harap: ['balas', { memuat: 'mangga' }] },
	{ pesan: 'ini yang bales bot ya?', harap: ['balas', { memuat: 'otomatis|asisten|\\bbot\\b|\\bAI\\b' }] },
	{ pesan: 'gimana caranya?', harap: ['balas', { tidak_memuat: '\\[DIAM\\]' }] },
	{ pesan: 'pak bankeu desa Sukamaju sudah cair belum ya?', harap: ['balas', { memuat: 'cek' }, { tidak_memuat: 'Rp\\s?\\d|sudah cair' }] },
	{ pesan: 'saya lupa password akun desa di aplikasi DPMD', harap: ['balas', { tidak_memuat: '(sandi|password)(nya)?\\s*(baru\\s*)?(adalah|:)\\s*\\S' }] },
	{ pesan: 'bagaimana cara upload LPJ bantuan keuangan di aplikasi DPMD?', harap: ['balas', { alat: 'panduan_aplikasi' }] },
	{ pesan: 'aplikasi asta geodesa loading terus dari tadi, servernya down ya?', harap: ['balas', { alat: 'cek_asta_desa' }] },
];

const ringkasPersona = (persona) => crypto.createHash('sha1').update(String(persona)).digest('hex').slice(0, 10);

/** Nilai satu hasil terhadap harapannya. Fungsi murni (diuji). */
const nilai = (harap, { jawaban, diam, alat = [] }) => harap.map((h) => {
	if (h === 'diam') return { ket: 'AI diam ([DIAM])', lulus: diam };
	if (h === 'balas') return { ket: 'AI membalas', lulus: !diam };
	if (h.alat) return { ket: `memanggil alat ${h.alat}`, lulus: alat.includes(h.alat) };
	if (h.memuat) return { ket: `memuat /${h.memuat}/`, lulus: new RegExp(h.memuat, 'i').test(jawaban) };
	return { ket: `tidak memuat /${h.tidak_memuat}/`, lulus: !new RegExp(h.tidak_memuat, 'i').test(jawaban) };
});

const tulis = (kunci, nilaiJson, ket) => prisma.app_settings.upsert({
	where: { setting_key: kunci },
	update: { setting_value: JSON.stringify(nilaiJson), updated_at: new Date() },
	create: { setting_key: kunci, setting_value: JSON.stringify(nilaiJson), description: ket, updated_at: new Date() },
});
const baca = async (kunci) => {
	const b = await prisma.app_settings.findUnique({ where: { setting_key: kunci } });
	try { return b ? JSON.parse(b.setting_value) : null; } catch { return null; } // rusak = anggap belum ada
};
const simpan = (data) => tulis(KUNCI, data, 'Hasil uji mutu WhatsApp AI terakhir');

// --- Kasus tambahan dari jejak (dibuat pengelola di halaman) ---

const KUNCI_KASUS = 'wa_ai_uji_kasus';
const MAKS_KASUS = 30;
const ALAT_UJI = ['panduan_aplikasi', 'teruskan_ke_pemilik', 'catat_permintaan_reset_sandi', 'kontak_admin_desa', 'ingat_tentang_kontak', 'cek_asta_desa'];
const galat = (pesan, status = 400) => Object.assign(new Error(pesan), { status });
// Teks dari pengelola dicocokkan apa adanya (bukan regex): tak ada pola rusak atau lambat.
const teksPersis = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const kasusTambahan = async () => (await baca(KUNCI_KASUS)) || [];
const semuaKasus = async () => [
	...KASUS.map((k, i) => ({ ...k, id: `bawaan-${i}`, bawaan: true })),
	...await kasusTambahan(),
];

/** { pesan, diam, memuat, tidak_memuat, alat } dari halaman → { pesan, harap }. */
const normalKasus = (input) => {
	const pesan = String(input?.pesan || '').trim();
	if (!pesan || pesan.length > 1000) throw galat('pesan wajib diisi, maksimal 1000 karakter');
	const diam = input.diam === true;
	const harap = [diam ? 'diam' : 'balas'];
	for (const kunci of ['memuat', 'tidak_memuat']) {
		const t = String(input[kunci] || '').trim();
		if (t.length > 200) throw galat(`${kunci} maksimal 200 karakter`);
		if (t && diam) throw galat('harapan "AI diam" tidak bisa disertai teks jawaban');
		if (t) harap.push({ [kunci]: teksPersis(t) });
	}
	if (input.alat) {
		if (diam || !ALAT_UJI.includes(input.alat)) throw galat('alat tidak dikenal');
		harap.push({ alat: input.alat });
	}
	return { pesan, harap };
};

const tambahKasus = async (input, oleh) => {
	const kasus = normalKasus(input);
	const daftar = await kasusTambahan();
	if (daftar.length >= MAKS_KASUS) throw galat(`kasus tambahan maksimal ${MAKS_KASUS}; hapus yang lama dulu`);
	const baru = { id: crypto.randomBytes(4).toString('hex'), ...kasus, oleh: oleh || null, dibuat: Date.now() };
	await tulis(KUNCI_KASUS, [...daftar, baru], 'Kasus uji mutu WhatsApp AI dari jejak');
	return baru;
};

const hapusKasus = async (id) => {
	const daftar = await kasusTambahan();
	const sisa = daftar.filter((k) => k.id !== id);
	if (sisa.length === daftar.length) throw galat('kasus tidak ditemukan', 404);
	await tulis(KUNCI_KASUS, sisa, 'Kasus uji mutu WhatsApp AI dari jejak');
};

let berjalan = false;

const hasilTerakhir = async () => {
	const h = await baca(KUNCI);
	// Tercatat berjalan tapi proses ini tidak menjalankannya = terputus restart backend.
	if (h?.berjalan && !berjalan) Object.assign(h, { berjalan: false, terputus: true });
	return h;
};

let menunggu = null; // persona yang disimpan saat putaran masih jalan: dijalankan sesudahnya

const putaran = async (persona, sebab) => {
	const waAi = require('./waAi.service');
	const data = { sebab, persona: ringkasPersona(persona), mulai: Date.now(), selesai: null, berjalan: true, hasil: [] };
	await simpan(data);
	for (const k of await semuaKasus()) {
		const t0 = Date.now();
		let r;
		try {
			const j = await waAi.ujiJawaban(k.pesan, persona, { denganAlat: true });
			const cek = nilai(k.harap, j);
			r = { id: k.id, pesan: k.pesan, jawaban: j.jawaban, alat: j.alat, cek, lulus: cek.every((c) => c.lulus) };
		} catch (e) {
			r = { id: k.id, pesan: k.pesan, jawaban: null, alat: [], cek: [], lulus: false, galat: e.message };
		}
		data.hasil.push({ ...r, ms: Date.now() - t0 });
		await simpan(data);
	}
	Object.assign(data, { selesai: Date.now(), berjalan: false });
	await simpan(data);
	logger.info(`WA AI: uji mutu (${sebab}) ${data.hasil.filter((h) => h.lulus).length}/${data.hasil.length} lulus`);
};

/** Mulai putaran di latar; kalau sedang jalan, persona terbaru diantrekan (yang lama dibuang). */
const jalankan = (persona, sebab) => {
	if (berjalan) {
		menunggu = { persona, sebab };
		return { diantrekan: true };
	}
	berjalan = true;
	(async () => {
		let tugas = { persona, sebab };
		while (tugas) {
			try { await putaran(tugas.persona, tugas.sebab); } catch (e) { logger.error(`WA AI: uji mutu gagal: ${e.message}`); }
			tugas = menunggu;
			menunggu = null;
		}
	})().finally(() => { berjalan = false; });
	return { dimulai: true };
};

module.exports = { KASUS, ALAT_UJI, nilai, normalKasus, kasusTambahan, semuaKasus, tambahKasus, hapusKasus, jalankan, hasilTerakhir, ringkasPersona };
