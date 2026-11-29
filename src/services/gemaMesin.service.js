/**
 * Mesin pencari Gema.
 *
 * Menggantikan daftar maksud tetap yang sebelumnya cuma bisa menjawab tujuh
 * pertanyaan yang ditulis di kode. Sekarang jalannya terbalik: kalimatnya
 * dibedah dulu — entitas apa yang disebut, topik apa yang dimaksud, dan apakah
 * yang diminta angka atau daftar — baru datanya diambil.
 *
 * TIGA LAPIS, dari yang paling pasti ke yang paling longgar:
 *
 *   1. ENTITAS TUNGGAL. Menyebut satu nama desa, kecamatan, atau BUM Desa
 *      mengembalikan rapor lengkap tentangnya. Ini yang membuat "Cijayanti"
 *      saja sudah cukup jadi pertanyaan.
 *   2. DAFTAR TERSARING. Topik + penyaring: "bumdes aktif di Jonggol",
 *      "kepala desa di Cibungbulang", "desa berstatus mandiri".
 *   3. PENCARIAN MENYELURUH. Kalau dua lapis di atas tidak mengena, katanya
 *      dicari ke seluruh nama yang ada — desa, BUM Desa, aparatur, produk
 *      hukum — lalu hasilnya dikelompokkan. Inilah yang membuat "apa saja"
 *      benar-benar berarti apa saja.
 *
 * YANG SENGAJA TIDAK DIPAKAI: model bahasa. Jawaban Gema harus bisa
 * dipertanggungjawabkan baris per baris ke basis data, dan data desa di sini
 * bukan milik kami untuk dikirim ke layanan luar. Kalau nanti diputuskan
 * memakai model, seluruh penangan di bawah ini tetap terpakai sebagai alat yang
 * boleh dipanggilnya — yang berubah cuma cara memilih alatnya.
 */

const prisma = require('../config/prisma');
const { muatKamus } = require('./gemaKamus.service');
const { jawabKeuangan, sumberDanaDisebut } = require('./gemaKeuangan.service');
const { jawabLpj } = require('./gemaLpj.service');
const { tahapBankeu, posisiBankeu } = require('../utils/bankeuTahap');
const { bicarakan, belumBisa } = require('./gemaGaya.service');
const {
	detailAparatur, detailBumdes, detailProdukHukum,
} = require('./gemaDetail.service');
const {
	cariAkun, siapkanSetelUlangSandi, ambilKataCari,
} = require('./gemaAkunPegawai.service');

const nf = new Intl.NumberFormat('id-ID');

const BATAS_BARIS = 300;

/* ------------------------------------------------------------------ bantu -- */

const bersihkan = (teks) =>
	String(teks || '')
		.toLowerCase()
		.replace(/[^\w\s]/g, ' ')
		.replace(/\b(halo|hai|hei|hallo|hey|oke|ok)\s+(gema|gemma|gima|jema)\b/g, ' ')
		.replace(/\b(gema|gemma)\b/g, ' ')
		.replace(/\b(tolong|coba|saya|aku|ingin|mau|minta|carikan|cari|tampilkan|lihat|data|datanya|dong|ya)\b/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const siapkan = (teks) => betulkanEjaan(bersihkan(teks));

/**
 * Betulkan salah dengar yang paling sering terjadi.
 *
 * Pengenalan suara jarang tepat pada istilah lokal: "bumdes" terdengar
 * "bum des" atau "bumdesa", "posyandu" jadi "pos yandu", "BHPRD" hampir
 * selalu berantakan. Menuntut ucapan yang tepat berarti alat ini hanya
 * berguna bagi orang yang sudah tahu kata kuncinya — padahal yang penting
 * maksudnya tertangkap.
 */
const EJAAN = [
	[/\bbum\s+des(a|sa)?\b/g, 'bumdes'],
	[/\bbumdesa\b/g, 'bumdes'],
	[/\bbun\s?des\w*\b/g, 'bumdes'],
	[/\bpos\s+yandu\b/g, 'posyandu'],
	[/\bposyandhu\b/g, 'posyandu'],
	[/\bbe\s?ha\s?pe\s?er\s?de\b/g, 'bhprd'],
	[/\bbh\s?prd\b/g, 'bhprd'],
	[/\ba\s?de\s?de\b/g, 'add'],
	[/\bde\s?de\b/g, 'dd'],
	[/\bban\s?keu\b/g, 'bankeu'],
	[/\bbang\s?ke\s?u\b/g, 'bankeu'],
	[/\bkarangtaruna\b/g, 'karang taruna'],
	[/\bel\s?pe\s?em\b/g, 'lpm'],
	[/\bpe\s?ka\s?ka\b/g, 'pkk'],
	[/\bes\s?ka\b/g, 'sk'],
	[/\bpas\s?word\b/g, 'password'],
	[/\bre\s?set\b/g, 'reset'],
	[/\bakun\s+pegawe\w*\b/g, 'akun pegawai'],
	[/\bperdes\w*\b/g, 'perdes'],
	[/\bmandiri\w+\b/g, 'mandiri'],
];

const betulkanEjaan = (t) => EJAAN.reduce((teks, [pola, ganti]) => teks.replace(pola, ganti), t);

/**
 * Cocokkan sebagai KATA UTUH, tanpa regex.
 *
 * "rt" harus cocok di "rt di desa Cijayanti" tapi TIDAK di "karang taruna"
 * atau "berturut". Versi pertama memakai new RegExp dengan batas kata yang
 * ditulis di dalam template literal — dan di sana urutan itu berarti
 * karakter backspace, bukan batas kata. Polanya tidak pernah cocok, sehingga
 * setiap pertanyaan kelembagaan jatuh ke nilai bawaan dan semuanya dijawab
 * "Posyandu". Memecah teks jadi potongan kata menghindari jebakan pelolosan
 * itu sama sekali.
 */
// Teks dipecah jadi token lalu dibungkus spasi, sehingga kata dan frasa sama-sama
// dicocokkan di batas kata: "rt" tidak cocok di "persawahan", "kasi" tidak di "berklasifikasi".
const bungkus = (teks) => ` ${String(teks).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ')} `;
const kataUtuh = (teks, kata) => bungkus(teks).includes(bungkus(kata));
const punya = (t, kata) => {
	const b = bungkus(t);
	return kata.some((k) => b.includes(bungkus(k)));
};

const rupiah = (n) => (n === null || n === undefined ? '—' : `Rp ${nf.format(Math.round(Number(n)))}`);

/** Semua entri kamus yang cocok pada kunci terpanjang (nama kembar ikut semua). */
const cocokkanSemua = (teks, daftar) => {
	const b = bungkus(teks);
	let panjang = 0;
	let hasil = [];
	for (const item of daftar) {
		if (!b.includes(bungkus(item.kunci))) continue;
		if (item.kunci.length > panjang) { panjang = item.kunci.length; hasil = [item]; }
		else if (item.kunci.length === panjang) hasil.push(item);
	}
	return hasil;
};

/** Cocokkan kamus ke dalam kalimat; yang namanya paling panjang menang. */
const cocokkan = (teks, daftar) => cocokkanSemua(teks, daftar)[0] || null;

/* --------------------------------------------------------------- analisis -- */

const TOPIK = [
	// Didahulukan dari semuanya: "akun pegawai di bidang SPKED" berbicara soal
	// akun, bukan soal desa, dan kata 'reset password' tidak boleh tertelan
	// topik lain.
	{
		id: 'akun-pegawai',
		kata: [
			'akun pegawai', 'akun staf', 'akun dpmd', 'profil akun',
			'reset password', 'reset sandi', 'setel ulang sandi', 'setel ulang password',
			'password default', 'sandi default', 'ganti password', 'ubah password',
		],
	},
	{ id: 'bumdes', kata: ['bumdes', 'bum desa', 'badan usaha'] },
	{ id: 'aparatur', kata: ['aparatur', 'perangkat desa', 'kepala desa', 'sekretaris desa', 'bpd', 'kaur', 'kasi', 'kadus'] },
	{ id: 'produk-hukum', kata: ['produk hukum', 'perdes', 'peraturan desa', 'perkades', 'sk kades'] },
	// LPJ didahulukan dari keuangan supaya "lpj add" tidak jatuh ke penyaluran.
	{ id: 'lpj', kata: ['lpj', 'laporan pertanggungjawaban', 'pertanggungjawaban', 'pertanggung jawaban'] },
	// Keuangan didahulukan dari bankeu: "bankeu" juga nama sumber dana di
	// SIPANDA, dan pertanyaan penyaluran lebih sering ditanyakan daripada usulan.
	{ id: 'keuangan', kata: ['add', 'dana desa', 'bhprd', 'penyaluran', 'pencairan', 'sudah cair', 'alokasi dana'] },
	{ id: 'bankeu', kata: ['bankeu', 'bantuan keuangan', 'proposal', 'usulan'] },
	{ id: 'kelembagaan', kata: ['kelembagaan', 'posyandu', 'rt', 'rw', 'lpm', 'pkk', 'karang taruna', 'satlinmas', 'lembaga'] },
	{ id: 'desa', kata: ['desa', 'kelurahan', 'kecamatan'] },
];

/**
 * Lembaga desa yang bisa ditanyakan, beserta tabel dan sebutannya.
 * Ditulis sebagai data, bukan cabang if, supaya menambah lembaga baru cukup
 * menambah satu baris di sini.
 */
const LEMBAGA = [
	{ kata: ['posyandu'], tabel: 'posyandus', label: 'Posyandu', punyaNama: true },
	{ kata: ['karang taruna'], tabel: 'karang_tarunas', label: 'Karang Taruna', punyaNama: true },
	{ kata: ['lpm'], tabel: 'lpms', label: 'LPM', punyaNama: true },
	{ kata: ['pkk'], tabel: 'pkks', label: 'PKK', punyaNama: true },
	{ kata: ['satlinmas'], tabel: 'satlinmas', label: 'Satlinmas', punyaNama: true },
	// RT dan RW dinomori, bukan dinamai.
	{ kata: ['rw'], tabel: 'rws', label: 'RW', punyaNama: false },
	{ kata: ['rt'], tabel: 'rts', label: 'RT', punyaNama: false },
];

const analisis = async (teksAsli) => {
	const teks = siapkan(teksAsli);
	const kamus = await muatKamus();

	const kecamatan = cocokkan(teks, kamus.kecamatan);
	// Nama desa sering sama dengan nama kecamatannya (Cibinong, Jonggol).
	// Kalau keduanya cocok pada kata yang sama, yang dipakai kecamatannya —
	// pertanyaan "di Jonggol" hampir selalu berarti wilayahnya, bukan satu desa.
	let desaCocok = cocokkanSemua(teks, kamus.desa);
	if (desaCocok.length && kecamatan && desaCocok[0].kunci === kecamatan.kunci) desaCocok = [];
	// Nama desa kembar (416 desa, 369 nama unik): kecamatan yang disebut jadi penentu.
	// Kalau tak tertentukan, jangan menebak — cariJawaban meminta penanya memilih.
	let desa = desaCocok[0] || null;
	let desaKembar = null;
	if (desaCocok.length > 1) {
		const sekecamatan = kecamatan ? desaCocok.filter((d) => String(d.kecamatan_id) === String(kecamatan.id)) : [];
		if (sekecamatan.length === 1) desa = sekecamatan[0];
		else { desa = null; desaKembar = desaCocok; }
	}

	const nilai = cocokkan(teks, kamus.nilai);
	const jabatan = cocokkan(teks, kamus.jabatan);

	const lembaga = LEMBAGA.find((l) => l.kata.some((k) => kataUtuh(teks, k)));
	const sumberDana = sumberDanaDisebut(kataUtuh, teks);

	let topik = null;
	for (const t of TOPIK) {
		if (punya(teks, t.kata)) { topik = t.id; break; }
	}
	if (!topik && sumberDana) topik = 'keuangan';
	if (!topik && lembaga) topik = 'kelembagaan';
	if (!topik && jabatan) topik = 'aparatur';
	if (!topik && nilai) topik = 'desa';

	return {
		teks,
		kecamatan,
		desa,
		desaKembar,
		nilai,
		jabatan,
		lembaga,
		sumberDana,
		topik,
		agregasi: punya(teks, ['berapa', 'jumlah', 'jumlahnya', 'total', 'totalnya', 'hitung', 'banyaknya']),
		mintaSetelUlang: punya(teks, [
			'reset password', 'reset sandi', 'setel ulang sandi', 'setel ulang password',
			'password default', 'sandi default', 'ganti password', 'ubah password',
		]),
		mintaAktif: punya(teks, ['aktif']) && !punya(teks, ['tidak aktif', 'non aktif', 'nonaktif']),
		mintaBadanHukum: punya(teks, ['badan hukum', 'berbadan hukum', 'sertifikat']),
	};
};

/* -------------------------------------------------- lapis 1: entitas tunggal -- */

/** Rapor satu desa: profil, aparatur, BUM Desa, produk hukum. */
const raporDesa = async (desa) => {
	const [profil, jumlahAparatur, kades, bumdes, jumlahPh] = await Promise.all([
		prisma.profil_desas.findFirst({ where: { desa_id: desa.id } }),
		prisma.aparatur_desa.count({ where: { desa_id: desa.id, status: 'Aktif' } }),
		prisma.aparatur_desa.findFirst({
			where: { desa_id: desa.id, status: 'Aktif', jabatan: { contains: 'KEPALA DESA' } },
			select: { nama_lengkap: true },
		}),
		prisma.bumdes.findFirst({
			where: { desa_id: Number(desa.id) },
			select: { namabumdesa: true, status: true, badanhukum: true, NilaiAset: true, Omset2025: true },
		}),
		prisma.produk_hukums.count({ where: { desa_id: desa.id } }),
	]);

	const rincian = [
		{ label: 'Kecamatan', nilai: desa.kecamatan || '—' },
		{ label: 'Kode desa', nilai: desa.kode || '—' },
		{ label: 'Status desa', nilai: profil?.status_desa || 'Belum terdata' },
		{ label: 'Klasifikasi', nilai: profil?.klasifikasi_desa || 'Belum terdata' },
		{ label: 'Tipologi', nilai: profil?.tipologi_desa || 'Belum terdata' },
		{ label: 'Jumlah penduduk', nilai: profil?.jumlah_penduduk ? nf.format(profil.jumlah_penduduk) : 'Belum terdata' },
		{ label: 'Kepala desa', nilai: kades?.nama_lengkap || 'Belum terdata' },
		{ label: 'Aparatur terdaftar', nilai: nf.format(jumlahAparatur) },
		{ label: 'BUM Desa', nilai: bumdes?.namabumdesa || 'Belum ada' },
		{ label: 'Status BUM Desa', nilai: bumdes?.status || '—' },
		{ label: 'Badan hukum BUM Desa', nilai: bumdes?.badanhukum || '—' },
		{ label: 'Produk hukum', nilai: `${nf.format(jumlahPh)} dokumen` },
	];

	return {
		maksud: 'rapor-desa',
		kalimat: `Desa ${desa.nama}, Kecamatan ${desa.kecamatan || '—'}.`
			+ (profil?.status_desa ? ` Berstatus ${profil.status_desa}.` : ' Status desanya belum terdata.')
			+ ` Ada ${nf.format(jumlahAparatur)} aparatur terdaftar`
			+ (bumdes?.namabumdesa ? ` dan BUM Desa bernama ${bumdes.namabumdesa}.` : ' dan belum punya BUM Desa.'),
		judul: `Desa ${desa.nama}`,
		rincian,
		kolom: [], baris: [], total: 0,
	};
};

/** Rapor satu kecamatan: jumlah desa, aparatur, BUM Desa, sebaran status. */
const raporKecamatan = async (kec) => {
	const [jumlahDesa, jumlahAparatur, jumlahBumdes, bumdesAktif, statusDesa] = await Promise.all([
		prisma.desas.count({ where: { kecamatan_id: kec.id } }),
		prisma.aparatur_desa.count({ where: { desas: { kecamatan_id: kec.id }, status: 'Aktif' } }),
		prisma.bumdes.count({ where: { kecamatan: { contains: kec.nama } } }),
		prisma.bumdes.count({ where: { kecamatan: { contains: kec.nama }, status: 'aktif' } }),
		prisma.profil_desas.groupBy({
			by: ['status_desa'],
			where: { desas: { kecamatan_id: kec.id } },
			_count: { id: true },
		}),
	]);

	return {
		maksud: 'rapor-kecamatan',
		kalimat: `Kecamatan ${kec.nama} punya ${nf.format(jumlahDesa)} desa, `
			+ `${nf.format(jumlahAparatur)} aparatur terdaftar, dan ${nf.format(jumlahBumdes)} BUM Desa `
			+ `(${nf.format(bumdesAktif)} aktif).`,
		judul: `Kecamatan ${kec.nama}`,
		rincian: [
			{ label: 'Jumlah desa', nilai: nf.format(jumlahDesa) },
			{ label: 'Aparatur terdaftar', nilai: nf.format(jumlahAparatur) },
			{ label: 'BUM Desa', nilai: nf.format(jumlahBumdes) },
			{ label: 'BUM Desa aktif', nilai: nf.format(bumdesAktif) },
			...statusDesa
				.filter((s) => s.status_desa)
				.map((s) => ({ label: s.status_desa, nilai: `${nf.format(s._count.id)} desa` })),
		],
		kolom: [], baris: [], total: 0,
	};
};

/** Daftar semua desa dalam satu kecamatan, lengkap dengan status pemerintahannya. */
const daftarDesaKecamatan = async (kec) => {
	const [desas, profil] = await Promise.all([
		prisma.desas.findMany({
			where: { kecamatan_id: kec.id },
			select: { id: true, nama: true, status_pemerintahan: true },
			orderBy: { nama: 'asc' },
		}),
		prisma.profil_desas.findMany({
			where: { desas: { kecamatan_id: kec.id } },
			select: { desa_id: true, status_desa: true },
		}),
	]);
	const statusDesa = new Map(profil.map((p) => [String(p.desa_id), p.status_desa]));

	return {
		maksud: 'daftar-desa',
		kalimat: `Kecamatan ${kec.nama} punya ${nf.format(desas.length)} desa.`,
		kolom: [
			{ kunci: 'desa', label: 'Desa' },
			{ kunci: 'pemerintahan', label: 'Pemerintahan' },
			{ kunci: 'status', label: 'Status' },
		],
		baris: desas.map((d) => ({
			desa: d.nama,
			pemerintahan: d.status_pemerintahan || '—',
			status: statusDesa.get(String(d.id)) || '—',
		})),
		total: desas.length,
	};
};

/* ------------------------------------------------ lapis 2: daftar tersaring -- */

const daftarDesa = async (a) => {
	const where = {};
	if (a.nilai) where[a.nilai.kolom] = { contains: a.nilai.nilai };
	if (a.kecamatan) where.desas = { kecamatan_id: a.kecamatan.id };

	// Jumlah dihitung terpisah dari baris yang ditampilkan. Memakai panjang
	// array sebagai total membuat batas tampilan menyamar jadi fakta: "300 desa"
	// padahal itu cuma BATAS_BARIS.
	const [jumlah, baris] = await Promise.all([
		prisma.profil_desas.count({ where }),
		prisma.profil_desas.findMany({
			where,
			select: {
				status_desa: true, klasifikasi_desa: true, tipologi_desa: true,
				desas: { select: { nama: true, kecamatans: { select: { nama: true } } } },
			},
			take: BATAS_BARIS,
		}),
	]);

	const isi = baris
		.filter((b) => b.desas)
		.map((b) => ({
			desa: b.desas.nama,
			kecamatan: b.desas.kecamatans?.nama || '—',
			status: b.status_desa || '—',
			klasifikasi: b.klasifikasi_desa || '—',
			tipologi: b.tipologi_desa || '—',
		}))
		.sort((x, y) => x.kecamatan.localeCompare(y.kecamatan, 'id') || x.desa.localeCompare(y.desa, 'id'));

	// "status desa Desa Mandiri" terbaca janggal saat diucapkan. Awalan "Desa "
	// pada nilainya dibuang dan labelnya diubah jadi bentuk berimbuhan.
	const KATA_SIFAT = {
		status_desa: 'berstatus',
		klasifikasi_desa: 'berklasifikasi',
		tipologi_desa: 'bertipologi',
	};
	const sifat = [
		a.nilai
			? `${KATA_SIFAT[a.nilai.kolom] || 'dengan'} ${a.nilai.nilai.replace(/^Desa\s+/i, '')}`
			: null,
		a.kecamatan ? `di Kecamatan ${a.kecamatan.nama}` : null,
	].filter(Boolean).join(' ');

	return {
		maksud: 'daftar-desa',
		kalimat: jumlah
			? `Ada ${nf.format(jumlah)} desa ${sifat || 'yang terdata'}.`
				+ (jumlah > isi.length ? ` Ditampilkan ${nf.format(isi.length)} teratas.` : '')
			: `Tidak ada desa ${sifat || ''} di data yang tercatat.`,
		kolom: [
			{ kunci: 'desa', label: 'Desa' },
			{ kunci: 'kecamatan', label: 'Kecamatan' },
			{ kunci: 'status', label: 'Status' },
			{ kunci: 'klasifikasi', label: 'Klasifikasi' },
			{ kunci: 'tipologi', label: 'Tipologi' },
		],
		baris: isi,
		total: jumlah,
	};
};

const daftarBumdes = async (a) => {
	const where = {};
	if (a.kecamatan) where.kecamatan = { contains: a.kecamatan.nama };
	if (a.desa) where.desa = { contains: a.desa.nama };
	if (a.mintaAktif) where.status = 'aktif';
	if (a.mintaBadanHukum) where.badanhukum = { contains: 'Terbit' };

	const [jumlah, baris] = await Promise.all([
		prisma.bumdes.count({ where }),
		prisma.bumdes.findMany({
			where,
			select: {
				id: true, namabumdesa: true, desa: true, kecamatan: true, status: true,
				badanhukum: true, NilaiAset: true, Omset2025: true,
			},
			orderBy: [{ kecamatan: 'asc' }, { desa: 'asc' }],
			take: BATAS_BARIS,
		}),
	]);

	if (jumlah === 1 && baris[0]) {
		const detail = await detailBumdes(baris[0].id);
		if (detail) return detail;
	}

	const sifat = [
		a.mintaAktif ? 'berstatus aktif' : null,
		a.mintaBadanHukum ? 'sudah terbit badan hukum' : null,
		a.kecamatan ? `di Kecamatan ${a.kecamatan.nama}` : null,
		a.desa ? `di Desa ${a.desa.nama}` : null,
	].filter(Boolean).join(' dan ');

	return {
		maksud: 'daftar-bumdes',
		kalimat: jumlah
			? `Ditemukan ${nf.format(jumlah)} BUM Desa${sifat ? ' ' + sifat : ''}.`
				+ (jumlah > baris.length ? ` Ditampilkan ${nf.format(baris.length)} teratas.` : '')
			: `Tidak ada BUM Desa${sifat ? ' ' + sifat : ''} di data yang tercatat.`,
		kolom: [
			{ kunci: 'nama', label: 'BUM Desa' },
			{ kunci: 'desa', label: 'Desa' },
			{ kunci: 'kecamatan', label: 'Kecamatan' },
			{ kunci: 'status', label: 'Status' },
			{ kunci: 'badan_hukum', label: 'Badan Hukum' },
			{ kunci: 'aset', label: 'Aset' },
		],
		baris: baris.map((b) => ({
			nama: b.namabumdesa, desa: b.desa, kecamatan: b.kecamatan,
			status: b.status, badan_hukum: b.badanhukum || '—',
			aset: b.NilaiAset ? rupiah(b.NilaiAset) : '—',
		})),
		total: jumlah,
	};
};

const daftarAparatur = async (a) => {
	const where = { status: 'Aktif' };
	if (a.kecamatan) where.desas = { kecamatan_id: a.kecamatan.id };
	if (a.desa) where.desa_id = a.desa.id;
	if (a.jabatan) where.jabatan = { contains: a.jabatan.nama };

	const [jumlah, baris] = await Promise.all([
		prisma.aparatur_desa.count({ where }),
		prisma.aparatur_desa.findMany({
			where,
			select: {
				id: true, nama_lengkap: true, jabatan: true, status: true,
				desas: { select: { nama: true, kecamatans: { select: { nama: true } } } },
			},
			orderBy: { nama_lengkap: 'asc' },
			take: BATAS_BARIS,
		}),
	]);

	// Pertanyaan yang mengerucut ke SATU orang tidak sedang meminta daftar
	// berisi satu baris — ia meminta orangnya. "Kepala desa Cibeuteung Muara"
	// harus menjawab dengan profil, bukan tabel.
	if (jumlah === 1 && baris[0]) {
		const detail = await detailAparatur(baris[0].id);
		if (detail) return detail;
	}

	const sifat = [
		a.jabatan ? `berjabatan ${a.jabatan.nama}` : null,
		a.kecamatan ? `di Kecamatan ${a.kecamatan.nama}` : null,
		a.desa ? `di Desa ${a.desa.nama}` : null,
	].filter(Boolean).join(' ');

	return {
		maksud: 'daftar-aparatur',
		kalimat: `Ada ${nf.format(jumlah)} aparatur ${sifat || 'se-Kabupaten Bogor'}.`
			+ (jumlah > baris.length ? ` Ditampilkan ${nf.format(baris.length)} teratas.` : ''),
		kolom: [
			{ kunci: 'nama', label: 'Nama' },
			{ kunci: 'jabatan', label: 'Jabatan' },
			{ kunci: 'desa', label: 'Desa' },
			{ kunci: 'kecamatan', label: 'Kecamatan' },
		],
		baris: baris.map((r) => ({
			nama: r.nama_lengkap,
			jabatan: r.jabatan,
			desa: r.desas?.nama || '—',
			kecamatan: r.desas?.kecamatans?.nama || '—',
		})),
		total: jumlah,
	};
};

const daftarProdukHukum = async (a) => {
	const where = {};
	if (a.desa) where.desa_id = a.desa.id;
	else if (a.kecamatan) where.desas = { kecamatan_id: a.kecamatan.id };

	if (a.agregasi && !a.desa && !a.kecamatan) {
		const perJenis = await prisma.produk_hukums.groupBy({
			by: ['singkatan_jenis'], _count: { id: true },
		});
		const total = perJenis.reduce((t, r) => t + r._count.id, 0);
		return {
			maksud: 'produk-hukum-ringkas',
			kalimat: `Tercatat ${nf.format(total)} produk hukum desa dalam ${perJenis.length} jenis.`,
			kolom: [{ kunci: 'jenis', label: 'Jenis' }, { kunci: 'jumlah', label: 'Jumlah' }],
			baris: perJenis.map((r) => ({ jenis: r.singkatan_jenis, jumlah: nf.format(r._count.id) })),
			total,
		};
	}

	const [jumlah, baris] = await Promise.all([
		prisma.produk_hukums.count({ where }),
		prisma.produk_hukums.findMany({
			where,
			select: {
				id: true, judul: true, nomor: true, tahun: true,
				singkatan_jenis: true, status_peraturan: true,
				desas: { select: { nama: true, kecamatans: { select: { nama: true } } } },
			},
			orderBy: [{ tahun: 'desc' }],
			take: BATAS_BARIS,
		}),
	]);

	if (jumlah === 1 && baris[0]) {
		const detail = await detailProdukHukum(baris[0].id);
		if (detail) return detail;
	}

	const sifat = [
		a.desa ? `Desa ${a.desa.nama}` : null,
		!a.desa && a.kecamatan ? `Kecamatan ${a.kecamatan.nama}` : null,
	].filter(Boolean).join(' ');

	return {
		maksud: 'daftar-produk-hukum',
		kalimat: `Ada ${nf.format(jumlah)} produk hukum${sifat ? ' di ' + sifat : ''}.`
			+ (jumlah > baris.length ? ` Ditampilkan ${nf.format(baris.length)} terbaru.` : ''),
		kolom: [
			{ kunci: 'jenis', label: 'Jenis' },
			{ kunci: 'nomor', label: 'Nomor' },
			{ kunci: 'tahun', label: 'Tahun' },
			{ kunci: 'judul', label: 'Judul' },
			{ kunci: 'desa', label: 'Desa' },
		],
		baris: baris.map((r) => ({
			jenis: r.singkatan_jenis, nomor: r.nomor, tahun: r.tahun,
			judul: r.judul, desa: r.desas?.nama || '—',
		})),
		total: jumlah,
	};
};

/** Bantuan Keuangan: usulan desa beserta posisi berkas dan catatan revisinya. */
const TAHAP_URUT = [
	['di_desa', 'Masih di desa'], ['di_dinas', 'Di dinas terkait'],
	['di_kecamatan', 'Di kecamatan'], ['selesai', 'Sudah sampai DPMD'],
];
const BUTIR = Array.from({ length: 13 }, (_, i) => i + 1);

const daftarBankeu = async (a) => {
	const where = {};
	if (a.desa) where.desa_id = a.desa.id;
	else if (a.kecamatan) where.desas = { kecamatan_id: a.kecamatan.id };

	// Tahun anggaran ditangkap dari kalimatnya; bila tidak disebut, pakai yang terbaru.
	const disebut = a.teks.match(/\b(20\d{2})\b/);
	if (disebut) where.tahun_anggaran = parseInt(disebut[1], 10);
	else {
		const maks = await prisma.bankeu_proposals.aggregate({ where, _max: { tahun_anggaran: true } });
		if (maks._max.tahun_anggaran) where.tahun_anggaran = maks._max.tahun_anggaran;
	}
	const tahun = where.tahun_anggaran;

	const [jumlah, baris, semua, jumlahAnggaran] = await Promise.all([
		prisma.bankeu_proposals.count({ where }),
		prisma.bankeu_proposals.findMany({
			where,
			select: {
				id: true, judul_proposal: true, nama_kegiatan_spesifik: true, anggaran_usulan: true,
				status: true, dinas_status: true, kecamatan_status: true, dpmd_status: true,
				submitted_to_dinas_at: true, submitted_to_kecamatan: true, submitted_to_dpmd: true,
				troubleshoot_catatan: true, dinas_catatan: true, kecamatan_catatan: true, dpmd_catatan: true,
				tahun_anggaran: true,
				desas: { select: { nama: true, kecamatans: { select: { nama: true } } } },
			},
			orderBy: [{ created_at: 'desc' }],
			take: BATAS_BARIS,
		}),
		prisma.bankeu_proposals.findMany({
			where,
			select: {
				status: true, dinas_status: true, kecamatan_status: true, dpmd_status: true,
				submitted_to_dinas_at: true, submitted_to_kecamatan: true, submitted_to_dpmd: true,
				troubleshoot_catatan: true,
			},
		}),
		prisma.bankeu_proposals.aggregate({ where, _sum: { anggaran_usulan: true } }),
	]);

	const perTahap = {};
	for (const p of semua) { const t = tahapBankeu(p); perTahap[t] = (perTahap[t] || 0) + 1; }

	const posisi = baris.map((b) => posisiBankeu(b));

	// Butir kuesioner yang tidak lolos, hanya untuk satu desa dan usulan yang dikembalikan.
	const butirPer = {};
	if (a.desa) {
		const ids = baris.filter((b, i) => posisi[i].oleh && posisi[i].jenisVerifikasi.length).map((b) => b.id);
		const kuesioner = ids.length ? await prisma.bankeu_verification_questionnaires.findMany({
			where: { proposal_id: { in: ids }, status: 'submitted' },
			select: Object.fromEntries(['proposal_id', 'verifikasi_type', 'overall_notes',
				...BUTIR.flatMap((n) => [`q${n}`, `q${n}_keterangan`])].map((k) => [k, true])),
		}) : [];
		baris.forEach((b, i) => {
			const jenis = posisi[i].jenisVerifikasi;
			const teks = [];
			for (const k of kuesioner) {
				if (String(k.proposal_id) !== String(b.id) || !jenis.includes(k.verifikasi_type)) continue;
				for (const n of BUTIR) {
					const ket = (k[`q${n}_keterangan`] || '').trim();
					if (k[`q${n}`] === false && ket) teks.push(ket);
				}
			}
			butirPer[String(b.id)] = teks.slice(0, 5);
		});
	}

	const dimana = [
		a.desa ? `Desa ${a.desa.nama}` : null,
		!a.desa && a.kecamatan ? `Kecamatan ${a.kecamatan.nama}` : null,
		tahun ? `tahun anggaran ${tahun}` : null,
	].filter(Boolean).join(' ');

	const total = jumlahAnggaran._sum.anggaran_usulan;

	// Rincian "perlu diperbaiki" didahulukan: WA hanya memuat 12 rincian pertama.
	const perbaiki = a.desa ? baris.map((b, i) => {
		const p = posisi[i];
		if (!p.oleh) return null;
		const butir = butirPer[String(b.id)] || [];
		return {
			label: `Perlu diperbaiki: ${b.judul_proposal || b.nama_kegiatan_spesifik || '—'}`,
			nilai: [p.label, p.catatan ? `catatan: ${p.catatan}` : 'tanpa catatan tertulis',
				butir.length ? `butir tidak lolos: ${butir.join('; ')}` : null].filter(Boolean).join(' — '),
		};
	}).filter(Boolean) : [];

	return {
		maksud: 'daftar-bankeu',
		kalimat: jumlah
			? `Ada ${nf.format(jumlah)} usulan Bantuan Keuangan${dimana ? ' di ' + dimana : ''}`
				+ (total ? `, total ${rupiah(total)}.` : '.')
				+ (jumlah > baris.length ? ` Ditampilkan ${nf.format(baris.length)} terbaru.` : '')
				+ (perbaiki.length ? ` ${nf.format(perbaiki.length)} di antaranya dikembalikan untuk diperbaiki.` : '')
			: `Tidak ada usulan Bantuan Keuangan${dimana ? ' di ' + dimana : ''}.`,
		kolom: [
			{ kunci: 'judul', label: 'Usulan' },
			{ kunci: 'desa', label: 'Desa' },
			{ kunci: 'kecamatan', label: 'Kecamatan' },
			{ kunci: 'tahun', label: 'Tahun' },
			{ kunci: 'anggaran', label: 'Anggaran' },
			{ kunci: 'status', label: 'Posisi' },
		],
		baris: baris.map((b, i) => ({
			judul: b.judul_proposal || b.nama_kegiatan_spesifik || '—',
			desa: b.desas?.nama || '—',
			kecamatan: b.desas?.kecamatans?.nama || '—',
			tahun: b.tahun_anggaran || '—',
			anggaran: b.anggaran_usulan ? rupiah(b.anggaran_usulan) : '—',
			status: posisi[i].label,
		})),
		total: jumlah,
		// Sebaran posisi ikut dikirim: pertanyaan tentang usulan hampir selalu
		// berlanjut ke "sudah sampai mana".
		rincian: [
			...perbaiki,
			...TAHAP_URUT.filter(([t]) => perTahap[t] > 0)
				.map(([t, label]) => ({ label, nilai: `${nf.format(perTahap[t])} usulan` })),
		],
	};
};

/** Kelembagaan desa: posyandu, RT, RW, LPM, PKK, karang taruna, satlinmas. */
const daftarKelembagaan = async (a) => {
	// Tanpa lembaga yang jelas, JANGAN menebak. Menjawab "Posyandu" untuk
	// pertanyaan "kelembagaan apa saja" adalah jawaban yang salah, bukan
	// jawaban yang kurang lengkap.
	if (!a.lembaga) {
		return {
			maksud: 'kelembagaan-pilih',
			kalimat: 'Lembaga desa yang bisa saya carikan: Posyandu, RT, RW, LPM, PKK, Karang Taruna, dan Satlinmas. Sebutkan salah satu.',
			kolom: [], baris: [], total: 0,
		};
	}

	const l = a.lembaga;
	const model = prisma[l.tabel];

	const where = { status_kelembagaan: 'aktif' };
	if (a.desa) where.desa_id = a.desa.id;
	else if (a.kecamatan) where.desas = { kecamatan_id: a.kecamatan.id };

	const pilih = {
		desas: { select: { nama: true, kecamatans: { select: { nama: true } } } },
		status_kelembagaan: true,
		status_verifikasi: true,
		...(l.punyaNama ? { nama: true } : { nomor: true }),
	};

	const [jumlah, baris, perVerifikasi] = await Promise.all([
		model.count({ where }),
		model.findMany({ where, select: pilih, take: BATAS_BARIS }),
		model.groupBy({ by: ['status_verifikasi'], where, _count: { id: true } }),
	]);

	const dimana = [
		a.desa ? `Desa ${a.desa.nama}` : null,
		!a.desa && a.kecamatan ? `Kecamatan ${a.kecamatan.nama}` : null,
	].filter(Boolean).join(' ');

	return {
		maksud: 'daftar-kelembagaan',
		kalimat: jumlah
			? `Ada ${nf.format(jumlah)} ${l.label}${dimana ? ' di ' + dimana : ' se-Kabupaten Bogor'}.`
				+ (jumlah > baris.length ? ` Ditampilkan ${nf.format(baris.length)} teratas.` : '')
			: `Tidak ada ${l.label}${dimana ? ' di ' + dimana : ''} di data yang tercatat.`,
		kolom: [
			{ kunci: 'nama', label: l.punyaNama ? 'Nama' : 'Nomor' },
			{ kunci: 'desa', label: 'Desa' },
			{ kunci: 'kecamatan', label: 'Kecamatan' },
			{ kunci: 'verifikasi', label: 'Verifikasi' },
		],
		baris: baris.map((b) => ({
			nama: l.punyaNama ? (b.nama || '—') : `${l.label} ${b.nomor ?? '—'}`,
			desa: b.desas?.nama || '—',
			kecamatan: b.desas?.kecamatans?.nama || '—',
			verifikasi: b.status_verifikasi || '—',
		})),
		total: jumlah,
		rincian: perVerifikasi.map((r) => ({
			label: `Status ${r.status_verifikasi || 'belum diisi'}`,
			nilai: `${nf.format(r._count.id)} ${l.label}`,
		})),
	};
};

/* ------------------------------------------ lapis 3: pencarian menyeluruh -- */

/**
 * Cari kata apa pun ke seluruh nama yang ada di sistem, lalu kelompokkan.
 * Inilah yang membuat "cari apa saja" benar-benar berarti apa saja: nama orang,
 * nama BUM Desa, judul peraturan, nama desa — semuanya satu jalur.
 */
const pencarianMenyeluruh = async (kataAsli) => {
	const kata = kataAsli.trim();
	if (kata.length < 3) {
		return {
			maksud: 'terlalu-pendek',
			kalimat: 'Kata pencariannya terlalu pendek. Sebutkan setidaknya tiga huruf.',
			kolom: [], baris: [], total: 0,
		};
	}

	const [desa, bumdes, aparatur, produkHukum] = await Promise.all([
		prisma.desas.findMany({
			where: { nama: { contains: kata } },
			select: { id: true, nama: true, kecamatans: { select: { nama: true } } },
			take: 25,
		}),
		prisma.bumdes.findMany({
			where: { namabumdesa: { contains: kata } },
			select: { id: true, namabumdesa: true, desa: true, kecamatan: true },
			take: 25,
		}),
		prisma.aparatur_desa.findMany({
			where: { nama_lengkap: { contains: kata } },
			select: {
				id: true, nama_lengkap: true, jabatan: true,
				desas: { select: { nama: true, kecamatans: { select: { nama: true } } } },
			},
			take: 25,
		}),
		prisma.produk_hukums.findMany({
			where: { OR: [{ judul: { contains: kata } }, { nomor: { contains: kata } }] },
			select: { id: true, judul: true, nomor: true, tahun: true, desas: { select: { nama: true } } },
			take: 25,
		}),
	]);

	const baris = [
		...desa.map((d) => ({
			jenis: 'Desa', nama: d.nama,
			keterangan: `Kecamatan ${d.kecamatans?.nama || '—'}`,
		})),
		...bumdes.map((b) => ({
			jenis: 'BUM Desa', nama: b.namabumdesa,
			keterangan: `${b.desa || '—'}, Kec. ${b.kecamatan || '—'}`,
		})),
		...aparatur.map((a) => ({
			jenis: 'Aparatur', nama: a.nama_lengkap,
			keterangan: `${a.jabatan} · ${a.desas?.nama || '—'}`,
		})),
		...produkHukum.map((p) => ({
			jenis: 'Produk Hukum', nama: p.judul,
			keterangan: `Nomor ${p.nomor} tahun ${p.tahun} · ${p.desas?.nama || '—'}`,
		})),
	];

	// Satu hasil tunggal di seluruh sistem = pertanyaannya memang tentang benda
	// itu. Menampilkan tabel satu baris untuk pencarian nama orang terasa seperti
	// alat yang tidak mau menjawab.
	if (baris.length === 1) {
		if (aparatur.length === 1) {
			const d = await detailAparatur(aparatur[0].id);
			if (d) return d;
		}
		if (bumdes.length === 1) {
			const d = await detailBumdes(bumdes[0].id);
			if (d) return d;
		}
		if (produkHukum.length === 1) {
			const d = await detailProdukHukum(produkHukum[0].id);
			if (d) return d;
		}
		if (desa.length === 1) {
			const kamus = await muatKamus();
			const cocok = kamus.desa.find((x) => x.id === desa[0].id);
			if (cocok) return raporDesa(cocok);
		}
	}

	const ringkas = [
		desa.length ? `${desa.length} desa` : null,
		bumdes.length ? `${bumdes.length} BUM Desa` : null,
		aparatur.length ? `${aparatur.length} aparatur` : null,
		produkHukum.length ? `${produkHukum.length} produk hukum` : null,
	].filter(Boolean).join(', ');

	return {
		maksud: 'pencarian-menyeluruh',
		kalimat: baris.length
			? `Ditemukan ${ringkas} yang cocok dengan "${kata}".`
			: `Tidak ada data yang cocok dengan "${kata}".`,
		kolom: [
			{ kunci: 'jenis', label: 'Jenis' },
			{ kunci: 'nama', label: 'Nama' },
			{ kunci: 'keterangan', label: 'Keterangan' },
		],
		baris,
		total: baris.length,
	};
};

/* ------------------------------------------------------------------ utama -- */

/**
 * Kolom mana yang paling pantas disebut sebagai "contoh isi" di ucapan.
 * Untuk daftar desa yang menarik namanya desa; untuk aparatur namanya orang.
 */
const KUNCI_CONTOH = {
	'daftar-desa': 'desa',
	'daftar-bumdes': 'nama',
	'daftar-aparatur': 'nama',
	'daftar-produk-hukum': 'judul',
	'daftar-bankeu': 'judul',
	'daftar-kelembagaan': 'nama',
	'pencarian-menyeluruh': 'nama',
	'keuangan-desa': 'nama',
};

/**
 * Ubah jawaban faktual jadi ucapan yang terdengar manusiawi.
 *
 * Yang diubah HANYA kalimatnya. Angka, kolom, dan baris tidak disentuh sama
 * sekali — gaya bicara tidak boleh sampai mengubah fakta.
 */
const manusiakan = (hasil) => {
	if (!hasil) return hasil;

	// Jawaban "belum bisa" punya kalimatnya sendiri yang sudah ramah.
	if (hasil.maksud === 'belum-bisa') return hasil;

	// Kalimat konfirmasi dan penolakan akun tidak boleh dipoles: isinya
	// menjelaskan tindakan yang akan mengubah data, jadi harus apa adanya.
	if (hasil.konfirmasi || String(hasil.maksud || '').startsWith('akun-pegawai')) return hasil;

	const kosong = !hasil.total && !(hasil.rincian && hasil.rincian.length);
	return {
		...hasil,
		kalimat: bicarakan(hasil.kalimat, {
			baris: hasil.baris,
			kunciNama: KUNCI_CONTOH[hasil.maksud] || 'nama',
			kosong,
		}),
	};
};
/** Pilih penangan yang tepat. Mengembalikan jawaban MENTAH, belum digayakan. */
const cariJawaban = async (a, pelaku = null) => {
	// Nama desa kembar tanpa kecamatan yang menentukan: tanya balik, jangan menebak.
	if (a.desaKembar) {
		const kec = [...new Set(a.desaKembar.map((d) => d.kecamatan).filter(Boolean))];
		const nama = a.desaKembar[0].nama;
		const daftarKec = kec.length > 1 ? `${kec.slice(0, -1).join(', ')}, dan ${kec[kec.length - 1]}` : kec.join('');
		return {
			maksud: 'desa-kembar',
			kalimat: `Desa ${nama} ada di Kecamatan ${daftarKec}. Yang mana?`,
			kolom: [], baris: [], total: 0,
		};
	}

	// LAPIS 1 — satu entitas disebut, tanpa topik lain dan tanpa penyaring.
	// "Cijayanti" atau "profil desa Cijayanti" cukup jadi pertanyaan utuh.
	const tanpaPenyaring = !a.nilai && !a.jabatan && !a.mintaAktif && !a.mintaBadanHukum;
	if (a.desa && tanpaPenyaring && (!a.topik || a.topik === 'desa')) return raporDesa(a.desa);
	if (a.kecamatan && !a.desa && tanpaPenyaring && (!a.topik || a.topik === 'desa')) {
		// "desa di kecamatan X" meminta daftar desanya, bukan rapor kecamatan.
		if (kataUtuh(a.teks, 'desa')) return daftarDesaKecamatan(a.kecamatan);
		if (!a.agregasi) return raporKecamatan(a.kecamatan);
	}

	// LAPIS 2 — topik yang dikenali, disaring entitas dan nilai yang disebut.
	// Akun pegawai didahulukan karena satu-satunya cabang yang boleh MENULIS
	// ada di sini, dan izinnya diperiksa layanannya sendiri.
	if (a.topik === 'akun-pegawai') {
		const kata = ambilKataCari(a.teks);
		return a.mintaSetelUlang
			? siapkanSetelUlangSandi({ kata, pelaku })
			: cariAkun(kata, pelaku);
	}
	if (a.topik === 'lpj') return jawabLpj(a);
	if (a.topik === 'keuangan') return jawabKeuangan(a);
	if (a.topik === 'bumdes') return daftarBumdes(a);
	if (a.topik === 'aparatur') return daftarAparatur(a);
	if (a.topik === 'produk-hukum') return daftarProdukHukum(a);
	if (a.topik === 'bankeu') return daftarBankeu(a);
	if (a.topik === 'kelembagaan') return daftarKelembagaan(a);
	if (a.topik === 'desa' || a.nilai) return daftarDesa(a);

	// LAPIS 3 — tidak ada yang dikenali; cari katanya ke mana-mana.
	return pencarianMenyeluruh(a.teks);
};

const jawab = async (teksAsli, pelaku = null) => {
	const a = await analisis(teksAsli);
	const hasil = await cariJawaban(a, pelaku);

	// Jalan buntu: bukan sekadar "tidak ada data", tapi Gema memang belum
	// mampu. Mengaku begitu jauh lebih berguna daripada melempar kalimat
	// kosong, dan menyebut siapa yang sedang mengerjakannya memberi harapan
	// yang jujur — fiturnya memang sedang dibangun.
	if (hasil.maksud === 'pencarian-menyeluruh' && !hasil.total) {
		return {
			maksud: 'belum-bisa',
			kalimat: belumBisa(),
			kolom: [], baris: [], total: 0,
		};
	}

	return manusiakan(hasil);
};
module.exports = { jawab, cariJawaban, analisis, bersihkan, siapkan, pencarianMenyeluruh };
