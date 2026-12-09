const prisma = require('../config/prisma');
const { AKSI, catatLogAparatur, ambilLogAparatur } = require('../utils/aparaturLog');
const { Prisma } = require('@prisma/client');
const { tanggalBerubah } = require('./aparatur-desa.controller');
const {
	ITEM_VERIFIKASI,
	KUNCI_ITEM,
	buatNipd,
	itemBerlaku,
	ringkasVerifikasi,
	catatanUntukDesa,
	kodeJabatan,
	kendalaJabatan,
	kodeWilayah,
} = require('../utils/aparaturNipd');
const { periksaKolomSpam } = require('../utils/teksSpam');
const { identitasKurang } = require('../utils/aparaturIdentitas');
const { tanggalWib, epochDetik } = require('../config/dialek');

// Tabel aparatur_desa tidak punya kolom pembeda perangkat desa vs BPD —
// satu-satunya penanda ada di teks jabatan. Aturannya ditulis sekali di sini
// supaya daftar dan statistik tidak pernah memakai definisi yang berbeda.
const KATA_BPD = ['bpd', 'badan permusyawaratan'];
// Staf desa ("Staf Desa", "Staf Seksi …", "STAFF") bukan perangkat desa: tidak ber-NIPD, didaftar terpisah.
const KATA_STAF = ['staf'];
const JENIS_APARATUR = ['perangkat', 'staf', 'bpd'];

/** Jenis satu baris, dari aturan yang sama dengan penyaring di bawah. */
const jenisAparatur = (jabatan = '') => {
	const teks = String(jabatan).toLowerCase();
	if (KATA_BPD.some((kata) => teks.includes(kata))) return 'bpd';
	return KATA_STAF.some((kata) => teks.includes(kata)) ? 'staf' : 'perangkat';
};

/** `jenis`: 'perangkat' | 'staf' | 'bpd'. Nilai lain (atau kosong) = tanpa penyaringan. */
const filterJenis = (jenis) => {
	const ada = (kata) => ({ jabatan: { contains: kata } });
	const tanpa = (kata) => ({ jabatan: { not: { contains: kata } } });
	if (jenis === 'bpd') return { OR: KATA_BPD.map(ada) };
	if (jenis === 'staf') return { AND: [{ OR: KATA_STAF.map(ada) }, ...KATA_BPD.map(tanpa)] };
	if (jenis === 'perangkat') return { AND: [...KATA_BPD, ...KATA_STAF].map(tanpa) };
	return null;
};

// Padanan SQL jenisAparatur untuk tabel beralias `a`. `jenis` sudah divalidasi ke JENIS_APARATUR.
const SQL_BPD = `(a.jabatan ILIKE '%bpd%' OR a.jabatan ILIKE '%badan permusyawaratan%')`;
const SQL_STAF = `(a.jabatan ILIKE '%staf%' AND NOT ${SQL_BPD})`;
const SQL_JENIS = `CASE WHEN ${SQL_BPD} THEN 'bpd' WHEN a.jabatan ILIKE '%staf%' THEN 'staf' ELSE 'perangkat' END`;
const saringJenisSql = (jenis) =>
	jenis === 'bpd' ? ` AND ${SQL_BPD}` : jenis === 'staf' ? ` AND ${SQL_STAF}` : jenis === 'perangkat' ? ` AND NOT ${SQL_BPD} AND a.jabatan NOT ILIKE '%staf%'` : '';
const jenisDari = (q) => (JENIS_APARATUR.includes(q) ? q : null);

/**
 * Penyaring daftar aparatur — dipakai mode tabel maupun mode per wilayah,
 * supaya dua mode tidak pernah menampilkan populasi yang berbeda.
 */
// Rentang usia sama persis dengan pengelompokan di getStats, supaya klik
// batang "25-34" membuka orang yang sama dengan yang dihitung batangnya.
const RENTANG_USIA = { '< 25': [0, 24], '25-34': [25, 34], '35-44': [35, 44], '45-54': [45, 54], '55+': [55, 200] };
const tahunLalu = (tahun) => {
	const d = new Date();
	d.setFullYear(d.getFullYear() - tahun);
	return d;
};

// Penyaring pilihan ganda dikirim dipisah koma ("12,15"). Satu nilai tetap
// sah, jadi tautan lama dan pop-up grafik tidak perlu diubah.
const daftarNilai = (nilai) =>
	(Array.isArray(nilai) ? nilai : String(nilai ?? '').split(','))
		.map((v) => String(v).trim())
		.filter(Boolean);
const satuAtauBanyak = (daftar) => (daftar.length === 1 ? daftar[0] : { in: daftar });
const daftarId = (nilai) => daftarNilai(nilai).map((v) => parseInt(v, 10)).filter(Number.isFinite);

const bangunWhere = ({
	search, kecamatan_id, desa_id, jabatan, jenis, jenis_kelamin, status, pendidikan,
	usia, verifikasi, jabatan_in,
}) => {
	const where = {};

	// Semua syarat tambahan dikumpulkan di AND supaya tidak bertabrakan dengan
	// `where.OR` milik pencarian.
	const dan = [];
	const whereJenis = filterJenis(jenis);
	if (whereJenis) dan.push(whereJenis);

	if (usia && RENTANG_USIA[usia]) {
		const [min, max] = RENTANG_USIA[usia];
		dan.push({ tanggal_lahir: { gt: tahunLalu(max + 1), lte: tahunLalu(min) } });
	}

	if (verifikasi === 'terverifikasi' || verifikasi === 'ditolak') dan.push({ status_verifikasi: verifikasi });
	else if (verifikasi === 'belum') dan.push({ status_verifikasi: null });

	// Daftar ejaan mentah hasil penerjemahan jabatan baku (lihat
	// ejaanJabatanBaku) — kartu "KEPALA URUSAN KEUANGAN" juga memuat "KAUR KEUANGAN".
	if (Array.isArray(jabatan_in)) dan.push({ jabatan: { in: jabatan_in } });

	if (dan.length) where.AND = dan;

	if (search) {
		where.OR = [
			{ nama_lengkap: { contains: search } },
			{ jabatan: { contains: search } },
		];
	}

	const idDesa = daftarId(desa_id);
	const idKecamatan = daftarId(kecamatan_id);
	if (idDesa.length) {
		where.desa_id = satuAtauBanyak(idDesa);
	} else if (idKecamatan.length) {
		where.desas = {
			kecamatan_id: satuAtauBanyak(idKecamatan),
		};
	}

	if (jabatan) {
		where.jabatan = { contains: jabatan };
	}

	if (daftarNilai(jenis_kelamin).length) {
		where.jenis_kelamin = satuAtauBanyak(daftarNilai(jenis_kelamin));
	}

	if (daftarNilai(status).length) {
		where.status = satuAtauBanyak(daftarNilai(status));
	}

	// Kolomnya VarChar bebas dan isinya berasal dari dua sumber data dengan
	// penulisan berbeda ("S1" vs "STRATA I / DIPLOMA IV"). UI mengelompokkan
	// ejaan-ejaan itu jadi satu pilihan lalu mengirimkannya dipisah koma,
	// jadi di sini diterima sebagai daftar.
	if (pendidikan) {
		const nilai = String(pendidikan)
			.split(',')
			.map((v) => v.trim())
			.filter(Boolean);
		// "Tidak Diketahui" di statistik adalah label untuk kolom kosong.
		const kosong = nilai.includes('Tidak Diketahui');
		const isi = nilai.filter((v) => v !== 'Tidak Diketahui');
		if (kosong) {
			(where.AND = where.AND || []).push({
				OR: [{ pendidikan_terakhir: { in: isi } }, { pendidikan_terakhir: null }, { pendidikan_terakhir: '' }],
			});
		} else if (isi.length === 1) {
			where.pendidikan_terakhir = isi[0];
		} else if (isi.length > 1) {
			where.pendidikan_terakhir = { in: isi };
		}
	}

	return where;
};

/**
 * Jabatan baku (label kartu Komposisi Jabatan) → seluruh ejaan mentah yang
 * dibakukan ke label itu. Dihitung dari data, bukan tabel tetap, jadi ejaan
 * baru yang masuk ikut terbawa.
 */
const ejaanJabatanBaku = async (labelGabungan, jenis) => {
	// Boleh beberapa label sekaligus, dipisah koma (pilihan ganda).
	const target = new Set(daftarNilai(labelGabungan).map((label) => label.toUpperCase()));
	const grup = await prisma.aparatur_desa.groupBy({ by: ['jabatan'], where: filterJenis(jenis) || {} });
	return grup.map((g) => g.jabatan).filter((j) => target.has(bakuJabatan(j)));
};

/**
 * Seberapa jauh pemeriksaan satu baris — dipakai antrean Meja Verifikasi dan
 * tabel, supaya yang setengah diperiksa terbedakan dari yang belum disentuh.
 * Aturan itemnya sama dengan yang memutus status ringkas (itemBerlaku).
 */
const progresVerifikasi = (row) => {
	const berlaku = itemBerlaku(row);
	const keputusan = row.verifikasi_item && typeof row.verifikasi_item === 'object' ? row.verifikasi_item : {};
	const diperiksa = berlaku.filter((item) => item.ada);
	return {
		total: diperiksa.length,
		diperiksa: diperiksa.filter((item) => keputusan[item.key]?.status).length,
		tidak_sesuai: diperiksa.filter((item) => keputusan[item.key]?.status === 'tidak_sesuai').length,
		wajib_kosong: berlaku.filter((item) => item.wajib && !item.ada).map((item) => item.label),
	};
};

/**
 * Get all aparatur desa across all desas (for bidang/pemdes users)
 * Supports search, filtering by kecamatan/desa/jabatan/gender/status, and pagination
 */
const getAllAparaturDesa = async (req, res) => {
	try {
		const { page = 1, limit = 20 } = req.query;

		const pageNum = Math.max(1, parseInt(page) || 1);
		const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
		const skip = (pageNum - 1) * limitNum;

		const jabatan_in = req.query.jabatan_baku ? await ejaanJabatanBaku(req.query.jabatan_baku, req.query.jenis) : undefined;
		const where = bangunWhere({ ...req.query, jabatan_in });

		const [data, totalItems] = await Promise.all([
			prisma.aparatur_desa.findMany({
				where,
				// Daftar ini terbuka untuk seluruh peran internal; NIK & WhatsApp
				// hanya dibuka per orang di detail.
				omit: { nik: true, whatsapp: true },
				include: {
					desas: {
						select: {
							id: true,
							nama: true,
							kode: true,
							kecamatans: {
								select: {
									id: true,
									nama: true,
									kode: true,
								},
							},
						},
					},
				},
				orderBy: [
					{ desas: { kecamatans: { nama: 'asc' } } },
					{ desas: { nama: 'asc' } },
					{ nama_lengkap: 'asc' },
				],
				skip,
				take: limitNum,
			}),
			prisma.aparatur_desa.count({ where }),
		]);

		const totalPages = Math.ceil(totalItems / limitNum);

		res.json({
			success: true,
			message: 'Daftar Aparatur Desa',
			data: data.map((row) => ({ ...row, progres_verifikasi: progresVerifikasi(row) })),
			meta: {
				page: pageNum,
				limit: limitNum,
				totalItems,
				totalPages,
			},
		});
	} catch (error) {
		console.error('Error fetching aparatur desa (pemdes):', error);
		res.status(500).json({
			success: false,
			message: 'Gagal mengambil data aparatur desa',
			error: error.message,
		});
	}
};

// Urutan jabatan di dalam satu desa. Dicocokkan dari atas ke bawah, jadi yang
// lebih khusus harus lebih dulu ("wakil ketua" sebelum "ketua"). Dua gaya
// penulisan yang hidup berdampingan di data ("KAUR KEUANGAN" dan "Kepala
// Urusan Keuangan") sengaja ditampung satu pola yang sama.
const URUTAN_JABATAN = [
	{ pola: /kepala\s*desa|^\s*kades\b/i, urutan: 10 },
	{ pola: /sekretaris\s*desa|^\s*sekdes\b/i, urutan: 20 },
	{ pola: /^\s*(kaur|kepala\s*urusan)/i, urutan: 30 },
	{ pola: /^\s*(kasi|kepala\s*seksi)/i, urutan: 40 },
	{ pola: /^\s*(kadus|kepala\s*dusun)/i, urutan: 50 },
	{ pola: /wakil\s*ketua/i, urutan: 70 },
	{ pola: /ketua/i, urutan: 60 },
	{ pola: /sekretaris/i, urutan: 80 },
	{ pola: /anggota/i, urutan: 90 },
	{ pola: /staf/i, urutan: 95 },
];

// "KADUS I" … "KADUS IX" berbagi satu peringkat; angka Romawi di ujung nama
// jabatan jadi penentu urutan di antara mereka — urut abjad akan menaruh
// "KADUS IX" sebelum "KADUS V".
const angkaRomawi = (teks) => {
	const NILAI = { I: 1, V: 5, X: 10 };
	const huruf = teks.toUpperCase();
	let total = 0;
	for (let i = 0; i < huruf.length; i++) {
		const nilai = NILAI[huruf[i]];
		if (!nilai) return 0;
		total += NILAI[huruf[i + 1]] > nilai ? -nilai : nilai;
	}
	return total;
};

// Satu jabatan yang sama ditulis dua gaya di data ("KAUR KEUANGAN" dan
// "Kepala Urusan Keuangan"), plus beda huruf besar-kecil. Tanpa disamakan,
// rekap per jabatan akan memecah satu posisi jadi dua baris.
const bakuJabatan = (jabatan = '') => {
	let teks = String(jabatan).toUpperCase().replace(/\s+/g, ' ').trim();
	teks = teks
		.replace(/^KAUR\b/, 'KEPALA URUSAN')
		.replace(/^KASI\b/, 'KEPALA SEKSI')
		.replace(/^KADUS\b/, 'KEPALA DUSUN');
	// Dua penamaan untuk urusan yang sama.
	teks = teks.replace(/^KEPALA URUSAN (UMUM DAN TU|TATA USAHA DAN UMUM)$/, 'KEPALA URUSAN TATA USAHA & UMUM');
	teks = teks.replace(/^KEPALA SEKSI KESEJAHTERAAN( RAKYAT)?$/, 'KEPALA SEKSI KESEJAHTERAAN');
	return teks || 'TIDAK DIISI';
};

const peringkatJabatan = (jabatan = '') => {
	const cocok = URUTAN_JABATAN.find((item) => item.pola.test(jabatan));
	const romawi = jabatan.match(/\b([IVX]+)\s*$/i);
	return { urutan: cocok ? cocok.urutan : 99, nomor: romawi ? angkaRomawi(romawi[1]) : 0 };
};

/**
 * Daftar aparatur dikelompokkan Kecamatan → Desa, isinya urut jabatan
 * (kepala desa dulu, lalu sekdes, dst; BPD dari ketua ke anggota).
 *
 * Tanpa halaman: mode ini memang memperlihatkan seluruh wilayah sekaligus,
 * jadi kolom yang diambil dipangkas seperlunya agar muatannya tetap ringan.
 */
const getGrouped = async (req, res) => {
	try {
		const where = bangunWhere(req.query);

		const rows = await prisma.aparatur_desa.findMany({
			where,
			select: {
				id: true,
				nama_lengkap: true,
				jabatan: true,
				nipd: true,
				status: true,
				jenis_kelamin: true,
				file_pas_foto: true,
				status_verifikasi: true,
				desas: {
					select: {
						id: true,
						nama: true,
						kode: true,
						kecamatans: { select: { id: true, nama: true, kode: true } },
					},
				},
			},
		});

		const kecamatans = new Map();
		const tempatDesa = (desa, kec) => {
			const idKec = String(kec.id);
			let kecamatan = kecamatans.get(idKec);
			if (!kecamatan) {
				kecamatan = { id: idKec, nama: kec.nama, kode: kec.kode || null, total: 0, desa: new Map() };
				kecamatans.set(idKec, kecamatan);
			}
			const idDesa = String(desa.id);
			let entriDesa = kecamatan.desa.get(idDesa);
			if (!entriDesa) {
				entriDesa = { id: idDesa, nama: desa.nama, kode: desa.kode || null, total: 0, aktif: 0, terverifikasi: 0, aparatur: [] };
				kecamatan.desa.set(idDesa, entriDesa);
			}
			return { kecamatan, entriDesa };
		};

		// Tanpa penyaring isi, seluruh desa ikut tampil — termasuk yang belum
		// punya satu aparatur pun. Justru itu yang dicari bidang: desa mana
		// yang harus ditagih atau diisikan. Kelurahan tidak ikut; perangkatnya
		// bukan aparatur desa.
		const { search, jabatan, jenis_kelamin, status, pendidikan, kecamatan_id, desa_id } = req.query;
		if (!search && !jabatan && !jenis_kelamin && !status && !pendidikan) {
			const semuaDesa = await prisma.desas.findMany({
				where: {
					status_pemerintahan: 'desa',
					...(desa_id ? { id: BigInt(desa_id) } : kecamatan_id ? { kecamatan_id: BigInt(kecamatan_id) } : {}),
				},
				select: { id: true, nama: true, kode: true, kecamatans: { select: { id: true, nama: true, kode: true } } },
			});
			for (const desa of semuaDesa) if (desa.kecamatans) tempatDesa(desa, desa.kecamatans);
		}

		for (const row of rows) {
			const desa = row.desas;
			const kec = desa?.kecamatans;
			// Aparatur tanpa desa/kecamatan tidak punya tempat di pohon wilayah.
			if (!desa || !kec) continue;

			const { kecamatan, entriDesa } = tempatDesa(desa, kec);
			if (row.status === 'Aktif') {
				entriDesa.aktif += 1;
				if (row.status_verifikasi === 'terverifikasi') entriDesa.terverifikasi += 1;
			}

			const { urutan, nomor } = peringkatJabatan(row.jabatan || '');
			entriDesa.aparatur.push({
				id: row.id,
				nama_lengkap: row.nama_lengkap,
				jabatan: row.jabatan,
				nipd: row.nipd,
				status: row.status,
				jenis_kelamin: row.jenis_kelamin,
				file_pas_foto: row.file_pas_foto,
				status_verifikasi: row.status_verifikasi,
				urutan,
				nomor,
			});
			entriDesa.total += 1;
			kecamatan.total += 1;
		}

		const perNama = (a, b) => a.nama.localeCompare(b.nama, 'id');
		const data = [...kecamatans.values()]
			.map((kecamatan) => {
				const daftarDesa = [...kecamatan.desa.values()];
				return {
				...kecamatan,
				desa_terisi: daftarDesa.filter((desa) => desa.total > 0).length,
				aktif: daftarDesa.reduce((jumlah, desa) => jumlah + desa.aktif, 0),
				terverifikasi: daftarDesa.reduce((jumlah, desa) => jumlah + desa.terverifikasi, 0),
				desa: daftarDesa
					.map((desa) => ({
						...desa,
						// Yang aktif dulu — seluruh susunan jabatan dari kepala desa ke
						// bawah — baru yang nonaktif dengan susunan yang sama di
						// bawahnya. Bukan sekadar mengurut jabatan lalu menyelipkan
						// yang nonaktif di tengah-tengah jajarannya.
						aparatur: desa.aparatur.sort(
							(a, b) =>
								(a.status === 'Aktif' ? 0 : 1) - (b.status === 'Aktif' ? 0 : 1) ||
								a.urutan - b.urutan ||
								a.nomor - b.nomor ||
								a.nama_lengkap.localeCompare(b.nama_lengkap, 'id')
						),
					}))
					.sort(perNama),
				};
			})
			.sort(perNama);

		res.json({
			success: true,
			message: 'Aparatur Desa per wilayah',
			data,
			meta: {
				totalItems: rows.length,
				totalKecamatan: data.length,
				totalDesa: data.reduce((jumlah, kecamatan) => jumlah + kecamatan.desa.length, 0),
			},
		});
	} catch (error) {
		console.error('Error fetching aparatur desa per wilayah:', error);
		res.status(500).json({
			success: false,
			message: 'Gagal mengambil data aparatur desa per wilayah',
			error: error.message,
		});
	}
};

/**
 * Dua hal yang perlu ditindaklanjuti bidang, untuk kolom notifikasi:
 * perangkat desa yang sudah lewat 60 tahun dan yang belum diputus verifikasinya.
 *
 * Keduanya sengaja dibatasi yang berstatus Aktif — yang sudah nonaktif tidak
 * menuntut tindakan apa pun, dan ikut menghitungnya hanya menggelembungkan
 * angka sampai notifikasinya diabaikan orang.
 */
const USIA_LANJUT = 60;

const getNotifikasi = async (req, res) => {
	try {
		const jenis = JENIS_APARATUR.includes(req.query.jenis) ? req.query.jenis : null;
		const dasar = { ...bangunWhere({ jenis }), status: 'Aktif' };

		const batasLahir = new Date();
		batasLahir.setFullYear(batasLahir.getFullYear() - USIA_LANJUT);

		const pilih = {
			id: true,
			nama_lengkap: true,
			jabatan: true,
			tanggal_lahir: true,
			desas: { select: { nama: true } },
		};
		const urut = { desas: { nama: 'asc' } };

		// Batas 60 tahun hanya berlaku untuk perangkat desa (UU 6/2014 Pasal 53):
		// kepala desa (termasuk PJ) dan BPD tidak dibatasi usia, jadi tidak
		// boleh muncul di sini — dulu ikut terdaftar dan malah ditolak verifikator.
		const whereUsia = {
			...dasar,
			AND: [
				...(dasar.AND || []),
				// Staf desa tetap ikut diperiksa seperti sebelum dipisah dari perangkat.
				{ NOT: filterJenis('bpd') },
				...['kepala desa', 'kades'].map((kata) => ({ jabatan: { not: { contains: kata } } })),
			],
			tanggal_lahir: { lt: batasLahir },
		};
		const whereVerifikasi = { ...dasar, status_verifikasi: null };

		const [totalUsia, contohUsia, totalVerifikasi, contohVerifikasi] = await Promise.all([
			prisma.aparatur_desa.count({ where: whereUsia }),
			prisma.aparatur_desa.findMany({ where: whereUsia, select: pilih, orderBy: { tanggal_lahir: 'asc' }, take: 5 }),
			prisma.aparatur_desa.count({ where: whereVerifikasi }),
			prisma.aparatur_desa.findMany({ where: whereVerifikasi, select: pilih, orderBy: urut, take: 5 }),
		]);

		const ringkas = (rows) =>
			rows.map((row) => ({
				id: row.id,
				nama_lengkap: row.nama_lengkap,
				jabatan: row.jabatan,
				desa: row.desas?.nama || null,
				tanggal_lahir: row.tanggal_lahir,
			}));

		res.json({
			success: true,
			data: {
				batas_usia: USIA_LANJUT,
				usia_lanjut: { total: totalUsia, contoh: ringkas(contohUsia) },
				menunggu_verifikasi: { total: totalVerifikasi, contoh: ringkas(contohVerifikasi) },
			},
		});
	} catch (error) {
		console.error('Error fetching notifikasi aparatur:', error);
		res.status(500).json({
			success: false,
			message: 'Gagal mengambil notifikasi aparatur',
			error: error.message,
		});
	}
};

/**
 * Riwayat terbaru lintas desa — untuk kolom aktivitas di halaman bidang.
 *
 * Log disimpan tanpa relasi Prisma ke `aparatur_desa` (id-nya UUID), jadi
 * identitas orangnya diambil lewat satu query menyusul, bukan join.
 */
const getRiwayatTerbaru = async (req, res) => {
	try {
		const batas = Math.min(50, Math.max(1, parseInt(req.query.limit) || 20));
		const jenis = JENIS_APARATUR.includes(req.query.jenis) ? req.query.jenis : null;

		// Halaman berikutnya ditunjuk id log terakhir yang sudah dikirim, bukan
		// offset: dengan begitu server tidak perlu melompati baris yang sudah
		// lewat, dan catatan baru yang masuk di tengah penelusuran tidak membuat
		// baris tergeser atau terlewat.
		const cursor = req.query.cursor ? BigInt(String(req.query.cursor)) : null;

		// Jenis tidak tersimpan di tabel log — hanya bisa dibaca dari jabatan
		// orangnya. Jadi log diambil berlebih lalu disaring, memakai aturan yang
		// sama dengan filterJenis.
		// ponytail: pengambilan berlebih 5x; kalau satu jenis nyaris tak pernah
		// disentuh dan halamannya sering terisi kurang, ganti ke query gabungan.
		const ambil = jenis ? Math.min(batas * 5, 250) : batas;
		const logs = await prisma.aparatur_desa_logs.findMany({
			where: cursor ? { id: { lt: cursor } } : {},
			orderBy: { id: 'desc' },
			take: ambil,
		});

		const idAparatur = [...new Set(logs.map((log) => log.aparatur_id))];
		const orang = idAparatur.length
			? await prisma.aparatur_desa.findMany({
					where: { id: { in: idAparatur } },
					select: {
						id: true,
						nama_lengkap: true,
						jabatan: true,
						desas: { select: { nama: true, kecamatans: { select: { nama: true } } } },
					},
			  })
			: [];
		const petaOrang = new Map(orang.map((row) => [row.id, row]));

		const tersaring = logs
			.filter((log) => {
				if (!jenis) return true;
				const aparatur = petaOrang.get(log.aparatur_id);
				// Baris yang sudah terhapus tidak bisa ditentukan jenisnya, jadi
				// tidak ikut di panel yang memang khusus satu jenis.
				return aparatur ? jenisAparatur(aparatur.jabatan) === jenis : false;
			});

		const data = tersaring
			.slice(0, batas)
			.map((log) => {
			const aparatur = petaOrang.get(log.aparatur_id);
			return {
				id: String(log.id),
				aksi: log.aksi,
				keterangan: log.keterangan,
				oleh_nama: log.oleh_nama,
				oleh_peran: log.oleh_peran,
				created_at: log.created_at,
				aparatur_id: log.aparatur_id,
				// Baris yang sudah dihapus tetap ditampilkan apa adanya, tidak
				// disembunyikan — penghapusan justru kejadian yang perlu terlihat.
				nama_lengkap: aparatur?.nama_lengkap || null,
				jabatan: aparatur?.jabatan || null,
				desa: aparatur?.desas?.nama || null,
				kecamatan: aparatur?.desas?.kecamatans?.nama || null,
			};
			});

		// Penunjuk halaman berikutnya diambil dari baris terakhir yang dikirim.
		// Kalau satu halaman habis tersaring, penunjuknya jatuh ke baris mentah
		// terakhir yang sempat diperiksa supaya penelusuran tetap maju.
		const terakhir = data.length ? data[data.length - 1].id : logs.length ? String(logs[logs.length - 1].id) : null;
		const adaLagi = tersaring.length > batas || logs.length === ambil;

		res.json({
			success: true,
			data,
			meta: { nextCursor: adaLagi ? terakhir : null, hasMore: adaLagi },
		});
	} catch (error) {
		console.error('Error fetching riwayat aparatur terbaru:', error);
		res.status(500).json({
			success: false,
			message: 'Gagal mengambil riwayat aparatur',
			error: error.message,
		});
	}
};

/**
 * Get single aparatur desa by ID (no desa_id scoping - for bidang users)
 */
const getAparaturDesaById = async (req, res) => {
	try {
		const { id } = req.params;

		const aparatur = await prisma.aparatur_desa.findUnique({
			where: { id },
			include: {
				desas: {
					select: {
						id: true,
						nama: true,
						kode: true,
						kecamatans: {
							select: {
								id: true,
								nama: true,
								kode: true,
							},
						},
					},
				},
				produk_hukums: {
					select: {
						id: true,
						uuid: true,
						judul: true,
						nomor: true,
						tahun: true,
					},
				},
			},
		});

		if (!aparatur) {
			return res.status(404).json({
				success: false,
				message: 'Data aparatur desa tidak ditemukan',
			});
		}

		// Nama pemverifikasi diambil terpisah — kolomnya sengaja tidak direlasikan
		// ke `users`, dan hanya layar detail yang membutuhkan namanya.
		let dpmd_verified_nama = null;
		if (aparatur.dpmd_verified_by) {
			const pemverifikasi = await prisma.users.findUnique({
				where: { id: aparatur.dpmd_verified_by },
				select: { name: true },
			});
			dpmd_verified_nama = pemverifikasi?.name || null;
		}

		const riwayat = await ambilLogAparatur(id);

		// Aturan verifikasi & NIPD dikirim dari sini supaya frontend tidak
		// menyalin daftar item atau tabel kode jabatan sendiri.
		const jab = kodeJabatan(aparatur.jabatan);
		const pratinjauNipd = buatNipd(aparatur, aparatur.desas?.kode);
		const item_verifikasi = itemBerlaku(aparatur).map(({ key, label, jenis, wajib, ada, keterangan }) => ({
			key, label, jenis, wajib, ada, keterangan: keterangan || null,
		}));

		res.json({
			success: true,
			data: {
				...aparatur,
				dpmd_verified_nama,
				riwayat,
				item_verifikasi,
				kode_lokasi: kodeWilayah(aparatur.desas?.kode),
				nipd_info: {
					berhak: jab.berhak,
					kode_jabatan: jab.kode,
					// Alasan NIPD belum bisa diterbitkan walau datanya valid nanti.
					kendala: jab.berhak ? pratinjauNipd.alasan || null : null,
				},
			},
		});
	} catch (error) {
		console.error('Error fetching aparatur desa detail:', error);
		res.status(500).json({
			success: false,
			message: 'Gagal mengambil data aparatur desa',
			error: error.message,
		});
	}
};

// Kolom yang boleh disunting dari sisi bidang. Berkas (file_*) sengaja TIDAK
// ikut: unggahannya tetap kewenangan desa, bidang hanya membetulkan isian.
const KOLOM_TEKS = [
	'nama_lengkap',
	'jabatan',
	'niap',
	'tempat_lahir',
	'jenis_kelamin',
	'pendidikan_terakhir',
	'agama',
	'pangkat_golongan',
	'nomor_sk_pengangkatan',
	'nomor_sk_pemberhentian',
	'keterangan',
	'status',
];
const KOLOM_TANGGAL = ['tanggal_lahir', 'tanggal_pengangkatan', 'tanggal_pemberhentian'];
// Kolom NOT NULL di tabel — boleh diubah, tidak boleh dikosongkan.
const KOLOM_WAJIB = ['nama_lengkap', 'jabatan', 'tempat_lahir', 'tanggal_lahir', 'jenis_kelamin', 'pendidikan_terakhir', 'agama', 'tanggal_pengangkatan', 'nomor_sk_pengangkatan'];

/**
 * Update satu aparatur dari sisi Bidang Pemerintahan Desa.
 * Hanya kolom yang dikirim yang disentuh, jadi form parsial tetap aman.
 */
const updateAparaturDesa = async (req, res) => {
	try {
		const { id } = req.params;
		const ada = await prisma.aparatur_desa.findUnique({ where: { id }, include: { desas: { select: { kode: true } } } });
		if (!ada) {
			return res.status(404).json({ success: false, message: 'Data aparatur desa tidak ditemukan' });
		}

		const data = {};
		// Bidang menyatakan tanggal lahir yang tersimpan memang sesuai KTP
		// (mis. orang yang betul lahir 1 Januari) — penanda taksiran padam.
		const konfirmasiTanggal = req.body?.konfirmasi_tanggal_lahir === true;
		if (konfirmasiTanggal) data.tanggal_lahir_taksiran = false;
		for (const kolom of KOLOM_TEKS) {
			if (!(kolom in req.body)) continue;
			const nilai = req.body[kolom];
			data[kolom] = nilai === '' || nilai === null ? null : String(nilai).trim();
		}
		for (const kolom of KOLOM_TANGGAL) {
			if (!(kolom in req.body)) continue;
			const nilai = req.body[kolom];
			if (!nilai) {
				data[kolom] = null;
				continue;
			}
			const tanggal = new Date(nilai);
			if (Number.isNaN(tanggal.getTime())) {
				return res.status(400).json({ success: false, message: `Tanggal tidak valid pada kolom ${kolom}` });
			}
			data[kolom] = tanggal;
		}

		const spam = periksaKolomSpam(data);
		if (spam) return res.status(400).json({ success: false, message: spam });

		const kosong = KOLOM_WAJIB.filter((kolom) => kolom in data && !data[kolom]);
		if (kosong.length) {
			return res.status(400).json({
				success: false,
				message: `Kolom wajib tidak boleh dikosongkan: ${kosong.join(', ')}`,
			});
		}

		const kendala = 'jabatan' in data ? kendalaJabatan(data.jabatan) : null;
		if (kendala) return res.status(400).json({ success: false, message: `Jabatan belum lengkap: ${kendala}.` });

		if (Object.keys(data).length === 0) {
			return res.status(400).json({ success: false, message: 'Tidak ada perubahan yang dikirim' });
		}

		// Tanggal lahir yang benar-benar berubah sudah dikoreksi, bukan taksiran.
		if ('tanggal_lahir' in data && tanggalBerubah(data.tanggal_lahir, ada.tanggal_lahir)) data.tanggal_lahir_taksiran = false;

		data.updated_at = new Date();
		let aparatur = await prisma.aparatur_desa.update({ where: { id }, data });

		// Data yang sudah valid: NIPD dihitung ulang dari isi terbaru (tanggal
		// lahir, jabatan, jenis kelamin, atau penanda taksiran bisa berubah).
		if (aparatur.status_verifikasi === 'terverifikasi') {
			const { nipd } = buatNipd(aparatur, ada.desas?.kode);
			if (nipd !== aparatur.nipd) aparatur = await prisma.aparatur_desa.update({ where: { id }, data: { nipd } });
		}

		// Perubahan status punya kalimatnya sendiri: itu kejadian yang dicari
		// orang saat membaca riwayat, bukan sekadar "kolom status ikut berubah".
		const kolomBerubah = Object.keys(data).filter((kolom) => !['updated_at', 'tanggal_lahir_taksiran'].includes(kolom));
		const keteranganLog = konfirmasiTanggal && kolomBerubah.length === 0
			? `Tanggal lahir dikonfirmasi sesuai KTP oleh Bidang Pemdes${aparatur.nipd ? ` — NIPD ${aparatur.nipd}` : ''}`
			: 'status' in data
				? `Status diubah menjadi ${data.status === 'Tidak_Aktif' ? 'Tidak Aktif' : 'Aktif'}` +
				  (data.keterangan ? ` — ${data.keterangan}` : '')
				: `Data diperbarui oleh Bidang Pemdes (${kolomBerubah.join(', ')})`;

		await catatLogAparatur({
			aparaturId: id,
			aksi: AKSI.diubah,
			keterangan: keteranganLog,
			user: req.user,
		});

		res.json({ success: true, message: 'Data aparatur desa diperbarui', data: aparatur });
	} catch (error) {
		console.error('Error updating aparatur desa (pemdes):', error);
		res.status(500).json({
			success: false,
			message: 'Gagal memperbarui data aparatur desa',
			error: error.message,
		});
	}
};

/**
 * Verifikasi per item oleh Bidang Pemerintahan Desa.
 *
 * Body:
 *   { items: { <key>: { status: 'sesuai'|'tidak_sesuai'|null, catatan } }, catatan }
 *     → keputusan per kelompok data & per berkas (ITEM_VERIFIKASI). Yang
 *       dikirim digabung dengan keputusan sebelumnya; status ringkas dihitung
 *       ulang dari seluruh item.
 *   { status: 'batal' } → hapus seluruh keputusan (dan NIPD).
 *   { status: 'terverifikasi'|'ditolak', catatan } → bentuk lama; diterjemahkan
 *       jadi "semua item berlaku" sesuai / tidak sesuai.
 *
 * Saat ringkasnya menjadi 'terverifikasi', NIPD 20 digit diterbitkan untuk
 * jabatan yang berhak (utils/aparaturNipd.js). Selain itu NIPD dikosongkan.
 */
const STATUS_ITEM = ['sesuai', 'tidak_sesuai'];

const verifikasiAparaturDesa = async (req, res) => {
	try {
		const { id } = req.params;
		const aparatur = await prisma.aparatur_desa.findUnique({
			where: { id },
			include: { desas: { select: { kode: true } } },
		});
		if (!aparatur) {
			return res.status(404).json({ success: false, message: 'Data aparatur desa tidak ditemukan' });
		}

		const statusLama = String(req.body?.status || '').trim();
		const catatanUmum = req.body?.catatan ? String(req.body.catatan).trim() : null;

		// ── Batalkan seluruh keputusan ───────────────────────────────────────
		if (statusLama === 'batal') {
			const hasil = await prisma.aparatur_desa.update({
				where: { id },
				data: {
					status_verifikasi: null,
					dpmd_verified_at: null,
					dpmd_verified_by: null,
					catatan_verifikasi: null,
					verifikasi_item: Prisma.DbNull,
					nipd: null,
					updated_at: new Date(),
				},
			});
			await catatLogAparatur({ aparaturId: id, aksi: AKSI.verifikasi_dibatalkan, keterangan: null, user: req.user });
			return res.json({ success: true, message: 'Keputusan verifikasi dibatalkan', data: hasil });
		}

		// ── Kumpulkan keputusan per item ─────────────────────────────────────
		const sebelumnya = aparatur.verifikasi_item && typeof aparatur.verifikasi_item === 'object' ? aparatur.verifikasi_item : {};
		const keputusan = { ...sebelumnya };
		const cap = { oleh: req.user?.name || null, pada: new Date().toISOString() };

		let kiriman = req.body?.items;
		if (!kiriman && ['terverifikasi', 'ditolak'].includes(statusLama)) {
			// Bentuk lama: satu keputusan untuk semua item yang berlaku.
			if (statusLama === 'ditolak' && !catatanUmum) {
				return res.status(400).json({ success: false, message: 'Keterangan wajib diisi saat menolak verifikasi' });
			}
			kiriman = Object.fromEntries(
				itemBerlaku(aparatur)
					.filter((item) => item.ada)
					.map((item) => [item.key, { status: statusLama === 'terverifikasi' ? 'sesuai' : 'tidak_sesuai', catatan: catatanUmum }])
			);
		}
		if (!kiriman || typeof kiriman !== 'object') {
			return res.status(400).json({ success: false, message: 'Kirim keputusan per item (items) atau status "batal"' });
		}

		for (const [key, nilai] of Object.entries(kiriman)) {
			if (!KUNCI_ITEM.has(key)) continue;
			const status = nilai?.status || null;
			if (status === null) {
				delete keputusan[key];
				continue;
			}
			if (!STATUS_ITEM.includes(status)) {
				return res.status(400).json({ success: false, message: `Status item "${key}" harus sesuai / tidak_sesuai` });
			}
			const catatan = nilai?.catatan ? String(nilai.catatan).trim().slice(0, 500) : null;
			if (status === 'tidak_sesuai' && !catatan) {
				const label = ITEM_VERIFIKASI.find((item) => item.key === key)?.label || key;
				return res.status(400).json({ success: false, message: `Tulis alasan untuk "${label}" yang tidak sesuai` });
			}
			keputusan[key] = { status, catatan, ...cap };
		}

		// ── Hitung status ringkas & NIPD ─────────────────────────────────────
		const ringkas = ringkasVerifikasi(aparatur, keputusan);

		// Data lama boleh ada tanpa NIK & WhatsApp, tetapi tidak bisa dinyatakan
		// valid. Menandai item lain tetap boleh, termasuk mengembalikannya ke desa.
		const kurang = identitasKurang(aparatur);
		if (kurang.length && (kiriman.biodata?.status === 'sesuai' || ringkas === 'terverifikasi')) {
			return res.status(400).json({
				success: false,
				message: `Biodata belum bisa dinyatakan sesuai: ${kurang.join(' dan ')} belum diisi. Lengkapi datanya atau kembalikan ke desa.`,
			});
		}

		// Jabatan yang kodenya belum bisa dibentuk (Kadus tanpa nomor, jabatan
		// gabungan) harus dibetulkan desa dulu; tanpa itu NIPD tidak bisa terbit.
		const kendala = kendalaJabatan(aparatur.jabatan);
		if (kendala && (kiriman.jabatan_sk?.status === 'sesuai' || ringkas === 'terverifikasi')) {
			return res.status(400).json({
				success: false,
				message: `Jabatan belum bisa dinyatakan sesuai: ${kendala}. Kembalikan ke desa untuk dibetulkan.`,
			});
		}

		let nipd = null;
		let peringatan = null;
		if (ringkas === 'terverifikasi') {
			const hasilNipd = buatNipd(aparatur, aparatur.desas?.kode);
			nipd = hasilNipd.nipd;
			peringatan = hasilNipd.alasan || null;
			if (nipd) {
				const kembar = await prisma.aparatur_desa.findFirst({
					where: { nipd, id: { not: id } },
					select: { nama_lengkap: true, status: true },
				});
				if (kembar) {
					return res.status(409).json({
						success: false,
						message: `NIPD ${nipd} sudah dipakai ${kembar.nama_lengkap} (${kembar.status === 'Aktif' ? 'aktif' : 'nonaktif'}). Periksa apakah ini orang yang sama atau jabatannya tertukar.`,
					});
				}
			}
		}

		const diputuskan = ringkas !== null;
		const hasil = await prisma.aparatur_desa.update({
			where: { id },
			data: {
				verifikasi_item: keputusan,
				status_verifikasi: ringkas,
				dpmd_verified_at: diputuskan ? new Date() : null,
				dpmd_verified_by: diputuskan ? BigInt(req.user.id) : null,
				catatan_verifikasi: ringkas === 'ditolak' ? catatanUntukDesa(aparatur, keputusan, catatanUmum) : catatanUmum,
				nipd,
				updated_at: new Date(),
			},
		});

		const PESAN = {
			terverifikasi: nipd ? `Data valid — NIPD ${nipd} diterbitkan` : 'Data valid dan terverifikasi',
			ditolak: 'Ada persyaratan yang tidak sesuai atau belum lengkap — desa diminta membetulkan',
		};
		if (diputuskan) {
			await catatLogAparatur({
				aparaturId: id,
				aksi: ringkas,
				keterangan: ringkas === 'terverifikasi' ? (nipd ? `NIPD ${nipd}` : peringatan) : hasil.catatan_verifikasi,
				user: req.user,
			});
		}

		res.json({
			success: true,
			message: diputuskan ? PESAN[ringkas] : 'Keputusan item disimpan — masih ada item yang belum diperiksa',
			peringatan,
			data: hasil,
		});
	} catch (error) {
		console.error('Error verifying aparatur desa:', error);
		res.status(500).json({
			success: false,
			message: 'Gagal memperbarui status verifikasi',
			error: error.message,
		});
	}
};

/**
 * Get statistics for aparatur desa (for dashboard)
 */
const FILTER_STATISTIK = ['jenis', 'kecamatan_id', 'desa_id', 'status', 'jenis_kelamin', 'jabatan_baku'];

/**
 * Cakupan pengisian per desa: berapa desa yang sudah/belum menginput, dan
 * siapa yang memimpin tiap desa. 416 desa harus terbagi habis menjadi
 * definitif + PJ + kosong + ganda; tanpa ini kartu "KEPALA DESA 414" dan
 * "PJ KEPALA DESA 3" tampak tidak cocok dengan jumlah desa.
 * Kelurahan tidak punya aparatur desa, jadi tidak dihitung.
 */
const hitungCakupanDesa = async (saring, where) => {
	const wilayah = daftarId(saring.desa_id).length
		? { id: { in: daftarId(saring.desa_id).map(BigInt) } }
		: daftarId(saring.kecamatan_id).length
			? { kecamatan_id: { in: daftarId(saring.kecamatan_id).map(BigInt) } }
			: {};
	const [daftarDesa, perDesa, pimpinan] = await Promise.all([
		prisma.desas.findMany({
			where: { status_pemerintahan: 'desa', ...wilayah },
			select: { id: true, nama: true, kecamatans: { select: { nama: true } } },
		}),
		// "Sudah input" mengikuti seluruh penyaring: dengan jabatan SEKRETARIS DESA
		// terpilih, yang belum input = desa yang belum punya sekdes.
		prisma.aparatur_desa.groupBy({ by: ['desa_id'], where, _count: { _all: true } }),
		prisma.aparatur_desa.findMany({
			where: { status: 'Aktif', jabatan: { contains: 'kepala desa' } },
			select: { desa_id: true, nama_lengkap: true, jabatan: true },
		}),
	]);

	const terisi = new Set(perDesa.map((g) => String(g.desa_id)));
	const pimpinanPerDesa = new Map();
	for (const p of pimpinan) {
		const label = bakuJabatan(p.jabatan);
		if (label !== 'KEPALA DESA' && label !== 'PJ KEPALA DESA') continue;
		const kunci = String(p.desa_id);
		(pimpinanPerDesa.get(kunci) || pimpinanPerDesa.set(kunci, []).get(kunci)).push({ nama: p.nama_lengkap.trim(), pj: label === 'PJ KEPALA DESA' });
	}

	const ringkas = { definitif: 0, pj: 0, kosong: 0, ganda: 0 };
	const belumInput = [];
	const perluDicek = [];
	for (const d of daftarDesa) {
		const baris = { kecamatan: d.kecamatans?.nama || '-', desa: d.nama };
		if (!terisi.has(String(d.id))) belumInput.push(baris);
		const daftar = pimpinanPerDesa.get(String(d.id)) || [];
		if (daftar.length === 0) {
			ringkas.kosong++;
			perluDicek.push({ ...baris, keadaan: 'Tanpa kepala desa / PJ aktif', nama: '-' });
		} else if (daftar.length > 1) {
			ringkas.ganda++;
			perluDicek.push({ ...baris, keadaan: `${daftar.length} pimpinan aktif`, nama: daftar.map((p) => p.nama).join('; ') });
		} else if (daftar[0].pj) {
			ringkas.pj++;
			perluDicek.push({ ...baris, keadaan: 'Dipimpin PJ', nama: daftar[0].nama });
		} else {
			ringkas.definitif++;
		}
	}
	const urut = (a, b) => a.kecamatan.localeCompare(b.kecamatan, 'id') || a.desa.localeCompare(b.desa, 'id');

	return {
		total_desa: daftarDesa.length,
		sudah_input: daftarDesa.length - belumInput.length,
		belum_input: belumInput.length,
		desa_belum_input: belumInput.sort(urut),
		pimpinan: ringkas,
		pimpinan_perlu_dicek: perluDicek.sort(urut),
	};
};

/**
 * Seluruh baris yang cocok dengan penyaring tabel, tanpa halaman — bahan
 * ekspor Excel/PDF. Penyaringnya sama persis dengan daftar (bangunWhere),
 * jadi berkasnya selalu berisi apa yang sedang dilihat di tabel.
 * GET /api/pemdes/aparatur-desa/ekspor
 */
const BATAS_EKSPOR = 20000;
const getEkspor = async (req, res) => {
	try {
		const jabatan_in = req.query.jabatan_baku ? await ejaanJabatanBaku(req.query.jabatan_baku, req.query.jenis) : undefined;
		const where = bangunWhere({ ...req.query, jabatan_in });
		const baris = await prisma.aparatur_desa.findMany({
			where,
			select: {
				nama_lengkap: true,
				jabatan: true,
				nipd: true,
				niap: true,
				jenis_kelamin: true,
				tempat_lahir: true,
				tanggal_lahir: true,
				pendidikan_terakhir: true,
				agama: true,
				pangkat_golongan: true,
				nomor_sk_pengangkatan: true,
				tanggal_pengangkatan: true,
				status: true,
				status_verifikasi: true,
				desas: { select: { nama: true, kode: true, kecamatans: { select: { nama: true } } } },
			},
			orderBy: [{ desas: { kecamatans: { nama: 'asc' } } }, { desas: { nama: 'asc' } }],
			take: BATAS_EKSPOR + 1,
		});
		if (baris.length > BATAS_EKSPOR) {
			return res.status(413).json({ success: false, message: `Hasil saringan melebihi ${BATAS_EKSPOR} baris — persempit penyaringnya.` });
		}

		// Di dalam satu desa diurut sesuai susunan jabatan, sama dengan tampilan per wilayah.
		const data = baris
			.map((r) => ({ r, ...peringkatJabatan(r.jabatan || '') }))
			.sort((a, b) => 0
				|| (a.r.desas?.kecamatans?.nama || '').localeCompare(b.r.desas?.kecamatans?.nama || '', 'id')
				|| (a.r.desas?.nama || '').localeCompare(b.r.desas?.nama || '', 'id')
				|| (a.r.status === 'Aktif' ? 0 : 1) - (b.r.status === 'Aktif' ? 0 : 1)
				|| a.urutan - b.urutan || a.nomor - b.nomor
				|| a.r.nama_lengkap.localeCompare(b.r.nama_lengkap, 'id'))
			.map(({ r }) => ({
				kecamatan: r.desas?.kecamatans?.nama || '',
				desa: r.desas?.nama || '',
				kode_desa: r.desas?.kode || '',
				nama_lengkap: r.nama_lengkap,
				jabatan: r.jabatan,
				nipd: r.nipd,
				niap: r.niap,
				jenis_kelamin: r.jenis_kelamin === 'Perempuan' ? 'Perempuan' : 'Laki-laki',
				tempat_lahir: r.tempat_lahir,
				tanggal_lahir: r.tanggal_lahir,
				pendidikan_terakhir: r.pendidikan_terakhir,
				agama: r.agama,
				pangkat_golongan: r.pangkat_golongan,
				nomor_sk_pengangkatan: r.nomor_sk_pengangkatan,
				tanggal_pengangkatan: r.tanggal_pengangkatan,
				status: r.status === 'Aktif' ? 'Aktif' : 'Tidak Aktif',
				status_verifikasi: r.status_verifikasi || 'belum',
			}));

		res.json({ success: true, data, total: data.length });
	} catch (error) {
		console.error('Error mengekspor aparatur desa:', error);
		res.status(500).json({ success: false, message: 'Gagal menyiapkan data ekspor', error: error.message });
	}
};

const getStats = async (req, res) => {
	try {
		// Kartu angka harus memakai penyaringan yang sama dengan tabelnya, kalau
		// tidak halaman BPD akan memamerkan total se-kabupaten.
		// Ringkasan bisa dipersempit ke satu kecamatan/desa, status, atau jenis
		// kelamin. Hanya penyaring ini yang diterima — sisanya milik tabel.
		const saring = Object.fromEntries(
			FILTER_STATISTIK.filter((kunci) => req.query[kunci]).map((kunci) => [kunci, req.query[kunci]])
		);
		// Jabatan baku → seluruh ejaan mentahnya, sama seperti penyaring tabel.
		const jabatan_in = saring.jabatan_baku ? await ejaanJabatanBaku(saring.jabatan_baku, saring.jenis) : undefined;
		const where = bangunWhere({ ...saring, jabatan_in });
		// AND, bukan spread: penyaring status dari pengguna tidak boleh tertimpa
		// syarat kartu "aktif" (dan sebaliknya).
		// Tidak aktif tidak masuk hitungan, kecuali memang disaring secara eksplisit.
		const whereHitung = saring.status ? where : { AND: [where, { status: 'Aktif' }] };
		const dengan = (extra) => ({ AND: [whereHitung, extra] });

		const [
			totalAparatur,
			totalAktif,
			totalTidakAktif,
			totalLakiLaki,
			totalPerempuan,
			totalDesaDenganAparatur,
			allAparatur,
			pendidikanGroups,
			jabatanGroups,
			cakupan_desa,
		] = await Promise.all([
			prisma.aparatur_desa.count({ where: whereHitung }),
			prisma.aparatur_desa.count({ where: { AND: [where, { status: 'Aktif' }] } }),
			prisma.aparatur_desa.count({ where: { AND: [where, { status: 'Tidak_Aktif' }] } }),
			prisma.aparatur_desa.count({ where: dengan({ jenis_kelamin: 'Laki_laki' }) }),
			prisma.aparatur_desa.count({ where: dengan({ jenis_kelamin: 'Perempuan' }) }),
			prisma.aparatur_desa.groupBy({
				by: ['desa_id'],
				where: whereHitung,
				_count: true,
			}).then(groups => groups.length),
			prisma.aparatur_desa.findMany({
				where: whereHitung,
				select: { tanggal_lahir: true },
			}),
			prisma.aparatur_desa.groupBy({
				by: ['pendidikan_terakhir'],
				where: whereHitung,
				_count: { _all: true },
				orderBy: { _count: { pendidikan_terakhir: 'desc' } },
			}),
			prisma.aparatur_desa.groupBy({
				by: ['jabatan', 'status'],
				where: whereHitung,
				_count: { _all: true },
			}),
			hitungCakupanDesa(saring, whereHitung),
		]);

		// Age range calculation
		const now = new Date();
		const ageRanges = { '< 25': 0, '25-34': 0, '35-44': 0, '45-54': 0, '55+': 0 };
		for (const row of allAparatur) {
			if (!row.tanggal_lahir) continue;
			const age = Math.floor((now - new Date(row.tanggal_lahir)) / (365.25 * 24 * 60 * 60 * 1000));
			if (age < 25) ageRanges['< 25']++;
			else if (age < 35) ageRanges['25-34']++;
			else if (age < 45) ageRanges['35-44']++;
			else if (age < 55) ageRanges['45-54']++;
			else ageRanges['55+']++;
		}
		const rentang_usia = Object.entries(ageRanges).map(([name, value]) => ({ name, value }));

		// Education distribution
		const pendidikan = pendidikanGroups.map(g => ({
			name: g.pendidikan_terakhir || 'Tidak Diketahui',
			value: g._count._all,
		}));

		// Jabatan per jenis: perangkat desa, staf desa, BPD (aturan jenisAparatur)
		const totalJenis = { perangkat: 0, staf: 0, bpd: 0 };
		const perJabatan = new Map();
		for (const g of jabatanGroups) {
			totalJenis[jenisAparatur(g.jabatan || '')] += g._count._all;

			// Komposisi jabatan = siapa yang menjabat sekarang. Kepala desa yang
			// sudah diberhentikan tetap tersimpan sebagai riwayat, tapi kalau ikut
			// dihitung kartu "KEPALA DESA" bisa melampaui jumlah desa.
			if (g.status !== 'Aktif') continue;
			const label = bakuJabatan(g.jabatan);
			perJabatan.set(label, (perJabatan.get(label) || 0) + g._count._all);
		}

		// Diurut sesuai susunan jabatan, bukan besar-kecil angkanya: yang dicari
		// pembaca adalah "berapa kepala desa, berapa sekdes", bukan peringkat.
		const jabatan = [...perJabatan.entries()]
			.map(([name, value]) => ({ name, value, ...peringkatJabatan(name) }))
			.sort((a, b) => a.urutan - b.urutan || a.nomor - b.nomor || a.name.localeCompare(b.name, 'id'))
			.map(({ name, value }) => ({ name, value }));

		// Capaian verifikasi — total dan per kecamatan, seperti kelembagaan.
		// Dikelompokkan per desa dulu (sekali query), lalu dipetakan ke
		// kecamatannya; jumlah desa ±400 sehingga peta kecilnya murah.
		const perDesaStatus = await prisma.aparatur_desa.groupBy({
			by: ['desa_id', 'status_verifikasi'],
			where: whereHitung,
			_count: { _all: true },
		});
		const desaIds = [...new Set(perDesaStatus.map((g) => g.desa_id))];
		const desaKec = desaIds.length
			? await prisma.desas.findMany({
					where: { id: { in: desaIds } },
					select: { id: true, kecamatans: { select: { id: true, nama: true, kode: true } } },
			  })
			: [];
		const kecDariDesa = new Map(desaKec.map((d) => [String(d.id), d.kecamatans]));
		const verifikasi = { terverifikasi: 0, ditolak: 0, belum: 0 };
		const perKec = new Map();
		for (const g of perDesaStatus) {
			const n = g._count._all;
			const kunci = g.status_verifikasi === 'terverifikasi' ? 'terverifikasi' : g.status_verifikasi === 'ditolak' ? 'ditolak' : 'belum';
			verifikasi[kunci] += n;
			const kec = kecDariDesa.get(String(g.desa_id));
			if (!kec) continue;
			const baris = perKec.get(String(kec.id)) || { id: String(kec.id), nama: kec.nama, kode: kec.kode, total: 0, terverifikasi: 0, ditolak: 0, belum: 0 };
			baris.total += n;
			baris[kunci] += n;
			perKec.set(String(kec.id), baris);
		}
		const verifikasi_per_kecamatan = [...perKec.values()].sort(
			(a, b) => b.terverifikasi / (b.total || 1) - a.terverifikasi / (a.total || 1) || a.nama.localeCompare(b.nama, 'id')
		);

		res.json({
			success: true,
			data: {
				verifikasi: {
					...verifikasi,
					total: totalAparatur,
					persen: totalAparatur ? Math.round((verifikasi.terverifikasi / totalAparatur) * 1000) / 10 : 0,
				},
				verifikasi_per_kecamatan,
				total: totalAparatur,
				aktif: totalAktif,
				tidak_aktif: totalTidakAktif,
				laki_laki: totalLakiLaki,
				perempuan: totalPerempuan,
				desa_count: totalDesaDenganAparatur,
				cakupan_desa,
				total_pemdes: totalJenis.perangkat,
				total_staf: totalJenis.staf,
				total_bpd: totalJenis.bpd,
				rentang_usia,
				pendidikan,
				jabatan,
			},
		});
	} catch (error) {
		console.error('Error fetching aparatur stats:', error);
		res.status(500).json({
			success: false,
			message: 'Gagal mengambil statistik aparatur desa',
			error: error.message,
		});
	}
};

const kosongJenis = () => ({ total: 0, terverifikasi: 0, ditolak: 0, belum: 0 });

/**
 * Capaian verifikasi per desa dan per jenis (populasi: aparatur Aktif).
 * GET /api/pemdes/aparatur-desa/capaian?jenis=
 */
const getCapaian = async (req, res) => {
	try {
		const jenis = jenisDari(req.query.jenis);
		const [baris, desas] = await Promise.all([
			prisma.$queryRawUnsafe(
				`SELECT a.desa_id, ${SQL_JENIS} AS jenis, COUNT(*) AS total,
				   SUM(CASE WHEN a.status_verifikasi = 'terverifikasi' THEN 1 ELSE 0 END) AS terverifikasi,
				   SUM(CASE WHEN a.status_verifikasi = 'ditolak' THEN 1 ELSE 0 END) AS ditolak
				 FROM aparatur_desa a WHERE a.status = 'Aktif' GROUP BY a.desa_id, 2`
			),
			prisma.desas.findMany({
				select: { id: true, nama: true, status_pemerintahan: true, kecamatan_id: true, kecamatans: { select: { id: true, nama: true } } },
				orderBy: [{ kecamatan_id: 'asc' }, { nama: 'asc' }],
			}),
		]);

		const perJenis = Object.fromEntries(JENIS_APARATUR.map((j) => [j, kosongJenis()]));
		const petaDesa = new Map();
		for (const r of baris) {
			const total = Number(r.total);
			const terverifikasi = Number(r.terverifikasi || 0);
			const ditolak = Number(r.ditolak || 0);
			const tambah = (t) => {
				t.total += total;
				t.terverifikasi += terverifikasi;
				t.ditolak += ditolak;
				t.belum += total - terverifikasi - ditolak;
			};
			tambah(perJenis[r.jenis]);
			const kunci = String(r.desa_id);
			if (!petaDesa.has(kunci)) petaDesa.set(kunci, Object.fromEntries(JENIS_APARATUR.map((j) => [j, kosongJenis()])));
			tambah(petaDesa.get(kunci)[r.jenis]);
		}

		const desa = [];
		for (const d of desas) {
			const pj = petaDesa.get(String(d.id));
			// Kelurahan tanpa aparatur aktif dibuang; desa tetap tampil walau kosong.
			if (d.status_pemerintahan !== 'desa' && !pj) continue;
			const per_jenis = pj || Object.fromEntries(JENIS_APARATUR.map((j) => [j, kosongJenis()]));
			const atas = kosongJenis();
			for (const j of jenis ? [jenis] : JENIS_APARATUR) {
				for (const k of Object.keys(atas)) atas[k] += per_jenis[j][k];
			}
			desa.push({
				id: String(d.id),
				nama: d.nama,
				kecamatan_id: d.kecamatan_id != null ? String(d.kecamatan_id) : null,
				kecamatan: d.kecamatans?.nama || null,
				status_pemerintahan: d.status_pemerintahan,
				...atas,
				per_jenis,
			});
		}

		res.json({ success: true, data: { jenis, per_jenis: perJenis, desa } });
	} catch (error) {
		console.error('Error fetching capaian aparatur:', error);
		res.status(500).json({ success: false, message: 'Gagal mengambil capaian verifikasi aparatur', error: error.message });
	}
};

/**
 * Tren keputusan verifikasi harian (tanggal WIB).
 * GET /api/pemdes/aparatur-desa/capaian/tren?jenis=&hari=30
 */
const getCapaianTren = async (req, res) => {
	try {
		const jenis = jenisDari(req.query.jenis);
		const hari = Math.min(Math.max(parseInt(req.query.hari, 10) || 30, 1), 365);

		const today = new Date(Date.now() + 7 * 3600 * 1000);
		const tanggal = [];
		for (let i = hari - 1; i >= 0; i--) {
			tanggal.push(new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10));
		}

		const tgl = tanggalWib('a.dpmd_verified_at');
		const rows = await prisma.$queryRawUnsafe(
			`SELECT ${tgl} AS tanggal, a.status_verifikasi AS status, COUNT(*) AS jumlah
			 FROM aparatur_desa a
			 WHERE a.status = 'Aktif' AND a.status_verifikasi IN ('terverifikasi', 'ditolak')
			   AND a.dpmd_verified_at IS NOT NULL AND ${tgl} >= ?${saringJenisSql(jenis)}
			 GROUP BY 1, 2`,
			tanggal[0]
		);

		const peta = { terverifikasi: new Map(), ditolak: new Map() };
		for (const r of rows) {
			const t = r.tanggal instanceof Date ? r.tanggal.toISOString().slice(0, 10) : String(r.tanggal).slice(0, 10);
			peta[r.status]?.set(t, Number(r.jumlah));
		}

		res.json({
			success: true,
			data: {
				tanggal,
				terverifikasi: tanggal.map((t) => peta.terverifikasi.get(t) || 0),
				ditolak: tanggal.map((t) => peta.ditolak.get(t) || 0),
			},
		});
	} catch (error) {
		console.error('Error fetching tren capaian aparatur:', error);
		res.status(500).json({ success: false, message: 'Gagal mengambil tren verifikasi aparatur', error: error.message });
	}
};

/**
 * Aktivitas verifikator: rekap per orang + riwayat keputusan terbaru.
 * GET /api/pemdes/aparatur-desa/capaian/aktivitas?jenis=&hari=30&oleh_id=&page=1&limit=20
 * hari=0 berarti seluruh waktu.
 */
const getCapaianAktivitas = async (req, res) => {
	try {
		const jenis = jenisDari(req.query.jenis);
		const hari = Math.min(Math.max(parseInt(req.query.hari, 10) || 0, 0), 365);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
		const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
		const olehId = req.query.oleh_id && /^\d+$/.test(req.query.oleh_id) ? req.query.oleh_id : null;

		// Awal hari WIB, (hari - 1) hari yang lalu, dalam detik epoch
		const DAY = 86400;
		const sejak = hari > 0
			? (Math.floor((Date.now() / 1000 + 7 * 3600) / DAY) - (hari - 1)) * DAY - 7 * 3600
			: 0;

		const dasar = `FROM aparatur_desa_logs l LEFT JOIN aparatur_desa a ON a.id = l.aparatur_id
			WHERE l.aksi IN ('terverifikasi', 'ditolak', 'verifikasi_dibatalkan')
			  AND ${epochDetik('l.created_at')} >= ?${saringJenisSql(jenis)}`;
		const whereRiwayat = `${dasar}${olehId ? ' AND l.oleh_id = ?' : ''}`;
		const paramRiwayat = olehId ? [sejak, BigInt(olehId)] : [sejak]; // olehId sudah dipastikan digit

		const [rekap, logs, jumlah] = await Promise.all([
			prisma.$queryRawUnsafe(
				`SELECT l.oleh_id, MAX(l.oleh_nama) AS nama, MAX(l.oleh_peran) AS peran,
				   COUNT(*) AS total,
				   SUM(CASE WHEN l.aksi = 'terverifikasi' THEN 1 ELSE 0 END) AS terverifikasi,
				   SUM(CASE WHEN l.aksi = 'ditolak' THEN 1 ELSE 0 END) AS ditolak,
				   SUM(CASE WHEN l.aksi = 'verifikasi_dibatalkan' THEN 1 ELSE 0 END) AS dibatalkan,
				   COUNT(DISTINCT ${tanggalWib('l.created_at')}) AS hari_aktif,
				   MAX(${epochDetik('l.created_at')}) AS terakhir
				 ${dasar}
				 GROUP BY l.oleh_id
				 ORDER BY total DESC`,
				sejak
			),
			prisma.$queryRawUnsafe(
				`SELECT l.id, l.oleh_id, l.oleh_nama, l.aksi, l.keterangan, ${epochDetik('l.created_at')} AS waktu,
				   l.aparatur_id, a.nama_lengkap, a.jabatan, d.id AS desa_id, d.nama AS desa, k.nama AS kecamatan
				 ${whereRiwayat.replace('WHERE', 'LEFT JOIN desas d ON d.id = a.desa_id LEFT JOIN kecamatans k ON k.id = d.kecamatan_id WHERE')}
				 ORDER BY l.created_at DESC, l.id DESC
				 LIMIT ? OFFSET ?`,
				...paramRiwayat, limit, (page - 1) * limit
			),
			prisma.$queryRawUnsafe(`SELECT COUNT(*) AS n ${whereRiwayat}`, ...paramRiwayat),
		]);

		res.json({
			success: true,
			data: {
				hari,
				verifikator: rekap.map((r) => ({
					oleh_id: r.oleh_id != null ? String(r.oleh_id) : null,
					nama: r.nama,
					peran: r.peran,
					total: Number(r.total),
					terverifikasi: Number(r.terverifikasi || 0),
					ditolak: Number(r.ditolak || 0),
					dibatalkan: Number(r.dibatalkan || 0),
					hari_aktif: Number(r.hari_aktif),
					terakhir: r.terakhir ? Number(r.terakhir) * 1000 : null,
				})),
				riwayat: logs.map((l) => ({
					id: String(l.id),
					oleh_id: l.oleh_id != null ? String(l.oleh_id) : null,
					oleh_nama: l.oleh_nama,
					aksi: l.aksi,
					keterangan: l.keterangan,
					waktu: Number(l.waktu) * 1000,
					aparatur_id: l.aparatur_id,
					nama_lengkap: l.nama_lengkap,
					jabatan: l.jabatan,
					desa_id: l.desa_id ? String(l.desa_id) : null,
					desa: l.desa,
					kecamatan: l.kecamatan,
				})),
				pagination: { page, limit, total: Number(jumlah[0]?.n || 0) },
			},
		});
	} catch (error) {
		console.error('Error fetching aktivitas capaian aparatur:', error);
		res.status(500).json({ success: false, message: 'Gagal mengambil aktivitas verifikator aparatur', error: error.message });
	}
};

module.exports = {
	getCapaian,
	getCapaianTren,
	getCapaianAktivitas,
	getAllAparaturDesa,
	getAparaturDesaById,
	getStats,
	getEkspor,
	getGrouped,
	getRiwayatTerbaru,
	getNotifikasi,
	updateAparaturDesa,
	verifikasiAparaturDesa,
	filterJenis,
	// Dipakai rute aparatur akun kecamatan supaya aturan jabatan tidak bercabang.
	jenisAparatur,
	bakuJabatan,
	peringkatJabatan,
};
