jest.mock('../../config/prisma', () => ({}));

const { jawabLpj, statusLpj } = require('../gemaLpj.service');

describe('statusLpj', () => {
	test('kosong -> belum diunggah', () => {
		expect(statusLpj([])).toBe('belum diunggah');
	});
	test('revisi dengan catatan', () => {
		const r = [{ status: 'revision', dpmd_catatan: 'Lampiran kurang' }, { status: 'approved' }];
		expect(statusLpj(r)).toBe('perlu diperbaiki: Lampiran kurang');
	});
	test('semua approved', () => {
		expect(statusLpj([{ status: 'approved' }])).toBe('sudah diverifikasi DPMD (disetujui)');
	});
	test('pending saja', () => {
		expect(statusLpj([{ status: 'pending' }, { status: 'pending' }]))
			.toBe('sudah diunggah (2 berkas), menunggu verifikasi DPMD');
	});
	test('campuran approved dan pending', () => {
		expect(statusLpj([{ status: 'approved' }, { status: 'pending' }]))
			.toBe('sudah diunggah (2 berkas: 1 disetujui, 1 menunggu verifikasi DPMD)');
	});
});

test('LPJ ADD tidak tersedia', async () => {
	const h = await jawabLpj({ teks: 'status lpj add', sumberDana: { id: 'ADD', label: 'ADD' } });
	expect(h.maksud).toBe('lpj-tidak-tersedia');
});
