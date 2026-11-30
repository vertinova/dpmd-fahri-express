/**
 * WhatsApp AI: mengenali akun pengirim (DPMD & FORBASI), menjawab pertanyaan data
 * sesuai hak akun itu, dan permintaan reset sandi yang WAJIB disetujui pengelola.
 *
 * Aturan keras:
 *   1. Model bahasa hanya bisa MENCATAT permintaan reset sandi. Yang mengubah sandi
 *      adalah `setujui`, dipanggil dari halaman pengelola (rute ber-auth borgxy).
 *   2. Data DPMD hanya lewat Gema dengan identitas akun yang nomor HP-nya sama persis
 *      dengan nomor WA pengirim (tepat satu akun aktif), dan hanya untuk peran yang
 *      memang boleh memakai Gema (PERAN_INTERNAL_DPMD). Selain itu: tanpa data.
 *   3. Superadmin tidak pernah bisa disetel ulang dari sini.
 */

const bcrypt = require('bcryptjs');
const logger = require('../utils/logger');
const prisma = require('../config/prisma');
const { kueri, jalankan } = require('../config/sqlMentah');
const ActivityLogger = require('../utils/activityLogger');
const { SANDI_DEFAULT } = require('../config/sandiDefault');
const { PERAN_INTERNAL_DPMD } = require('../config/peranDpmd');

const MAKS_HASIL_ALAT = 1800;
const MAKS_PERMINTAAN_HARIAN = 3;
const galat = (pesan, status = 400) => Object.assign(new Error(pesan), { status });

// no_hp DPMD bebas format ("0812-…", "+62 812…"): digit saja, awalan 0 → 62.
const NOMOR_SQL = `(CASE WHEN regexp_replace(COALESCE(no_hp, ''), '[^0-9]', '', 'g') LIKE '0%'
	THEN '62' || substr(regexp_replace(no_hp, '[^0-9]', '', 'g'), 2)
	ELSE regexp_replace(COALESCE(no_hp, ''), '[^0-9]', '', 'g') END)`;

// --- Akun DPMD ---

const akunDpmd = async (nomor) => {
	if (!nomor) return null;
	const baris = await kueri(
		`SELECT id, name, email, role, desa_id, bidang_id, dinas_id, kecamatan_id FROM users
		  WHERE is_active = TRUE AND ${NOMOR_SQL} = ? LIMIT 2`,
		[String(nomor)],
	);
	return baris.length === 1 ? baris[0] : null; // nomor ganda bisa salah orang
};

// Bentuk sama dengan req.user dari middleware auth, supaya izin Gema berlaku apa adanya.
const pelakuGema = (akun) => (akun && PERAN_INTERNAL_DPMD.includes(String(akun.role)) ? {
	id: String(akun.id),
	name: akun.name,
	email: akun.email,
	role: akun.role,
	desa_id: akun.desa_id ?? null,
	bidang_id: akun.bidang_id ?? null,
	dinas_id: akun.dinas_id ?? null,
	kecamatan_id: akun.kecamatan_id ?? null,
	mfa: true,
} : null);

const potong = (teks) => (teks.length > MAKS_HASIL_ALAT ? `${teks.slice(0, MAKS_HASIL_ALAT)}…` : teks);

// Hasil mesin Gema (kalimat + rincian + tabel) → teks ringkas untuk model.
const ringkasHasil = (h) => {
	const kolom = (h.kolom || []).slice(0, 6);
	const rincian = (h.rincian || []).slice(0, 12).map((r) => `${r.label}: ${r.nilai}`);
	const baris = (h.baris || []).slice(0, 8).map((b) => kolom.map((k) => `${k.label}: ${b[k.kunci] ?? '—'}`).join('; '));
	return potong([h.kalimat, ...rincian, ...baris, h.total > baris.length && baris.length ? `(total ${h.total} baris, tampil ${baris.length})` : '']
		.filter(Boolean).join('\n'));
};

const tanyaDpmd = async (pertanyaan, pelaku, nomor) => {
	const gema = require('./gemaLLM.service');
	return ringkasHasil(await gema.jawab(String(pertanyaan).slice(0, 500), pelaku, `wa:${nomor}`));
};

// --- Data wilayah untuk akun admin desa & kecamatan ---
// Gema (data_dpmd) tidak membatasi per desa, jadi akun desa/kecamatan memakai mesin
// deterministiknya dengan desa/kecamatan DIPAKSA ke milik akun; topik yang tidak
// tersaring wilayah (akun pegawai, pencarian menyeluruh) ditutup.

const wilayahAkun = async (akun) => {
	const peran = String(akun?.role || '');
	if (peran !== 'desa' && peran !== 'kecamatan') return null;
	const { muatKamus } = require('./gemaKamus.service');
	const kamus = await muatKamus();
	if (peran === 'desa') {
		const desa = kamus.desa.find((d) => String(d.id) === String(akun.desa_id));
		if (!desa) return null;
		return { peran, desa, kecamatan: kamus.kecamatan.find((k) => String(k.id) === String(desa.kecamatan_id)) || null };
	}
	const kecamatan = kamus.kecamatan.find((k) => String(k.id) === String(akun.kecamatan_id));
	return kecamatan ? { peran, desa: null, kecamatan } : null;
};

// { pesan } = penolakan siap kirim; { hasil } = jawaban mesin untuk wilayah akun.
const hasilWilayah = async (pertanyaan, w) => {
	const mesin = require('./gemaMesin.service');
	const a = await mesin.analisis(String(pertanyaan).slice(0, 500));
	if (a.topik === 'akun-pegawai') return { pesan: 'Data akun tidak tersedia lewat chat ini.' };

	const sama = (x, y) => String(x) === String(y);
	const lain = (nama) => ({ pesan: `Akun ini hanya bisa melihat data ${nama}; data wilayah lain yang ditanyakan tidak bisa diberikan lewat chat ini.` });

	if (w.peran === 'desa') {
		// Menyebut desa/kecamatan lain: jujur menolak, bukan diam-diam menjawab dengan data desanya sendiri.
		const desaLain = (a.desa && !sama(a.desa.id, w.desa.id)) || (a.desaKembar && !a.desaKembar.some((d) => sama(d.id, w.desa.id)));
		if (desaLain || (a.kecamatan && !sama(a.kecamatan.id, w.desa.kecamatan_id))) return lain(`Desa ${w.desa.nama}`);
		Object.assign(a, { desa: w.desa, kecamatan: w.kecamatan, desaKembar: null });
		// Penyaring nilai/jabatan di topik desa jatuh ke daftar se-kecamatan: paksa ke rapor desanya sendiri.
		if (!a.topik || a.topik === 'desa') Object.assign(a, { topik: null, nilai: null, jabatan: null, mintaAktif: false, mintaBadanHukum: false });
	} else {
		if (a.kecamatan && !sama(a.kecamatan.id, w.kecamatan.id)) return lain(`desa-desa di Kecamatan ${w.kecamatan.nama}`);
		if (a.desaKembar) {
			const di = a.desaKembar.filter((d) => sama(d.kecamatan_id, w.kecamatan.id));
			if (di.length !== 1) return lain(`desa-desa di Kecamatan ${w.kecamatan.nama}`);
			a.desa = di[0];
			a.desaKembar = null;
		}
		if (a.desa && !sama(a.desa.kecamatan_id, w.kecamatan.id)) return lain(`desa-desa di Kecamatan ${w.kecamatan.nama}`);
		a.kecamatan = w.kecamatan;
	}

	return { hasil: await mesin.cariJawaban(a, null) };
};

const tanyaWilayah = async (pertanyaan, w) => {
	const { pesan, hasil: h } = await hasilWilayah(pertanyaan, w);
	if (pesan) return pesan;
	if (h.maksud === 'pencarian-menyeluruh') return 'Belum ada data yang cocok untuk pertanyaan itu. Sampaikan akan dicek dan dibalas langsung.';
	return ringkasHasil(h);
};

// --- Jalur cepat: pertanyaan data akun desa/kecamatan dijawab mesin tanpa LLM (detik, bukan menit) ---

const TOPIK_CEPAT = new Set(['bankeu', 'lpj', 'keuangan', 'aparatur', 'bumdes', 'produk-hukum', 'kelembagaan']);
// Penanda pertanyaan data. "sudah" saja tidak cukup: "laporan sudah kami kirim" itu kabar, bukan pertanyaan.
const TANYA = /\?|\b(status|berapa|posisi|sampai mana|cek|info|daftar|siapa|apakah|gimana|bagaimana|kapan|data)\b|\b(sudah|udah|sdh)\b.*\b(belum|blm)\b/i;
// Butuh orang atau penjelasan, bukan data: tetap lewat LLM.
const BUTUH_ORANG = /\b(reset|sandi|password|akun|login|error|eror|gagal|tidak bisa|gak bisa|ga bisa|nggak bisa|gabisa|cara|caranya|komplain|keluhan)\b/i;
const MAKSUD_RAGU = new Set(['pencarian-menyeluruh', 'desa-kembar', 'kelembagaan-pilih', 'belum-bisa']);

const cocokCepat = (teks) => {
	const t = String(teks || '').trim();
	return t.length > 0 && t.length <= 200 && t.split('\n').length <= 3 && TANYA.test(t) && !BUTUH_ORANG.test(t);
};

// Wilayah akun bila pesan layak jalur cepat; null = lewat LLM seperti biasa. Murah: belum menjalankan kueri data.
const siapCepat = async (nomor, teks) => {
	if (!nomor || !cocokCepat(teks)) return null;
	const { analisis } = require('./gemaMesin.service');
	if (!TOPIK_CEPAT.has((await analisis(String(teks).slice(0, 500))).topik)) return null;
	const akun = await akunDpmd(nomor);
	return akun && !pelakuGema(akun) ? wilayahAkun(akun) : null;
};

// Hasil mesin → teks chat WhatsApp (kolom desa/kecamatan milik akun sendiri tidak diulang).
const teksChat = (h, w) => {
	const sembunyi = new Set(w.desa ? ['desa', 'kecamatan'] : ['kecamatan']);
	const kolom = (h.kolom || []).filter((k) => !sembunyi.has(k.kunci));
	const baris = (h.baris || []).slice(0, 8)
		.map((b) => `• ${kolom.map((k) => b[k.kunci]).filter((v) => v != null && v !== '' && v !== '—').join(' — ')}`);
	const rincian = (h.rincian || []).slice(0, 10).map((r) => `• ${r.label}: ${r.nilai}`);
	const sisa = h.total > baris.length && baris.length ? `…dan ${h.total - baris.length} lainnya, lengkapnya di aplikasi DPMD.` : '';
	return [h.kalimat, rincian.join('\n'), baris.join('\n'), sisa, '_(dijawab otomatis dari data aplikasi DPMD)_']
		.filter(Boolean).join('\n\n').slice(0, 3500);
};

const jawabCepat = async (nomor, teks) => {
	const w = await siapCepat(nomor, teks);
	if (!w) return null;
	const { pesan, hasil } = await hasilWilayah(teks, w);
	if (pesan) return pesan;
	return hasil && !MAKSUD_RAGU.has(hasil.maksud) ? teksChat(hasil, w) : null;
};

// --- Panduan aplikasi: FAQ helpdesk DPMD + dokumen alur tiga aplikasi (src/pengetahuan/*.md),
// dinilai pencocok yang sama dengan bot helpdesk ---

const URL_APLIKASI = { dpmd: 'https://dpmd.bogorkab.go.id', forbasi: 'https://forbasi.or.id', astadesa: 'https://astadesa.rmlabs.id' };
const APLIKASI = { dpmd: 'Sistem Informasi DPMD', forbasi: 'FORBASI', astadesa: 'ASTA DESA' };
// Langkah alur bisa panjang; tetap dibatasi agar prompt LLM CPU tidak membengkak.
const MAKS_PANDUAN = 4000;
const PANDUAN_KOSONG = 'Tidak ada panduan yang cocok.';

/** Catat pertanyaan cara pakai yang tak menemukan panduan (bahan menambah dokumen alur). Tak pernah menggagalkan balasan. */
const catatTakTerjawab = async ({ aplikasi, pertanyaan, chatId, nama }) => {
	if (!chatId || !String(pertanyaan || '').trim()) return;
	const app = APLIKASI[aplikasi] ? aplikasi : 'dpmd';
	const q = String(pertanyaan).trim().slice(0, 500);
	const n = nama ? String(nama).slice(0, 100) : null;
	try {
		// Model bisa memanggil alat berulang dalam satu giliran: pertanyaan sama dalam 1 jam tidak digandakan.
		await jalankan(
			`INSERT INTO wa_ai_tak_terjawab (aplikasi, pertanyaan, chat_id, nama)
			SELECT ?::varchar, ?::text, ?::varchar, ?::varchar
			WHERE NOT EXISTS (SELECT 1 FROM wa_ai_tak_terjawab WHERE chat_id = ? AND aplikasi = ? AND pertanyaan = ? AND waktu > NOW() - INTERVAL '1 hour')`,
			[app, q, chatId, n, chatId, app, q],
		);
	} catch (e) {
		logger.warn(`WA AI: catat tak terjawab gagal: ${e.message}`);
	}
};

const daftarTakTerjawab = async () => {
	const baris = await kueri('SELECT id, waktu, aplikasi, pertanyaan, nama FROM wa_ai_tak_terjawab WHERE selesai = FALSE ORDER BY waktu DESC, id DESC LIMIT 200');
	return baris.map((b) => ({ ...b, id: String(b.id), waktu: new Date(b.waktu).toISOString() }));
};

const selesaiTakTerjawab = async (id) => {
	if (!/^\d+$/.test(String(id)) || Number(id) < 1) throw galat('ID tidak valid');
	await jalankan('UPDATE wa_ai_tak_terjawab SET selesai = TRUE WHERE id = ?', [id]);
	return { id: String(id) };
};

/** "## judul / Kata kunci: … / Untuk: … / isi" → bentuk FAQ, supaya dinilai cariFaq apa adanya. */
const uraiAlur = (teks, aplikasi) => String(teks).replace(/<!--[\s\S]*?-->/g, '').split(/^## /m).slice(1).map((blok) => {
	const [judul, ...baris] = blok.split('\n');
	const ambil = (awalan) => {
		const i = baris.findIndex((b) => b.startsWith(awalan));
		return i < 0 ? '' : baris.splice(i, 1)[0].slice(awalan.length).trim();
	};
	const keywords = ambil('Kata kunci:');
	const untuk = ambil('Untuk:');
	const tautan = ambil('Tautan:');
	return { aplikasi, jenis: 'alur aplikasi', question: judul.trim(), keywords, untuk, action_url: tautan || null, answer: baris.join('\n').trim() };
}).filter((b) => b.question && b.answer);

let bagianAlur = null;
const muatAlur = () => {
	if (!bagianAlur) {
		const fs = require('fs');
		const path = require('path');
		bagianAlur = Object.keys(APLIKASI).flatMap((app) => {
			try { return uraiAlur(fs.readFileSync(path.join(__dirname, '../pengetahuan', `${app}.md`), 'utf8'), app); } catch { return []; }
		});
	}
	return bagianAlur;
};
const _aturAlur = (bagian) => { bagianAlur = bagian; };

const panduanAplikasi = async (pertanyaan, login, aplikasi = 'dpmd') => {
	const Helpdesk = require('./helpdesk.service');
	const Bot = require('./helpdeskBot.service');
	const app = APLIKASI[aplikasi] ? aplikasi : 'dpmd';
	const sumber = [
		...(app === 'dpmd' ? (await Helpdesk.faqUntuk(login)).map((f) => ({ ...f, jenis: 'FAQ helpdesk' })) : []),
		...muatAlur().filter((b) => b.aplikasi === app),
	];
	const hasil = Bot.cariFaq(String(pertanyaan).slice(0, 500), sumber, { batas: 3 })
		// Skor 2 = satu kata judul sama ("cara upload perdes" → "unggahan gagal"): lebih berbahaya daripada "tidak ada".
		.filter((h) => h.skor >= 3 && h.cakupan >= 0.3);
	const tidakAda = `${PANDUAN_KOSONG} Jangan mengarang langkah: katakan akan dicek, lalu panggil teruskan_ke_pemilik.`;
	if (!hasil.length) return tidakAda;
	// Pencocok kata kunci tak membedakan program mirip (LPJ Bankeu vs LPJ Bantuan Provinsi): model yang menilai.
	return [
		`Kandidat panduan ${APLIKASI[app]}. Pakai HANYA yang benar-benar menjawab pertanyaan; program/menu berbeda berarti bukan jawabannya. Bila tak satu pun cocok: ${tidakAda}`,
		...hasil.map(({ faq }) => {
			const tautan = !faq.action_url ? null
				: /^https?:\/\//.test(faq.action_url) ? faq.action_url
					: `${URL_APLIKASI[app]}${faq.action_url.startsWith('/') ? '' : '/'}${faq.action_url}`;
			return `Panduan (${faq.jenis}${faq.untuk ? `, untuk ${faq.untuk}` : ''}): ${faq.question}\n${faq.answer}${tautan ? `\nTautan: ${tautan}` : ''}`;
		}),
	].join('\n\n').slice(0, MAKS_PANDUAN);
};

// --- ASTA DESA: angka agregat sensus lewat akses baca DB (astadesaDb), tanpa data pribadi ---

const TTL_ASTA = 15 * 60 * 1000;
let rekapAsta = null; // { pada, baris }
let menghitungAsta = null;

const astaSiap = () => require('./astadesaDb.service').aktif();

// Satu hitungan se-kabupaten dibagi semua penanya: DB ASTA DESA tidak ditanya per pesan.
const ambilRekapAsta = async () => {
	if (rekapAsta && Date.now() - rekapAsta.pada < TTL_ASTA) return rekapAsta;
	if (!menghitungAsta) {
		menghitungAsta = require('./astadesaDb.service').rekapWilayah()
			.then((baris) => { rekapAsta = { pada: Date.now(), baris }; return rekapAsta; })
			.finally(() => { menghitungAsta = null; });
	}
	return menghitungAsta;
};

// Nama wilayah ASTA DESA ditulis bebas ("Ds. Sukamaju 1"): disamakan seperti indeks wilayah di sana.
const AWALAN_WIL = /^(kec\.|kecamatan\s|ds\.|desa\s|kel\.|kelurahan\s)\s*/i;
// Ejaan ASTA DESA yang berbeda dari DPMD (dicek ke data produksi 29 Nov 2026); sengaja eksplisit,
// bukan pencocokan mirip, karena nama seperti Cibadak/Cibodas bisa tertukar.
const EJAAN_ASTA = { cihideungilir: 'cihideunghilir', ciarutenudik: 'ciaruteunudik', pedurenan: 'padurenan', linggarmukti: 'ligarmukti', pamagarsari: 'pamegarsari' };
const normWil = (x) => {
	const n = String(x || '').toLowerCase().trim()
		.replace(AWALAN_WIL, '')
		.replace(/\s+satu$|\s*1$/, 'i').replace(/\s+dua$|\s*2$/, 'ii')
		.replace(/[^a-z0-9]/g, '');
	return EJAAN_ASTA[n] || n;
};
// Untuk ditampilkan: "Ds. Curugbitung" → "Curugbitung" (label "Desa …" sudah ditulis pemanggil).
const namaWil = (x) => String(x || '').trim().replace(AWALAN_WIL, '');

const nfAsta = new Intl.NumberFormat('id-ID');

const jumlahkanAsta = (baris) => baris.reduce((t, r) => {
	t.keluarga += r.keluarga;
	t.jiwa += r.jiwa;
	if (r.pekan != null) t.pekan = (t.pekan || 0) + r.pekan;
	if (r.terakhir && (!t.terakhir || r.terakhir > t.terakhir)) t.terakhir = r.terakhir;
	for (const [s, n] of Object.entries(r.status || {})) t.status[s] = (t.status[s] || 0) + n;
	return t;
}, { keluarga: 0, jiwa: 0, pekan: null, terakhir: null, status: {} });

// rinci=false: baris daftar ringkas, supaya ±40 kecamatan muat dalam batas hasil alat.
const barisAsta = (label, t, rinci = true) => [
	rinci ? `${label}: ${nfAsta.format(t.keluarga)} keluarga, ${nfAsta.format(t.jiwa)} jiwa` : `${label} ${nfAsta.format(t.keluarga)} KK/${nfAsta.format(t.jiwa)} jiwa`,
	rinci && t.pekan != null ? `${nfAsta.format(t.pekan)} keluarga didata 7 hari terakhir` : null,
	rinci && t.terakhir ? `pendataan terakhir ${t.terakhir}` : null,
	rinci && Object.keys(t.status).length ? `status data: ${Object.entries(t.status).map(([s, n]) => `${s} ${nfAsta.format(n)}`).join(', ')}` : null,
].filter(Boolean).join('; ');

/**
 * cakupan: {} = semua wilayah (pegawai DPMD); { kecamatan[, desa] } = akun wilayah, dipaksa ke miliknya.
 * Menyebut wilayah lain dijawab penolakan jujur, bukan diam-diam data wilayahnya sendiri.
 */
const tanyaAsta = async ({ kecamatan, desa } = {}, cakupan = {}) => {
	if (!astaSiap()) return 'Data ASTA DESA belum tersambung. Katakan nanti dicek dan dibalas langsung.';
	if (cakupan.kecamatan) {
		const nama = cakupan.desa ? `Desa ${cakupan.desa}` : `desa-desa di Kecamatan ${cakupan.kecamatan}`;
		const lain = (kecamatan && normWil(kecamatan) !== normWil(cakupan.kecamatan)) || (cakupan.desa && desa && normWil(desa) !== normWil(cakupan.desa));
		if (lain) return `Akun ini hanya bisa melihat data ASTA DESA ${nama}; wilayah lain tidak bisa diberikan lewat chat ini.`;
		kecamatan = cakupan.kecamatan;
		if (cakupan.desa) desa = cakupan.desa;
	}
	const { baris, pada } = await ambilRekapAsta();
	let pilih = baris;
	if (kecamatan) pilih = pilih.filter((r) => normWil(r.kecamatan) === normWil(kecamatan));
	if (desa) pilih = pilih.filter((r) => normWil(r.desa) === normWil(desa));
	const per = `(angka keluarga & jiwa yang tercatat di ASTA DESA, diperbarui ${new Date(pada).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' })} WIB)`;
	const sebut = [desa && `Desa ${desa}`, kecamatan && `Kecamatan ${kecamatan}`].filter(Boolean).join(' ');
	if (!pilih.length) return `Belum ada data ASTA DESA untuk ${sebut || 'wilayah itu'}: bisa jadi belum didata atau namanya tertulis berbeda. Jangan menebak angka.`;

	if (desa) {
		// Nama desa kembar di kecamatan berbeda: minta penanya memilih.
		if (!kecamatan && new Set(pilih.map((r) => normWil(r.kecamatan))).size > 1) {
			return `Ada beberapa Desa ${desa}: ${pilih.map((r) => `Kecamatan ${namaWil(r.kecamatan)}`).join(', ')}. Tanyakan kecamatannya.`;
		}
		return potong([per, ...pilih.map((r) => barisAsta(`Desa ${namaWil(r.desa)}, Kecamatan ${namaWil(r.kecamatan)}`, jumlahkanAsta([r])))].join('\n'));
	}
	if (kecamatan) {
		const desaUrut = [...pilih].sort((a, b) => b.keluarga - a.keluarga);
		return potong([per, barisAsta(`Kecamatan ${namaWil(pilih[0].kecamatan)} (${desaUrut.length} desa)`, jumlahkanAsta(pilih)),
			'Per desa:', ...desaUrut.map((r) => barisAsta(namaWil(r.desa), jumlahkanAsta([r]), false))].join('\n'));
	}
	const perKec = new Map();
	for (const r of pilih) perKec.set(r.kecamatan, [...(perKec.get(r.kecamatan) || []), r]);
	const kecUrut = [...perKec.entries()].map(([k, rs]) => [k, jumlahkanAsta(rs)]).sort((a, b) => b[1].keluarga - a[1].keluarga);
	return potong([per, barisAsta('Se-Kabupaten Bogor', jumlahkanAsta(pilih)), 'Per kecamatan:',
		...kecUrut.map(([k, t]) => barisAsta(namaWil(k), t, false))].join('\n'));
};

const PETUNJUK_CEK_ASTA = 'Cara membaca: "tanpa foto rumah" = kuesioner tersimpan tanpa foto (foto gagal terunggah karena sinyal, atau dikirim dari draf HP tanpa foto); foto yang sudah masuk tidak terhapus dari server. Perbaikan: buka kuesioner itu (biasanya berstatus Perlu Revisi), tekan Ubah, unggah ulang foto rumah, simpan. Draf tertahan = belum dikirim sebagai kuesioner; buka menu Draf Sensus lalu lengkapi dan kirim. Bila server normal tetapi aplikasi loading terus: masalahnya di HP/jaringan (cek sinyal, tutup lalu buka aplikasi, pastikan versi terbaru); jangan hapus data aplikasi selama masih ada draf belum terunggah. Jangan menyebut nama KK.';

/** Periksa langsung server ASTA DESA dan, bila desa disebut, angka kuesioner per petugas (tanpa nama KK). */
const cekAsta = async ({ desa, kecamatan, petugas } = {}) => {
	if (!astaSiap()) return 'Data ASTA DESA belum tersambung. Katakan nanti dicek dan dibalas langsung.';
	const db = require('./astadesaDb.service');
	const baris = [];
	const asal = new URL(process.env.ASTADESA_BASE_URL || 'https://astadesa.rmlabs.id/api/v1').origin;
	const mulai = Date.now();
	try {
		const r = await fetch(`${asal}/up`, { signal: AbortSignal.timeout(10000) });
		baris.push(r.ok ? `Server ASTA DESA: normal, merespons dalam ${Date.now() - mulai} ms.` : `Server ASTA DESA: membalas HTTP ${r.status} (sedang bermasalah).`);
	} catch {
		baris.push('Server ASTA DESA: tidak merespons dalam 10 detik (sedang bermasalah).');
	}
	try {
		baris.push(`${nfAsta.format(await db.kuesionerBaru(15))} kuesioner baru tersimpan se-kabupaten dalam 15 menit terakhir.`);
	} catch { /* baris ini opsional */ }

	if (desa) {
		const { baris: rekap } = await ambilRekapAsta();
		let pilih = rekap.filter((r) => normWil(r.desa) === normWil(desa));
		if (kecamatan) pilih = pilih.filter((r) => normWil(r.kecamatan) === normWil(kecamatan));
		if (!pilih.length) {
			baris.push(`Desa ${desa} tidak ditemukan di ASTA DESA; tanyakan ejaan desa dan kecamatannya.`);
		} else if (!kecamatan && new Set(pilih.map((r) => normWil(r.kecamatan))).size > 1) {
			baris.push(`Ada beberapa Desa ${desa}: ${pilih.map((r) => `Kecamatan ${namaWil(r.kecamatan)}`).join(', ')}. Tanyakan kecamatannya.`);
		} else {
			const r = pilih[0];
			const nama = petugas?.trim() || '';
			const hasil = await db.petugasDesa(r.kecamatan, r.desa, nama);
			const n = (x) => nfAsta.format(x);
			const status = (p) => `menunggu verifikasi ${n(p.menunggu)}, perlu revisi ${n(p.revisi)}, terverifikasi ${n(p.terverifikasi)}`;
			if (nama && !hasil.length) {
				baris.push(`Tidak ada petugas bernama "${petugas}" yang menginput kuesioner di Desa ${namaWil(r.desa)}. Minta ejaan nama sesuai akun ASTA DESA-nya.`);
			} else if (nama) {
				for (const p of hasil) baris.push(`${p.nama}: ${n(p.total)} kuesioner (${status(p)}); ${n(p.tanpa_foto)} tanpa foto rumah; draf tertahan di server ${n(p.draf)}${p.draf_terakhir ? ` (terakhir ${p.draf_terakhir} WIB)` : ''}; terakhir menyimpan ${p.terakhir} WIB.`);
			} else {
				const p = hasil[0];
				baris.push(`Desa ${namaWil(r.desa)}, Kecamatan ${namaWil(r.kecamatan)}: ${n(p.total)} kuesioner (${status(p)}); ${n(p.tanpa_foto)} tanpa foto rumah; terakhir disimpan ${p.terakhir} WIB. Untuk rincian per petugas, tanyakan nama petugas/enumeratornya.`);
			}
		}
	}
	baris.push(PETUNJUK_CEK_ASTA);
	return potong(baris.join('\n'));
};

const _resetAsta = () => { rekapAsta = null; menghitungAsta = null; };

// --- FORBASI (endpoint integrasi di backend FORBASI CT 111) ---

const forbasiSiap =() => Boolean(process.env.FORBASI_WA_AI_URL && process.env.FORBASI_WA_AI_TOKEN);

const forbasi = async (path, body) => {
	if (!forbasiSiap()) throw galat('Integrasi FORBASI belum diatur', 503);
	const r = await fetch(`${process.env.FORBASI_WA_AI_URL.replace(/\/$/, '')}/api/integrasi/wa-ai${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'x-integrasi-token': process.env.FORBASI_WA_AI_TOKEN },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(60000),
	});
	const json = await r.json().catch(() => ({}));
	if (!r.ok || !json.success) throw galat(`FORBASI: ${json.message || `HTTP ${r.status}`}`, r.status === 404 ? 404 : 502);
	return json.data;
};

const tanyaForbasi = async (pertanyaan, nomor) => {
	const d = await forbasi('/tanya', { nomor, pesan: String(pertanyaan).slice(0, 1000) });
	return potong(String(d?.jawaban || 'Tidak ada jawaban dari helpdesk FORBASI.'));
};

// --- Admin desa: pengelola akun tingkat desa (perangkat desa, staf desa) ---

// Akun DPMD dibuat per program: operator desa (role 'desa') memegang izin per fitur dan dikelola
// Admin Desa (role 'admin_desa'); akun lain dikelola DPMD.
const PROGRAM_DPMD = {
	bankeu: { label: 'Bantuan Keuangan (termasuk Bankeu Perubahan & LPJ Bantuan Provinsi)', operatorDesa: true },
	bumdes: { label: 'BUMDes', operatorDesa: true },
	kerjasama: { label: 'Kerja Sama Desa', operatorDesa: true },
	kelembagaan: { label: 'Kelembagaan (RT/RW, Posyandu, LPM, PKK, Karang Taruna)', operatorDesa: true },
	pemdes: { label: 'Perangkat Desa, Profil Desa, atau Produk Hukum', operatorDesa: true },
	presensi: { label: 'Presensi perangkat desa (login NIPD)' },
	admin_desa: { label: 'Admin Desa (pengelola akun desa)' },
	kecamatan: { label: 'Kecamatan' },
	dinas: { label: 'Dinas terkait / verifikator dinas' },
	pegawai: { label: 'Pegawai DPMD' },
};

// Operator program desa (role 'desa') dikelola Admin Desa (role 'admin_desa').
const akunTingkatDesa = (a) => Boolean(a?.desa_id) && String(a.role) === 'desa';

const formatNoHp = (no) => {
	let d = String(no || '').replace(/\D/g, '');
	if (d.startsWith('0')) d = `62${d.slice(1)}`;
	return d.length >= 9 ? `+${d}` : null;
};

// Teks kontak admin desa untuk model; null bila desa tidak ada.
const kontakDesa = async (desaId) => {
	const [desa] = await kueri(
		'SELECT d.nama, k.nama AS kecamatan FROM desas d LEFT JOIN kecamatans k ON k.id = d.kecamatan_id WHERE d.id = ?',
		[desaId],
	);
	if (!desa) return null;
	const admin = await kueri(
		"SELECT name, no_hp FROM users WHERE role = 'admin_desa' AND is_active = TRUE AND desa_id = ? ORDER BY id LIMIT 2",
		[desaId],
	);
	const tempat = `Desa ${desa.nama}${desa.kecamatan ? `, Kecamatan ${desa.kecamatan}` : ''}`;
	const ada = admin.map((a) => ({ nama: a.name, wa: formatNoHp(a.no_hp) })).filter((a) => a.wa);
	if (!ada.length) {
		return `${tempat} belum punya nomor WhatsApp Admin Desa yang terdaftar. Arahkan pengirim ke kantor desanya, atau ke Bidang Pemerintahan Desa DPMD bila tetap buntu.`;
	}
	return `Admin Desa ${tempat}: ${ada.map((a) => `${a.nama} (WhatsApp ${a.wa})`).join('; ')}. `
		+ 'Sampaikan nama dan nomor WhatsApp itu persis apa adanya ke pengirim, dan minta ia menghubunginya.';
};

const ARAHAN_DESA = 'Akun operator desa per program (Bantuan Keuangan, BUMDes, Kerja Sama Desa, Kelembagaan, Perangkat Desa/Profil/Produk Hukum) dikelola Admin Desa: lupa sandi, reset, dan pembuatan akun diurus Admin Desa dari desa itu lewat menu Manajemen Akun. ';

// Dipanggil alat model: cari desa dari nama (opsional kecamatan) lalu kembalikan kontak admin desanya.
const kontakAdminDesa = async ({ desa, kecamatan }) => {
	const nama = String(desa || '').replace(/^desa\s+/i, '').trim().slice(0, 60);
	if (nama.length < 3) return 'Nama desanya belum jelas; tanyakan nama desa dan kecamatannya.';
	const pola = (x) => `%${x.replace(/[\\%_]/g, '\\$&')}%`;
	const kec = String(kecamatan || '').replace(/^kec(amatan|\.)?\s+/i, '').trim().slice(0, 60);
	const desas = await kueri(
		`SELECT d.id, d.nama, k.nama AS kecamatan FROM desas d LEFT JOIN kecamatans k ON k.id = d.kecamatan_id
		  WHERE d.nama ILIKE ? ${kec ? 'AND k.nama ILIKE ?' : ''} ORDER BY (d.nama ILIKE ?) DESC, d.id LIMIT 6`,
		kec ? [pola(nama), pola(kec), nama] : [pola(nama), nama],
	);
	if (!desas.length) return `Desa "${nama}" tidak ditemukan di Kabupaten Bogor; tanyakan ejaan nama desa dan kecamatannya.`;
	const persis = desas.filter((d) => d.nama.toLowerCase() === nama.toLowerCase());
	const pilih = persis.length === 1 ? persis : desas;
	if (pilih.length > 1) return `Ada beberapa desa yang cocok: ${pilih.map((d) => `${d.nama} (Kec. ${d.kecamatan || '?'})`).join(', ')}. Tanyakan desa yang mana.`;
	return ARAHAN_DESA + (await kontakDesa(pilih[0].id));
};

// --- Permintaan reset sandi ---

const KOLOM = `id, sistem, kata, nomor, jid, nama_wa, status, dibuat, diproses, oleh, akun_label, catatan, program`;

const rapikan = (b) => ({
	...b,
	program_label: PROGRAM_DPMD[b.program]?.label || null,
	dibuat: b.dibuat ? new Date(b.dibuat).toISOString() : null,
	diproses: b.diproses ? new Date(b.diproses).toISOString() : null,
});

/**
 * desa_id bila akun yang dimaksud adalah akun tingkat desa (diurus admin desanya), selain itu null.
 * Acuan: akun yang cocok dengan kata (nama/email, atau NIPD persis), harus semuanya satu desa;
 * bila kata tidak menemukan apa pun, akun milik nomor pengirim sendiri.
 */
const desaPengelola = async (kata, nomor) => {
	const pola = `%${kata.replace(/[\\%_]/g, '\\$&')}%`;
	const cocok = await kueri(
		`SELECT role, desa_id FROM users
		  WHERE is_active = TRUE AND role <> 'superadmin'
		    AND (name ILIKE ? OR email ILIKE ? OR aparatur_desa_id IN (SELECT id FROM aparatur_desa WHERE nipd = ?))
		  LIMIT 5`,
		[pola, pola, kata],
	);
	if (cocok.length) {
		const desa = new Set(cocok.map((a) => String(a.desa_id)));
		return cocok.every(akunTingkatDesa) && desa.size === 1 ? cocok[0].desa_id : null;
	}
	const sendiri = await akunDpmd(nomor);
	return akunTingkatDesa(sendiri) ? sendiri.desa_id : null;
};

// Dipanggil alat model. Mengembalikan teks untuk model; tidak pernah mengubah sandi.
const TANPA_AKUN = '(tidak disebut)';
const catatPermintaan = async ({ sistem, kata, program, nomor, jid, namaWa }) => {
	if (!['dpmd', 'forbasi'].includes(sistem)) return 'Sistem harus dpmd atau forbasi; tanyakan dulu ke pengirim.';
	if (sistem === 'dpmd' && !PROGRAM_DPMD[program]) return 'Program akunnya belum jelas: tanyakan dulu akun itu dipakai untuk program/menu apa di aplikasi DPMD (setiap program punya akun sendiri), lalu panggil lagi dengan program itu.';
	// DPMD boleh tanpa nama akun: satu orang bisa punya beberapa akun, pengelola mengecek di Manajemen Akun.
	const k = String(kata || '').trim().slice(0, 100) || (sistem === 'dpmd' ? TANPA_AKUN : '');
	if (k.length < 2) return 'Nama akun/email/username belum jelas; tanyakan dulu ke pengirim.';
	if (sistem === 'forbasi' && !forbasiSiap()) return 'Reset sandi FORBASI belum bisa lewat chat ini; minta pengirim memakai helpdesk FORBASI.';
	const [{ n }] = await kueri(
		"SELECT COUNT(*)::int AS n FROM wa_ai_permintaan WHERE nomor = ? AND dibuat > NOW() - INTERVAL '24 hours'",
		[String(nomor || '')],
	);
	if (n >= MAKS_PERMINTAAN_HARIAN) return 'Permintaan dari nomor ini sudah banyak hari ini; sampaikan admin akan memprosesnya, jangan catat lagi.';
	if (sistem === 'dpmd' && PROGRAM_DPMD[program].operatorDesa) {
		const desaId = await desaPengelola(k, nomor);
		if (desaId) {
			const kontak = await kontakDesa(desaId);
			if (kontak) return `Permintaan TIDAK dicatat. ${ARAHAN_DESA}${kontak}`;
		}
	}
	const [baru] = await kueri(
		'INSERT INTO wa_ai_permintaan (sistem, kata, nomor, jid, nama_wa, program) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
		[sistem, k, String(nomor || ''), jid, namaWa ? String(namaWa).slice(0, 100) : null, sistem === 'dpmd' ? program : null],
	);
	beritahuPengelola(sistem, nomor).catch((e) => logger.warn(`WA AI: push permintaan gagal: ${e.message}`));
	return `Permintaan #${baru.id} tercatat. Sandi BELUM berubah: admin akan memeriksa dulu, lalu sandi baru dikirim lewat chat ini. Sampaikan itu ke pengirim; jangan menyebut atau mengarang sandi.`;
};

// Push hanya ke akun pengelola WhatsApp (isinya chat pribadi), bukan semua superadmin.
const pushPengelola = async ({ title, body, type = 'wa_ai' }) => {
	const nama = String(process.env.WA_AI_PENGELOLA || 'borgxy').split(',').map((x) => x.trim()).filter(Boolean);
	const akun = await prisma.users.findMany({ where: { role: 'superadmin', name: { in: nama, mode: 'insensitive' } }, select: { id: true } });
	if (!akun.length) return;
	const push = require('./pushNotification.service');
	await push.sendToRoles([], { title, body, data: { type, url: '/superadmin/whatsapp-ai' } }, { userIds: akun.map((a) => String(a.id)) });
};

const beritahuPengelola = (sistem, nomor) => pushPengelola({
	title: 'Permintaan reset sandi lewat WhatsApp',
	body: `${sistem.toUpperCase()} · +${nomor || '?'} menunggu persetujuan Anda.`,
	type: 'wa_ai_permintaan',
});

const daftarPermintaan = async () => (await kueri(
	`SELECT ${KOLOM} FROM wa_ai_permintaan ORDER BY (status IN ('menunggu', 'gagal')) DESC, dibuat DESC LIMIT 50`,
)).map(rapikan);

const jumlahMenunggu = async () => Number((await kueri("SELECT COUNT(*)::int AS n FROM wa_ai_permintaan WHERE status = 'menunggu'"))[0]?.n) || 0;

const ambilPermintaan = async (id) => {
	const [b] = await kueri(`SELECT ${KOLOM} FROM wa_ai_permintaan WHERE id = ?`, [Number(id)]);
	if (!b) throw galat('Permintaan tidak ditemukan', 404);
	return b;
};

const kandidat = async (id) => {
	const p = await ambilPermintaan(id);
	if (p.sistem === 'forbasi') return forbasi('/cari-akun', { kata: p.kata, nomor: p.nomor });
	const pola = `%${p.kata.replace(/[\\%_]/g, '\\$&')}%`;
	const baris = await kueri(
		`SELECT id, name, email, role, (${NOMOR_SQL} = ?) AS cocok FROM users
		  WHERE is_active = TRUE AND role <> 'superadmin' AND (name ILIKE ? OR email ILIKE ? OR ${NOMOR_SQL} = ?)
		  ORDER BY (${NOMOR_SQL} = ?) DESC, id LIMIT 5`,
		[p.nomor, pola, pola, p.nomor, p.nomor],
	);
	return baris.map((b) => ({ id: String(b.id), username: b.email, nama: b.name, peran: b.role, cocok_nomor: Boolean(Number(b.cocok)) }));
};

// Klaim atomik: dua klik bersamaan tidak bisa menyetel ulang dua kali. 'gagal' boleh dicoba lagi.
const klaim = async (id, statusBaru) => {
	const [b] = await kueri(
		`UPDATE wa_ai_permintaan SET status = ?, diproses = NOW() WHERE id = ? AND status IN ('menunggu', 'gagal') RETURNING ${KOLOM}`,
		[statusBaru, Number(id)],
	);
	if (!b) throw galat('Permintaan sudah diproses', 409);
	return b;
};

const selesai = (id, { status, oleh, akunId, akunLabel, catatan }) => jalankan(
	'UPDATE wa_ai_permintaan SET status = ?, oleh = ?, akun_id = ?, akun_label = ?, catatan = ?, diproses = NOW() WHERE id = ?',
	[status, oleh || null, akunId ? String(akunId) : null, akunLabel || null, catatan || null, Number(id)],
);

const setelDpmd = async (akunId, pengelola) => {
	const target = await prisma.users.findUnique({ where: { id: BigInt(akunId) }, select: { id: true, name: true, email: true, role: true, is_active: true } });
	if (!target || !target.is_active) throw galat('Akun DPMD tidak ditemukan atau nonaktif', 404);
	if (String(target.role) === 'superadmin') throw galat('Akun superadmin tidak bisa disetel ulang lewat WhatsApp', 403);
	// Sama dengan reset lewat Gema: sandi default, dan pemilik akun dipaksa menggantinya saat login.
	await prisma.users.update({
		where: { id: target.id },
		data: { password: await bcrypt.hash(SANDI_DEFAULT, 10), plain_password: SANDI_DEFAULT, updated_at: new Date() },
	});
	ActivityLogger.log({
		userId: pengelola?.id,
		userName: pengelola?.name || 'Pengelola WhatsApp AI',
		userRole: pengelola?.role || 'superadmin',
		module: 'wa_ai',
		action: 'reset_password',
		entityType: 'user',
		entityId: String(target.id),
		entityName: target.name,
		description: `${pengelola?.name || 'Pengelola'} menyetujui reset sandi akun ${target.name} (${target.email}) yang diminta lewat WhatsApp`,
		newValue: { password: 'default', via: 'wa_ai' },
	});
	return {
		label: `${target.name} (${target.email})`,
		pesan: `Sandi akun DPMD Anda (${target.email}) sudah disetel ulang ke sandi default: ${SANDI_DEFAULT}\n`
			+ 'Silakan masuk di https://dpmd.bogorkab.go.id lalu ganti sandinya; sistem akan memintanya. '
			+ 'Verifikasi 2 langkah (Google Authenticator) tetap seperti biasa.',
	};
};

const setelForbasi = async (akunId) => {
	const d = await forbasi('/reset-sandi', { user_id: Number(akunId) });
	return {
		label: `@${d.username}`,
		pesan: `Sandi akun FORBASI Anda (@${d.username}) sudah disetel ulang.\nSandi sementara: ${d.sandi_sementara}\n`
			+ 'Silakan masuk di https://forbasi.or.id lalu segera ganti sandinya.',
	};
};

/**
 * Setujui permintaan: setel ulang sandi akun pilihan pengelola, lalu kirim lewat chat peminta.
 * `wa` = { kirimTeks, catat } dari waAi.service (disuntik agar tidak saling require).
 */
const setujui = async (id, akunId, pengelola, wa) => {
	if (!akunId || !/^\d+$/.test(String(akunId))) throw galat('akun_id wajib dipilih');
	const p = await klaim(id, 'diproses');
	let hasil;
	try {
		hasil = p.sistem === 'forbasi' ? await setelForbasi(akunId) : await setelDpmd(akunId, pengelola);
	} catch (e) {
		await selesai(id, { status: 'gagal', oleh: pengelola?.name, akunId, catatan: `Sandi tidak diubah: ${e.message}`.slice(0, 250) });
		throw e;
	}
	let terkirim = true;
	try {
		await wa.kirimTeks(p.jid, hasil.pesan);
	} catch (e) {
		terkirim = false;
		logger.warn(`WA AI: sandi #${id} sudah disetel tapi WA gagal: ${e.message}`);
	}
	await selesai(id, terkirim
		? { status: 'disetujui', oleh: pengelola?.name, akunId, akunLabel: hasil.label }
		// Sandi FORBASI sementara tidak disimpan di mana pun: setujui ulang untuk membuat sandi baru.
		: { status: 'gagal', oleh: pengelola?.name, akunId, akunLabel: hasil.label, catatan: 'Sandi sudah diubah, tapi pesan WhatsApp gagal terkirim. Setujui ulang untuk mengirim sandi baru.' });
	wa.catat('sandi_disetel', p.jid, { alasan: `${p.sistem.toUpperCase()} ${hasil.label}${terkirim ? '' : ' (WA gagal)'}` });
	return { status: terkirim ? 'disetujui' : 'gagal', terkirim };
};

const tolak = async (id, pengelola, wa) => {
	const p = await klaim(id, 'ditolak');
	await selesai(id, { status: 'ditolak', oleh: pengelola?.name });
	try {
		await wa.kirimTeks(p.jid, 'Mohon maaf, permintaan reset sandi belum bisa kami proses lewat chat ini. Silakan hubungi admin aplikasinya secara langsung ya.');
	} catch (e) {
		logger.warn(`WA AI: pesan penolakan #${id} gagal: ${e.message}`);
	}
	return { status: 'ditolak' };
};

module.exports = {
	akunDpmd, pelakuGema, tanyaDpmd, wilayahAkun, tanyaWilayah, cocokCepat, siapCepat, teksChat, jawabCepat, panduanAplikasi, uraiAlur, _aturAlur, PANDUAN_KOSONG, catatTakTerjawab, daftarTakTerjawab, selesaiTakTerjawab, astaSiap, tanyaAsta, cekAsta, normWil, _resetAsta, forbasiSiap, tanyaForbasi, kontakAdminDesa,
	catatPermintaan, daftarPermintaan, jumlahMenunggu, kandidat, setujui, tolak, pushPengelola, PROGRAM_DPMD,
};
