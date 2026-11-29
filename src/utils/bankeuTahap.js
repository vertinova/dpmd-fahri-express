// Posisi berkas usulan Bantuan Keuangan: desa → dinas terkait → kecamatan → DPMD.
// tahapBankeu HARUS sama persis dengan getProposalStage() di frontend SPKED
// (dipakai halaman publik dan Gema). Cek dari tahap akhir ke awal.

const dikembalikan = (s) => s === 'rejected' || s === 'revision';

const tahapBankeu = (p) => {
	// Sudah dikirim ke DPMD, atau pernah sampai DPMD (dpmd_status terisi)
	if (p.submitted_to_dpmd === true || p.dpmd_status) return 'selesai';
	// Dikembalikan ke desa: troubleshoot DPMD, revisi/tolak kecamatan atau dinas
	if (p.troubleshoot_catatan && !p.submitted_to_dinas_at) return 'di_desa';
	if (dikembalikan(p.kecamatan_status) && !p.submitted_to_kecamatan) return 'di_desa';
	if (dikembalikan(p.dinas_status) && !p.submitted_to_dinas_at) return 'di_desa';
	// Sudah diunggah ulang tapi belum dikirim ulang
	if (p.status === 'pending' && !p.submitted_to_dinas_at
		&& (p.dinas_status || p.kecamatan_status || p.troubleshoot_catatan)) return 'di_desa';
	if (p.kecamatan_status === 'approved' || p.dinas_status === 'approved') return 'di_kecamatan';
	if (p.submitted_to_dinas_at || p.dinas_status) return 'di_dinas';
	return 'di_desa';
};

const LABEL_STATUS = { pending: 'menunggu diperiksa', in_review: 'sedang diperiksa', approved: 'disetujui' };
// Status revisi/tolak pada tahap yang sedang berjalan berarti berkas sudah dikirim ulang.
const keadaan = (s) => (dikembalikan(s) ? 'menunggu diperiksa ulang' : LABEL_STATUS[s] || 'menunggu diperiksa');

/**
 * Posisi yang bisa dibaca orang desa.
 * @returns {{ tahap, label, oleh: string|null, catatan: string|null, jenisVerifikasi: string[] }}
 *   jenisVerifikasi = verifikasi_type kuesioner pihak yang mengembalikan (untuk butir yang tidak lolos).
 */
const posisiBankeu = (p) => {
	const tahap = tahapBankeu(p);
	const hasil = (label, extra = {}) => ({ tahap, label, oleh: null, catatan: null, jenisVerifikasi: [], ...extra });

	if (tahap === 'selesai') {
		const label = p.dpmd_status === 'approved' ? 'Di DPMD, disetujui' : `Di DPMD, ${keadaan(p.dpmd_status)}`;
		return hasil(label, dikembalikan(p.dpmd_status) ? { oleh: 'DPMD', catatan: p.dpmd_catatan || null } : {});
	}
	if (tahap === 'di_kecamatan') {
		return hasil(p.kecamatan_status === 'approved'
			? 'Di kecamatan, disetujui, menunggu dikirim ke DPMD'
			: `Di kecamatan, ${keadaan(p.kecamatan_status)}`);
	}
	if (tahap === 'di_dinas') return hasil(`Di dinas terkait, ${keadaan(p.dinas_status)}`);

	// Di desa: siapa yang mengembalikan, urutannya sama dengan tahapBankeu.
	let balik = null;
	if (p.troubleshoot_catatan && !p.submitted_to_dinas_at) {
		balik = { oleh: 'DPMD', status: 'revision', catatan: p.troubleshoot_catatan, jenisVerifikasi: [] };
	} else if (dikembalikan(p.kecamatan_status) && !p.submitted_to_kecamatan) {
		balik = { oleh: 'kecamatan', status: p.kecamatan_status, catatan: p.kecamatan_catatan, jenisVerifikasi: ['kecamatan', 'kecamatan_tim'] };
	} else if (dikembalikan(p.dinas_status) && !p.submitted_to_dinas_at) {
		balik = { oleh: 'dinas terkait', status: p.dinas_status, catatan: p.dinas_catatan, jenisVerifikasi: ['dinas'] };
	}
	if (balik) {
		const akhir = balik.status === 'rejected' ? ' (ditolak)' : ' untuk diperbaiki';
		return hasil(`Dikembalikan ke desa oleh ${balik.oleh}${akhir}`, {
			oleh: balik.oleh, catatan: balik.catatan || null, jenisVerifikasi: balik.jenisVerifikasi,
		});
	}
	if (p.dinas_status || p.kecamatan_status) return hasil('Di desa, sudah diperbaiki tetapi belum dikirim ulang');
	return hasil('Di desa, belum dikirim ke dinas terkait');
};

module.exports = { tahapBankeu, posisiBankeu };
