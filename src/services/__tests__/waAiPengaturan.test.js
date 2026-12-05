jest.mock('../../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../../config/prisma', () => ({ app_settings: { findUnique: jest.fn(), upsert: jest.fn() } }));

const prisma = require('../../config/prisma');
const p = require('../waAiPengaturan.service');

beforeEach(() => {
	jest.clearAllMocks();
	p._resetCache();
	delete process.env.WA_AI_MODE;
	prisma.app_settings.findUnique.mockResolvedValue(null);
	prisma.app_settings.upsert.mockResolvedValue({});
});

test('normalNomor: digit saja, awalan 0 jadi 62', () => {
	expect(p.normalNomor('0812-3456-789')).toBe('628123456789');
});

test('validasi menolak mode dan jeda yang salah (status 400)', () => {
	expect(() => p.validasi({ ...p.bawaan(), mode: 'x' })).toThrow(expect.objectContaining({ status: 400 }));
	expect(() => p.validasi({ ...p.bawaan(), jeda_menit: 999 })).toThrow(expect.objectContaining({ status: 400 }));
});

test('validasi membuang kunci asing, menormalkan dan menguniklan kecuali', () => {
	const v = p.validasi({ ...p.bawaan(), asing: 1, kecuali: ['0812345678', '62812345678', 'abc'] });
	expect(v.kecuali).toEqual(['62812345678']);
	expect(v.asing).toBeUndefined();
});

test('ambilPengaturan: DB error → mode mati', async () => {
	process.env.WA_AI_MODE = 'aktif';
	prisma.app_settings.findUnique.mockRejectedValue(new Error('db mati'));
	expect((await p.ambilPengaturan()).mode).toBe('mati');
});

test('ambilPengaturan: tersimpan digabung di atas bawaan', async () => {
	prisma.app_settings.findUnique.mockResolvedValue({ setting_value: JSON.stringify({ mode: 'aktif', sasaran: 'semua' }) });
	const c = await p.ambilPengaturan();
	expect(c.mode).toBe('aktif');
	expect(c.sasaran).toBe('semua');
	expect(c.maks_per_jam).toBe(4);
});

test('simpanPengaturan: upsert JSON dan cache dikosongkan', async () => {
	await p.ambilPengaturan();
	await p.ambilPengaturan();
	expect(prisma.app_settings.findUnique).toHaveBeenCalledTimes(1);
	const nilai = await p.simpanPengaturan({ mode: 'uji' }, 7);
	expect(nilai.mode).toBe('uji');
	const arg = prisma.app_settings.upsert.mock.calls[0][0];
	expect(JSON.parse(arg.update.setting_value).mode).toBe('uji');
	expect(arg.update.updated_by_user_id).toBe(7n);
	await p.ambilPengaturan();
	expect(prisma.app_settings.findUnique).toHaveBeenCalledTimes(2); // simpan memakai cache; baca ulang setelah cache dikosongkan
});

test('validasi pengalihan: normalisasi nomor & aturan, tolak tanpa nomor baru atau tanpa {nomor}', () => {
	const v = p.validasi({ ...p.bawaan(), sasaran: 'alihkan', alih_nomor: '+62 895-3645-47298', aturan: { '0812345678': 'ai' } });
	expect(v.alih_nomor).toBe('62895364547298');
	expect(v.aturan).toEqual({ 62812345678: 'ai' });
	expect(() => p.validasi({ ...p.bawaan(), sasaran: 'alihkan' })).toThrow(expect.objectContaining({ status: 400 }));
	expect(() => p.validasi({ ...p.bawaan(), aturan: { '0812345678': 'alihkan' } })).toThrow(/nomor baru/);
	expect(() => p.validasi({ ...p.bawaan(), aturan: { '0812345678': 'x' } })).toThrow(/ai, alihkan, keduanya, atau diam/);
	expect(() => p.validasi({ ...p.bawaan(), alih_nomor: '62895364547298', alih_pesan: 'tanpa placeholder' })).toThrow(/\{nomor\}/);
});

test('validasi jam_nonaktif dan maks_per_hari', () => {
	const ok = p.validasi({ ...p.bawaan(), jam_nonaktif: { hari: [5, 1, 1], mulai: '07:30', selesai: '16:00' } });
	expect(ok.jam_nonaktif).toEqual({ hari: [1, 5], mulai: '07:30', selesai: '16:00' });
	expect(p.validasi(p.bawaan()).jam_nonaktif).toBeNull();
	for (const salah of [{ hari: [], mulai: '07:30', selesai: '16:00' }, { hari: [8], mulai: '07:30', selesai: '16:00' }, { hari: [1], mulai: '7:30', selesai: '16:00' }, { hari: [1], mulai: '10:00', selesai: '10:00' }, 'pagi']) {
		expect(() => p.validasi({ ...p.bawaan(), jam_nonaktif: salah })).toThrow(expect.objectContaining({ status: 400 }));
	}
	expect(() => p.validasi({ ...p.bawaan(), maks_per_hari: 0 })).toThrow(expect.objectContaining({ status: 400 }));
});

test('validasi gaya & belajar: bawaan semua aktif, tipe salah ditolak, gaya dirapikan', () => {
	expect(p.bawaan().belajar).toEqual({ gaya: true, ingatan: true, contoh: true });
	const v = p.validasi({ ...p.bawaan(), gaya: '  - singkat  ', belajar: { contoh: false } });
	expect(v.gaya).toBe('- singkat');
	expect(v.belajar).toEqual({ gaya: true, ingatan: true, contoh: false });
	expect(() => p.validasi({ ...p.bawaan(), gaya: 'x'.repeat(2001) })).toThrow(expect.objectContaining({ status: 400 }));
	expect(() => p.validasi({ ...p.bawaan(), belajar: { ingatan: 'ya' } })).toThrow(expect.objectContaining({ status: 400 }));
});
