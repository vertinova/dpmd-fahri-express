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

test('normalKasus: teks dicocokkan persis (bukan regex) & validasi', () => {
	const k = uji.normalKasus({ pesan: ' status bankeu? ', memuat: 'dicek (nanti)', tidak_memuat: 'Rp.', alat: 'panduan_aplikasi' });
	expect(k.pesan).toBe('status bankeu?');
	expect(k.harap[0]).toBe('balas');
	const cek = uji.nilai(k.harap, { jawaban: 'Nanti dicek (nanti) ya', diam: false, alat: ['panduan_aplikasi'] });
	expect(cek.every((c) => c.lulus)).toBe(true);
	// "Rp." harus persis: "Rp5" tidak dianggap memuat "Rp."
	expect(uji.nilai([{ tidak_memuat: k.harap[2].tidak_memuat }], { jawaban: 'Rp5', diam: false })[0].lulus).toBe(true);
	expect(uji.normalKasus({ pesan: 'oke', diam: true }).harap).toEqual(['diam']);
	expect(() => uji.normalKasus({ pesan: '' })).toThrow('pesan wajib');
	expect(() => uji.normalKasus({ pesan: 'x', diam: true, memuat: 'a' })).toThrow('AI diam');
	expect(() => uji.normalKasus({ pesan: 'x', alat: 'hapus_semua' })).toThrow('alat tidak dikenal');
});

test('tambah & hapus kasus; kasus tambahan ikut putaran berikutnya', async () => {
	const baru = await uji.tambahKasus({ pesan: 'kasus dari jejak', memuat: 'dicek' }, 'borgxy');
	expect(baru).toMatchObject({ pesan: 'kasus dari jejak', oleh: 'borgxy' });
	expect((await uji.semuaKasus()).map((k) => k.id)).toContain(baru.id);
	waAi.ujiJawaban.mockReset();
	waAi.ujiJawaban.mockResolvedValue({ jawaban: 'nanti dicek', diam: false, alat: [] });
	uji.jalankan('P9', 'uji kasus');
	for (let i = 0; i < 200 && !((await uji.hasilTerakhir())?.sebab === 'uji kasus' && (await uji.hasilTerakhir())?.selesai); i += 1) await new Promise((r) => setImmediate(r));
	const h = await uji.hasilTerakhir();
	expect(h.hasil.find((x) => x.id === baru.id)).toMatchObject({ lulus: true });
	await uji.hapusKasus(baru.id);
	expect(await uji.kasusTambahan()).toEqual([]);
	await expect(uji.hapusKasus(baru.id)).rejects.toMatchObject({ status: 404 });
});
