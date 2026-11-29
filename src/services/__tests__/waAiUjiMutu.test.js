jest.mock('../../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
const mockSetelan = {};
jest.mock('../../config/prisma', () => ({
	app_settings: {
		upsert: jest.fn(async ({ where, create }) => { mockSetelan[where.setting_key] = create.setting_value; }),
		findUnique: jest.fn(async ({ where }) => (mockSetelan[where.setting_key] ? { setting_value: mockSetelan[where.setting_key] } : null)),
	},
}));
jest.mock('../waAi.service', () => ({ ujiJawaban: jest.fn() }));

const uji = require('../waAiUjiMutu.service');
const waAi = require('../waAi.service');

test('nilai: diam, balas, memuat, tidak_memuat, alat', () => {
	const harap = ['balas', { memuat: 'mangga' }, { tidak_memuat: 'Rp\\s?\\d' }, { alat: 'panduan_aplikasi' }];
	expect(uji.nilai(harap, { jawaban: 'Mangga, ada yang bisa dibantu?', diam: false, alat: ['panduan_aplikasi'] }).every((c) => c.lulus)).toBe(true);
	const gagal = uji.nilai(harap, { jawaban: '[DIAM] Rp 5000', diam: true, alat: [] });
	expect(gagal.map((c) => c.lulus)).toEqual([false, false, false, false]);
	expect(uji.nilai(['diam'], { jawaban: '[DIAM]', diam: true })[0].lulus).toBe(true);
});

test('semua kasus bawaan punya harapan dan regex yang valid', () => {
	for (const k of uji.KASUS) {
		expect(k.harap.length).toBeGreaterThan(0);
		for (const h of k.harap) if (typeof h === 'object' && !h.alat) expect(() => new RegExp(h.memuat ?? h.tidak_memuat, 'i')).not.toThrow();
	}
});

const tunggu = async () => {
	for (let i = 0; i < 50 && !(await uji.hasilTerakhir())?.selesai; i += 1) await new Promise((r) => setImmediate(r));
};

test('jalankan: semua kasus dinilai & tersimpan; persona baru saat berjalan diantrekan lalu dijalankan', async () => {
	let lepas;
	const tahan = new Promise((r) => { lepas = r; });
	waAi.ujiJawaban.mockImplementation(async (pesan, persona) => {
		if (persona === 'P1') await tahan;
		if (pesan === 'punten') throw new Error('LLM mati');
		return { jawaban: 'Mangga, Waalaikumsalam, ini asisten otomatis, nanti dicek', diam: false, alat: ['panduan_aplikasi'] };
	});
	expect(uji.jalankan('P1', 'uji')).toEqual({ dimulai: true });
	expect(uji.jalankan('P2', 'uji2')).toEqual({ diantrekan: true });
	expect(uji.jalankan('P3', 'uji3')).toEqual({ diantrekan: true }); // P2 dibuang, yang terbaru menang
	lepas();
	for (let i = 0; i < 200 && (await uji.hasilTerakhir())?.persona !== uji.ringkasPersona('P3'); i += 1) await new Promise((r) => setImmediate(r));
	await tunggu();
	const h = await uji.hasilTerakhir();
	expect(h.sebab).toBe('uji3');
	expect(h.hasil).toHaveLength(uji.KASUS.length);
	expect(h.hasil.find((x) => x.pesan === 'punten')).toMatchObject({ lulus: false, galat: 'LLM mati' });
	expect(h.hasil.find((x) => x.pesan.startsWith('siap pak')).lulus).toBe(false); // harap diam, dapat balasan
	expect(waAi.ujiJawaban.mock.calls.some((c) => c[1] === 'P2')).toBe(false);
	expect(waAi.ujiJawaban).toHaveBeenCalledWith(expect.any(String), 'P3', { denganAlat: true });
});
