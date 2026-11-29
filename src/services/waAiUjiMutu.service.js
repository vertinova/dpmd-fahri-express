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

const simpan = (data) => prisma.app_settings.upsert({
	where: { setting_key: KUNCI },
	update: { setting_value: JSON.stringify(data), updated_at: new Date() },
	create: { setting_key: KUNCI, setting_value: JSON.stringify(data), description: 'Hasil uji mutu WhatsApp AI terakhir', updated_at: new Date() },
});

let berjalan = false;

const hasilTerakhir = async () => {
	const b = await prisma.app_settings.findUnique({ where: { setting_key: KUNCI } });
	let h = null;
	try { h = b ? JSON.parse(b.setting_value) : null; } catch { /* rusak = anggap belum ada */ }
	// Tercatat berjalan tapi proses ini tidak menjalankannya = terputus restart backend.
	if (h?.berjalan && !berjalan) Object.assign(h, { berjalan: false, terputus: true });
	return h;
};

let menunggu = null; // persona yang disimpan saat putaran masih jalan: dijalankan sesudahnya

const putaran = async (persona, sebab) => {
	const waAi = require('./waAi.service');
	const data = { sebab, persona: ringkasPersona(persona), mulai: Date.now(), selesai: null, berjalan: true, hasil: [] };
	await simpan(data);
	for (const k of KASUS) {
		const t0 = Date.now();
		let r;
		try {
			const j = await waAi.ujiJawaban(k.pesan, persona, { denganAlat: true });
			const cek = nilai(k.harap, j);
			r = { pesan: k.pesan, jawaban: j.jawaban, alat: j.alat, cek, lulus: cek.every((c) => c.lulus) };
		} catch (e) {
			r = { pesan: k.pesan, jawaban: null, alat: [], cek: [], lulus: false, galat: e.message };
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

module.exports = { KASUS, nilai, jalankan, hasilTerakhir, ringkasPersona };
