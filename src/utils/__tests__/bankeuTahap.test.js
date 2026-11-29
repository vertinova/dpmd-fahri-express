const { tahapBankeu, posisiBankeu } = require('../bankeuTahap');

describe('posisi berkas Bantuan Keuangan', () => {
	test('belum pernah dikirim: di desa', () => {
		expect(posisiBankeu({ status: 'pending' })).toMatchObject({ tahap: 'di_desa', label: 'Di desa, belum dikirim ke dinas terkait', oleh: null });
	});

	test('di dinas dan di kecamatan', () => {
		expect(posisiBankeu({ submitted_to_dinas_at: new Date(), dinas_status: 'in_review' }).label).toBe('Di dinas terkait, sedang diperiksa');
		expect(posisiBankeu({ submitted_to_dinas_at: new Date(), dinas_status: 'approved' }).label).toBe('Di kecamatan, menunggu diperiksa');
		expect(posisiBankeu({ dinas_status: 'approved', kecamatan_status: 'approved' }).label).toBe('Di kecamatan, disetujui, menunggu dikirim ke DPMD');
	});

	test('dikembalikan kecamatan membawa catatan dan jenis kuesionernya', () => {
		const p = posisiBankeu({ dinas_status: 'approved', submitted_to_dinas_at: new Date(), kecamatan_status: 'revision', submitted_to_kecamatan: false, kecamatan_catatan: 'RAB belum ditandatangani' });
		expect(p).toMatchObject({ tahap: 'di_desa', oleh: 'kecamatan', catatan: 'RAB belum ditandatangani', jenisVerifikasi: ['kecamatan', 'kecamatan_tim'] });
		expect(p.label).toBe('Dikembalikan ke desa oleh kecamatan untuk diperbaiki');
	});

	test('ditolak dinas dan troubleshoot DPMD', () => {
		expect(posisiBankeu({ dinas_status: 'rejected', dinas_catatan: 'Bukan kewenangan' })).toMatchObject({ label: 'Dikembalikan ke desa oleh dinas terkait (ditolak)', catatan: 'Bukan kewenangan' });
		expect(posisiBankeu({ troubleshoot_catatan: 'Lokasi ganda' })).toMatchObject({ oleh: 'DPMD', catatan: 'Lokasi ganda' });
	});

	test('revisi yang sudah dikirim ulang tidak lagi "diminta revisi"', () => {
		expect(posisiBankeu({ submitted_to_dinas_at: new Date(), dinas_status: 'revision' }).label).toBe('Di dinas terkait, menunggu diperiksa ulang');
	});

	test('sampai DPMD = selesai', () => {
		expect(tahapBankeu({ submitted_to_dpmd: true })).toBe('selesai');
		expect(posisiBankeu({ dpmd_status: 'approved' }).label).toBe('Di DPMD, disetujui');
		expect(posisiBankeu({ dpmd_status: 'revision', dpmd_catatan: 'x' })).toMatchObject({ oleh: 'DPMD', catatan: 'x' });
	});
});
