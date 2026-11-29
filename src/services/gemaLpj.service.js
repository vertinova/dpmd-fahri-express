/**
 * Status LPJ desa untuk Gema: LPJ Bantuan Keuangan, Bankeu Perubahan, dan
 * Bantuan Provinsi. LPJ ADD/DD/BHPRD tidak ada di database DPMD, jadi Gema
 * mengatakannya apa adanya dan tidak mengarang.
 */

const prisma = require('../config/prisma');
const { videoLengkap } = require('../utils/lpjVideo');

const nf = new Intl.NumberFormat('id-ID');
const BATAS = 300;

const SUMBER = [
	{ id: 'bankeu', label: 'LPJ Bantuan Keuangan', model: 'bankeu_lpj', video: true },
	{ id: 'perubahan', label: 'LPJ Bankeu Perubahan', model: 'bankeu_perubahan_lpj' },
	{ id: 'provinsi', label: 'LPJ Bantuan Provinsi', model: 'bantuan_provinsi_lpj' },
];

const LABEL_STATUS = { approved: 'disetujui', pending: 'menunggu verifikasi', revision: 'perlu revisi', rejected: 'ditolak' };

/** Ringkas status LPJ satu desa satu tahun dari berkas-berkasnya. */
const statusLpj = (baris) => {
	if (!baris || !baris.length) return 'belum diunggah';
	const balik = baris.filter((r) => r.status === 'revision' || r.status === 'rejected');
	if (balik.length) {
		const catatan = [...new Set(balik.map((r) => (r.dpmd_catatan || '').trim()).filter(Boolean))].join('; ');
		return `perlu diperbaiki${catatan ? ': ' + catatan : ''}`;
	}
	const setuju = baris.filter((r) => r.status === 'approved').length;
	if (setuju === baris.length) return 'sudah diverifikasi DPMD (disetujui)';
	const n = baris.length;
	return setuju
		? `sudah diunggah (${n} berkas: ${setuju} disetujui, ${n - setuju} menunggu verifikasi DPMD)`
		: `sudah diunggah (${n} berkas), menunggu verifikasi DPMD`;
};

const pilihSumber = (a) => {
	const teks = String(a.teks || '').toLowerCase();
	const id = a.sumberDana?.id;
	let pilih;
	if (teks.includes('perubahan')) pilih = 'perubahan';
	else if (id === 'BP' || teks.includes('provinsi')) pilih = 'provinsi';
	else if (id === 'BANKEU' || teks.includes('bankeu') || teks.includes('bantuan keuangan')) pilih = 'bankeu';
	return pilih ? SUMBER.filter((s) => s.id === pilih) : SUMBER;
};

const kelompokkan = (rows) => {
	const peta = new Map();
	for (const r of rows) {
		const k = String(r.desa_id);
		if (!peta.has(k)) peta.set(k, []);
		peta.get(k).push(r);
	}
	return peta;
};

const lpjDesa = async (a, sumber) => {
	const baris = [];
	const rincian = [];
	const ringkas = [];
	for (const s of sumber) {
		const rows = await prisma[s.model].findMany({
			where: { desa_id: a.desa.id, tahun_anggaran: s.tahun },
			select: { nama_file: true, status: true, dpmd_catatan: true, created_at: true },
		});
		const status = statusLpj(rows);
		rincian.push({ label: `${s.label} ${s.tahun}`, nilai: status });
		ringkas.push(`${s.label} ${s.tahun} ${status}`);
		for (const r of rows) {
			baris.push({
				laporan: s.label, berkas: r.nama_file,
				status: LABEL_STATUS[r.status] || r.status, catatan: r.dpmd_catatan || '—',
			});
		}
		if (s.video && s.tahun >= 2026) {
			const v = await prisma.bankeu_lpj_video.findUnique({
				where: { desa_id_tahun_anggaran: { desa_id: a.desa.id, tahun_anggaran: s.tahun } },
			});
			rincian.push({
				label: `Video wajib LPJ Bantuan Keuangan ${s.tahun}`,
				nilai: videoLengkap(v)
					? 'lengkap'
					: 'belum lengkap: minimal 3 link video Dayeuh Pajajaran dan 3 link video Infrastruktur (syarat sebelum LPJ bisa diunggah)',
			});
		}
	}
	return {
		maksud: 'lpj-desa',
		kalimat: `Status LPJ Desa ${a.desa.nama}: ${ringkas.join('; ')}. (LPJ hanya wajib untuk dana yang diterima desa.)`,
		kolom: [
			{ kunci: 'laporan', label: 'Laporan' },
			{ kunci: 'berkas', label: 'Berkas' },
			{ kunci: 'status', label: 'Status' },
			{ kunci: 'catatan', label: 'Catatan' },
		],
		baris, total: baris.length, rincian,
	};
};

const lpjWilayah = async (a, sumber) => {
	const rincian = [];
	const perbaiki = [];
	const menunggu = [];
	for (const s of sumber) {
		const rows = await prisma[s.model].findMany({
			where: { tahun_anggaran: s.tahun, ...(a.kecamatan ? { desas: { kecamatan_id: a.kecamatan.id } } : {}) },
			select: {
				desa_id: true, status: true, dpmd_catatan: true,
				desas: { select: { nama: true, kecamatans: { select: { nama: true } } } },
			},
		});
		let setuju = 0;
		let tunggu = 0;
		let balik = 0;
		for (const grup of kelompokkan(rows).values()) {
			const status = statusLpj(grup);
			const item = {
				desa: grup[0].desas?.nama || '—', kecamatan: grup[0].desas?.kecamatans?.nama || '—',
				laporan: s.label, status,
			};
			if (status.startsWith('perlu diperbaiki')) { balik++; perbaiki.push(item); }
			else if (status.startsWith('sudah diverifikasi')) setuju++;
			else { tunggu++; menunggu.push(item); }
		}
		rincian.push({
			label: `${s.label} ${s.tahun}`,
			nilai: `${nf.format(setuju + tunggu + balik)} desa sudah unggah: ${nf.format(setuju)} disetujui, ${nf.format(tunggu)} menunggu verifikasi, ${nf.format(balik)} perlu diperbaiki`,
		});
	}
	const baris = [...perbaiki, ...menunggu].slice(0, BATAS);
	const dimana = a.kecamatan ? `Kecamatan ${a.kecamatan.nama}` : 'se-Kabupaten Bogor';
	return {
		maksud: 'lpj-wilayah',
		kalimat: `Status LPJ ${dimana}: ${nf.format(perbaiki.length)} laporan perlu diperbaiki dan ${nf.format(menunggu.length)} menunggu verifikasi DPMD. (LPJ hanya wajib untuk dana yang diterima desa.)`,
		kolom: [
			{ kunci: 'desa', label: 'Desa' },
			{ kunci: 'kecamatan', label: 'Kecamatan' },
			{ kunci: 'laporan', label: 'Laporan' },
			{ kunci: 'status', label: 'Status' },
		],
		baris, total: baris.length, rincian,
	};
};

const jawabLpj = async (a) => {
	const id = a.sumberDana?.id;
	if (id === 'ADD' || id === 'DD' || id === 'BHPRD') {
		return {
			maksud: 'lpj-tidak-tersedia',
			kalimat: `LPJ ${a.sumberDana.label} belum dikelola di aplikasi DPMD, jadi statusnya tidak bisa dicek lewat sini. Yang tercatat di aplikasi: LPJ Bantuan Keuangan, LPJ Bankeu Perubahan, dan LPJ Bantuan Provinsi.`,
			kolom: [], baris: [], total: 0, rincian: [],
		};
	}

	const tahunDisebut = String(a.teks || '').match(/\b(20\d{2})\b/);
	const sumber = [];
	for (const s of pilihSumber(a)) {
		let tahun = tahunDisebut ? parseInt(tahunDisebut[1], 10) : null;
		if (!tahun) {
			const maks = await prisma[s.model].aggregate({ _max: { tahun_anggaran: true } });
			tahun = maks._max.tahun_anggaran;
			if (!tahun) continue; // tabel kosong
		}
		sumber.push({ ...s, tahun });
	}
	if (!sumber.length) {
		return { maksud: 'lpj-kosong', kalimat: 'Belum ada data LPJ yang tercatat di aplikasi.', kolom: [], baris: [], total: 0, rincian: [] };
	}

	return a.desa ? lpjDesa(a, sumber) : lpjWilayah(a, sumber);
};

module.exports = { jawabLpj, statusLpj };
