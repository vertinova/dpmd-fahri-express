jest.mock('../../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const mockSetelan = {};
const mockSql = [];
let mockBaris = [];
jest.mock('../../config/prisma', () => ({
	app_settings: {
		findUnique: jest.fn(async ({ where }) => (where.setting_key in mockSetelan ? { setting_value: mockSetelan[where.setting_key] } : null)),
		upsert: jest.fn(async ({ create }) => { mockSetelan[create.setting_key] = create.setting_value; }),
	},
	$transaction: jest.fn(async (fn) => fn('tx')),
}));
jest.mock('../../config/sqlMentah', () => ({
	kueri: jest.fn(async (sql, p) => { mockSql.push({ sql, p }); return mockBaris; }),
	jalankan: jest.fn(async (sql, p, db) => { mockSql.push({ sql, p, db }); return 1; }),
}));
let mockWaha;
jest.mock('../waAi.service', () => ({ wahaGet: (u) => mockWaha(u), session: () => 'default' }));

const b = require('../waAiBelajar.service');

const JAM = 3600000;
const masuk = (t, body) => ({ timestamp: t, fromMe: false, body });
const saya = (t, body, source = 'app') => ({ timestamp: t, fromMe: true, body, source });

beforeEach(() => {
	for (const k of Object.keys(mockSetelan)) delete mockSetelan[k];
	mockSql.length = 0;
	mockBaris = [];
	b._reset();
});

describe('pasanganDari', () => {
	test('menggabungkan pesan berturut-turut dan memasangkan dengan ketikan pemilik', () => {
		const p = b.pasanganDari([
			saya(50, 'halo duluan'), // tanpa pesan masuk sebelumnya: diabaikan
			masuk(100, 'pak'),
			masuk(101, 'besok rapat jam berapa?'),
			saya(200, 'jam 9 ya'),
			saya(201, 'di aula'),
			masuk(300, 'siap pak'),
			saya(301, 'oke'),
		]);
		expect(p).toEqual([
			{ masuk: 'pak\nbesok rapat jam berapa?', balasan: 'jam 9 ya\ndi aula', waktu: 201000 },
			{ masuk: 'siap pak', balasan: 'oke', waktu: 301000 },
		]);
	});

	test('urutan acak diurutkan dulu; detik dan milidetik sama-sama diterima', () => {
		const p = b.pasanganDari([saya(1700000000500, 'sama2'), masuk(1700000000, 'makasih ya')]);
		expect(p).toEqual([{ masuk: 'makasih ya', balasan: 'sama2', waktu: 1700000000500 }]);
	});

	test('kiriman bot (source api) bukan jawaban pemilik dan memutus pasangan', () => {
		expect(b.pasanganDari([masuk(1, 'info dong'), saya(2, 'Baik, saya cek dulu', 'api'), saya(3, 'ok')])).toEqual([]);
	});

	test('balasan lebih dari 6 jam setelah pesan masuk tidak dipasangkan', () => {
		expect(b.pasanganDari([masuk(0, 'halo'), saya(7 * JAM / 1000, 'iya')])).toEqual([]);
		expect(b.pasanganDari([masuk(0, 'halo'), saya(5 * JAM / 1000, 'iya')])).toHaveLength(1);
	});

	test('pasangan bernomor, tautan, surel, atau nominal dibuang', () => {
		for (const [m, s] of [
			['nomor bapak?', '081234567890'],
			['nik saya 3201 123456', 'ok'],
			['link nya?', 'https://contoh.id/a'],
			['email?', 'saya@contoh.id'],
			['berapa?', 'rp 500 ribu'],
			['rekening', '12.345.678'],
		]) expect(b.pasanganDari([masuk(1, m), saya(2, s)])).toEqual([]);
		expect(b.pasanganDari([masuk(1, 'jam berapa?'), saya(2, 'jam 10')])).toHaveLength(1);
	});

	test('balasan panjang (>250) dibuang, pesan masuk panjang dipotong dari belakang', () => {
		expect(b.pasanganDari([masuk(1, 'cerita dong'), saya(2, 'a'.repeat(251))])).toEqual([]);
		const [p] = b.pasanganDari([masuk(1, `${'x'.repeat(500)} akhir`), saya(2, 'ok')]);
		expect(p.masuk).toHaveLength(400);
		expect(p.masuk.endsWith('akhir')).toBe(true);
	});
});

test('kataKunci: huruf kecil, tanpa kata umum/angka/kata pendek, unik, maks 12', () => {
	expect(b.kataKunci('Pak, kapan PENCAIRAN dana desa 2024 cair? cair ya')).toEqual(['kapan', 'pencairan', 'dana', 'desa', 'cair']);
	expect(b.kataKunci(Array.from({ length: 20 }, (_, i) => `kata${String.fromCharCode(97 + i)}`).join(' '))).toHaveLength(12);
	expect(b.kataKunci('')).toEqual([]);
});

describe('cariContoh', () => {
	test('mengecualikan chat yang sedang dibalas, menyaring kecocokan minimal dan balasan kembar', async () => {
		mockBaris = [
			{ masuk: 'kapan pencairan dana desa', balasan: 'Minggu depan insyaallah' },
			{ masuk: 'dana bos kapan', balasan: 'Belum tau' }, // cocok "dana","kapan" = 2
			{ masuk: 'dana apa ini', balasan: 'itu dana lain' }, // cocok 1 → dibuang
			{ masuk: 'pencairan dana desa kapan ya', balasan: 'minggu depan insyaallah' }, // kembar
		];
		const hasil = await b.cariContoh('Pak kapan pencairan dana desa?', ['628111@c.us']);
		expect(hasil.map((h) => h.balasan)).toEqual(['Minggu depan insyaallah', 'Belum tau']);
		const { sql, p } = mockSql[0];
		expect(sql).toContain('chat NOT IN (?)');
		expect(p).toEqual(['kapan | pencairan | dana | desa', b.hashChat('628111@c.us'), 'kapan | pencairan | dana | desa']);
	});

	test('balasan yang menyebut orang dengan panggilan + nama tidak dipakai sebagai contoh', async () => {
		mockBaris = [
			{ masuk: 'web forbasi kategori error', balasan: 'Nanti saya sampaikan ke Kang Ical ya' },
			{ masuk: 'web forbasi kategori salah', balasan: 'Siap pak, nanti dicek' },
			{ masuk: 'forbasi kategori atlet', balasan: 'Oke Bu Husna, sebentar' },
		];
		const hasil = await b.cariContoh('kategori web forbasi salah');
		expect(hasil.map((h) => h.balasan)).toEqual(['Siap pak, nanti dicek']);
	});

	test('pesan tanpa kata kunci tidak menyentuh DB', async () => {
		expect(await b.cariContoh('ok ya')).toEqual([]);
		expect(mockSql).toHaveLength(0);
	});
});

test('catatanContoh: kosong tanpa contoh, melarang menyalin fakta bila ada', () => {
	expect(b.catatanContoh([])).toBe('');
	const c = b.catatanContoh([{ masuk: 'kapan\nrapat', balasan: 'besok' }]);
	expect(c).toContain('JANGAN menyalin');
	expect(c).toContain('- Pesan: "kapan rapat" → Pemilik: "besok"');
});

describe('bangunIndeks', () => {
	test('menyusun ulang indeks dari chat pribadi dalam satu transaksi', async () => {
		mockWaha = async (u) => {
			if (u.includes('/chats?')) return [{ id: { _serialized: '628111@c.us' } }, { id: '1203@g.us' }, { id: '99@lid' }];
			if (u.includes(encodeURIComponent('628111@c.us'))) return [masuk(1, 'halo pak'), saya(2, 'iya')];
			return [masuk(1, 'sudah sampai'), saya(2, 'siap')];
		};
		const s = await b.bangunIndeks();
		expect(s).toMatchObject({ jumlah: 2, chat: 2, gagal: 0 });
		expect(mockSql[0]).toMatchObject({ sql: 'DELETE FROM wa_ai_contoh', db: 'tx' });
		expect(mockSql[1].db).toBe('tx');
		expect(mockSql[1].p).toEqual([b.hashChat('628111@c.us'), 'halo pak', 'iya', 2000, b.hashChat('99@lid'), 'sudah sampai', 'siap', 2000]);
		expect(JSON.parse(mockSetelan.wa_ai_belajar_indeks).jumlah).toBe(2);
	});

	test('WAHA gagal untuk sebagian besar chat: indeks lama dipertahankan dan galat dicatat', async () => {
		mockSetelan.wa_ai_belajar_indeks = JSON.stringify({ jumlah: 50, waktu: 1 });
		mockWaha = async (u) => {
			if (u.includes('/chats?')) return [{ id: '1@c.us' }, { id: '2@c.us' }];
			throw new Error('timeout');
		};
		await expect(b.bangunIndeks()).rejects.toThrow('2 dari 2 chat gagal');
		expect(mockSql).toHaveLength(0);
		expect(JSON.parse(mockSetelan.wa_ai_belajar_indeks)).toMatchObject({ jumlah: 50, waktu: 1, galat: expect.stringContaining('gagal') });
	});
});

describe('periksaIndeks', () => {
	const wib = (jam) => Date.UTC(2026, 11, 5, jam - 7);
	beforeEach(() => { mockWaha = async () => []; });

	test('belum pernah berhasil: langsung dicoba, lalu diulang paling cepat sejam kemudian', async () => {
		await expect(b.periksaIndeks(wib(14))).rejects.toThrow('tidak terbaca'); // chat kosong → galat tercatat
		const t = JSON.parse(mockSetelan.wa_ai_belajar_indeks).waktu_galat;
		expect(await b.periksaIndeks(t + 30 * 60000)).toBe(false);
	});

	test('sudah ada: hanya malam 01.00–04.59 WIB dan bila lebih dari 20 jam', async () => {
		mockSetelan.wa_ai_belajar_indeks = JSON.stringify({ waktu: wib(2) - 24 * JAM });
		expect(await b.periksaIndeks(wib(14))).toBe(false);
		expect(await b.periksaIndeks(wib(5))).toBe(false);
		await expect(b.periksaIndeks(wib(2))).rejects.toThrow(); // jam pas & sudah lama → membangun
		mockSetelan.wa_ai_belajar_indeks = JSON.stringify({ waktu: wib(2) - 2 * JAM });
		expect(await b.periksaIndeks(wib(2))).toBe(false);
	});
});

test('statusBelajar: draf "berjalan" yatim (backend restart) dilaporkan gagal', async () => {
	mockSetelan.wa_ai_gaya_draf = JSON.stringify({ status: 'berjalan', mulai: 1 });
	const s = await b.statusBelajar();
	expect(s.gaya_draf.status).toBe('gagal');
	expect(s.indeks.sedang).toBe(false);
});
