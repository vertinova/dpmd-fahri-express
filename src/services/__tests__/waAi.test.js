jest.mock('../../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

let mockCfg;
// Tabel wa_ai_chat & wa_ai_jejak tiruan: bertahan melewati waAi._reset() (= restart backend).
const mockDb = { chat: new Map(), jejak: [], setelan: {} };
jest.mock('../../config/prisma', () => ({
	app_settings: {
		findUnique: jest.fn(async ({ where }) => (where.setting_key in mockDb.setelan ? { setting_value: mockDb.setelan[where.setting_key] } : null)),
		upsert: jest.fn(async ({ create }) => { mockDb.setelan[create.setting_key] = create.setting_value; }),
	},
}));
jest.mock('../../config/sqlMentah', () => ({
	kueri: jest.fn(async (sql, p = []) => {
		if (sql.includes('FROM wa_ai_chat WHERE chat_id')) {
			const b = mockDb.chat.get(p[0]);
			return b ? [JSON.parse(JSON.stringify(b))] : [];
		}
		if (sql.includes('jadwal_balas IS NOT NULL')) return [...mockDb.chat].filter(([, b]) => b.jadwal_balas != null).map(([k]) => ({ chat_id: k }));
		if (sql.includes('GROUP BY jenis')) {
			const per = {};
			for (const j of mockDb.jejak) {
				per[j.jenis] = per[j.jenis] || { jenis: j.jenis, n: 0, set: new Set() };
				per[j.jenis].n += 1;
				per[j.jenis].set.add(j.chatId);
			}
			return Object.values(per).map((x) => ({ jenis: x.jenis, n: x.n, c: x.set.size }));
		}
		if (sql.includes('DISTINCT ON')) {
			const hasil = new Map();
			mockDb.jejak.forEach((t, i) => {
				if (t.jenis !== 'diteruskan') return;
				if (mockDb.jejak.slice(i + 1).some((p) => p.chatId === t.chatId && p.jenis === 'pemilik_membalas')) return;
				hasil.set(t.chatId, { chat_id: t.chatId, nama: t.nama, teks: t.teks });
			});
			return [...hasil.values()];
		}
		if (sql.includes('COUNT(*)')) return [{ n: mockDb.jejak.filter((j) => j.jenis === 'dibalas' || j.jenis === 'dialihkan').length }];
		if (sql.includes('FROM wa_ai_jejak')) return [...mockDb.jejak].reverse();
		throw new Error(`kueri tak dikenal: ${sql}`);
	}),
	jalankan: jest.fn(async (sql, p = []) => {
		if (sql.includes('INSERT INTO wa_ai_chat')) {
			mockDb.chat.set(p[0], { diam_sampai: p[1], jadwal_balas: p[2], antre: JSON.parse(p[3]), riwayat: JSON.parse(p[4]), balasan: JSON.parse(p[5]), meta: JSON.parse(p[6]) });
		} else if (sql.includes('INSERT INTO wa_ai_jejak')) {
			const [waktu, jenis, chatId, nama, teks, alasan] = p;
			mockDb.jejak.push({ waktu, jenis, chatId, nama, teks, alasan });
		} else if (!sql.startsWith('DELETE')) throw new Error(`perintah tak dikenal: ${sql}`);
		return 1;
	}),
}));
jest.mock('../serverAlerts.service', () => ({ periksa: jest.fn() }));
const alerts = require('../serverAlerts.service');
jest.mock('../waAiPengaturan.service', () => ({
	...jest.requireActual('../waAiPengaturan.service'),
	ambilPengaturan: jest.fn(async () => mockCfg),
}));

const waAi = require('../waAi.service');

let isMyContact;
let nama;
let lidPn;
let llmOk;
let contactsError;
let llmLambat;
let llmIsi;
let riwayat; // isi GET /chats/{id}/messages; null = WAHA tidak mendukung (respons bukan array)

const urls = () => global.fetch.mock.calls.map((c) => c[0]);
const kirim = () => global.fetch.mock.calls.filter((c) => c[0].includes('/api/sendText'));
const masuk = (from, body, extra) => ({
	event: 'message.any',
	payload: { from, to: 'me@c.us', fromMe: false, source: 'app', body, ...extra },
});
const maju = (menit) => jest.advanceTimersByTimeAsync(menit * 60000);

beforeEach(() => {
	jest.useFakeTimers();
	Object.assign(process.env, {
		WAHA_URL: 'http://waha.test',
		WAHA_API_KEY: 'k', GEMA_LLM_URL: 'http://llm.test/v1',
	});
	mockCfg = {
		mode: 'aktif', nomor_uji: [], sasaran: 'asing', kecuali: [], jeda_menit: 10, jeda_lanjut_menit: 1,
		diam_jam: 12, maks_per_jam: 4, maks_per_hari: 40, jam_nonaktif: null, persona: 'Persona uji', balasan_cadangan: 'Cadangan uji',
	};
	llmIsi = 'Jawaban AI';
	isMyContact = false;
	nama = '';
	lidPn = '628555@c.us';
	llmOk = true;
	contactsError = false;
	llmLambat = false;
	riwayat = null;
	waAi._reset();
	mockDb.chat.clear();
	mockDb.jejak.length = 0;
	mockDb.setelan = {};
	alerts.periksa.mockClear();
	global.fetch = jest.fn(async (url) => {
		if (url.includes('/lids/')) {
			const lid = decodeURIComponent(url.split('/lids/')[1]);
			return { ok: true, json: async () => ({ lid, pn: lidPn && lid === '222@lid' ? '628556@c.us' : lidPn }) };
		}
		if (url.includes('/messages?')) return { ok: true, json: async () => riwayat ?? {} };
		if (url.includes('/api/contacts')) {
			if (contactsError) throw new Error('jaringan putus');
			// GOWS: tanpa isMyContact, hanya name/pushname.
			const isi = isMyContact === undefined ? { name: nama, pushname: 'Profil' } : { isMyContact };
			return { ok: true, json: async () => ({ id: 'x@c.us', ...isi }) };
		}
		if (url.includes('/chat/completions')) {
			if (llmLambat) await new Promise((r) => setTimeout(r, 90000));
			return llmOk
				? { ok: true, json: async () => ({ choices: [{ message: { content: llmIsi } }] }) }
				: { ok: false, status: 500, json: async () => ({}) };
		}
		return { ok: true, json: async () => ({}) };
	});
});

afterEach(() => {
	waAi._reset();
	jest.useRealTimers();
});

test('mode mati: tidak ada fetch', async () => {
	mockCfg.mode = 'mati';
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(global.fetch).not.toHaveBeenCalled();
});

test('grup diabaikan', async () => {
	await waAi.terima(masuk('123@g.us', 'halo'));
	await maju(11);
	expect(global.fetch).not.toHaveBeenCalled();
});

test('bukan kontak: dibalas dengan urutan anti-blokir', async () => {
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	const u = urls();
	const idx = ['/chat/completions', '/api/sendSeen', '/api/startTyping', '/api/stopTyping', '/api/sendText'].map((x) => u.findIndex((y) => y.includes(x)));
	expect(idx.every((i) => i >= 0)).toBe(true);
	expect([...idx].sort((a, b) => a - b)).toEqual(idx);
	const body = JSON.parse(kirim()[0][1].body);
	expect(body.chatId).toBe('1@c.us');
	expect(body.text).toContain('Jawaban AI');
	expect(body.text).toBe('Jawaban AI');
});

test('kontak tersimpan: tidak dibalas', async () => {
	isMyContact = true;
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(urls().some((u) => u.includes('/chat/completions'))).toBe(false);
	expect(kirim()).toHaveLength(0);
});

test('cek kontak error: diam', async () => {
	contactsError = true;
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
});

test('petugas membalas dari HP: batal dan diam 12 jam', async () => {
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(5);
	await waAi.terima({ event: 'message.any', payload: { from: 'me@c.us', to: '1@c.us', fromMe: true, source: 'app', body: 'ya' } });
	await maju(11);
	expect(kirim()).toHaveLength(0);
	await maju(60);
	await waAi.terima(masuk('1@c.us', 'halo lagi'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
});

test('pesan fromMe dari API tidak memicu masa diam', async () => {
	await waAi.terima({ event: 'message.any', payload: { from: 'me@c.us', to: '1@c.us', fromMe: true, source: 'api', body: 'bot' } });
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
});

test('LLM gagal: pakai balasan cadangan', async () => {
	llmOk = false;
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Cadangan uji');
});

test('tiga pesan beruntun digabung jadi satu balasan', async () => {
	for (const t of ['satu', 'dua', 'tiga']) {
		await waAi.terima(masuk('1@c.us', t));
		await maju(1);
	}
	await maju(11);
	expect(kirim()).toHaveLength(1);
	const llm = global.fetch.mock.calls.find((c) => c[0].includes('/chat/completions'));
	const user = JSON.parse(llm[1].body).messages.filter((m) => m.role === 'user');
	expect(user).toHaveLength(1);
	expect(user[0].content).toBe('satu\ndua\ntiga');
});

test('batas 4 balasan per jam', async () => {
	mockCfg.jeda_menit = 1;
	for (let i = 0; i < 5; i++) {
		await waAi.terima(masuk('1@c.us', `pesan ${i}`));
		await maju(2);
	}
	const teks = kirim().map((c) => JSON.parse(c[1].body).text);
	expect(teks.slice(0, 4)).toEqual(Array(4).fill('Jawaban AI'));
	expect(teks[4]).toMatch(/saya teruskan dulu/);
	expect(teks).toHaveLength(5);
});

test('mode uji: hanya nomor uji, tanpa cek kontak', async () => {
	mockCfg.mode = 'uji';
	mockCfg.nomor_uji = ['628111'];
	await waAi.terima(masuk('628111@c.us', 'halo'));
	await waAi.terima(masuk('628222@c.us', 'halo'));
	await maju(11);
	expect(urls().some((u) => u.includes('/api/contacts'))).toBe(false);
	const k = kirim();
	expect(k).toHaveLength(1);
	expect(JSON.parse(k[0][1].body).chatId).toBe('628111@c.us');
});

test('GOWS: kontak ber-name tidak dibalas, tanpa name dibalas', async () => {
	isMyContact = undefined;
	nama = 'Ibu';
	await waAi.terima(masuk('628111@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);

	nama = '';
	await waAi.terima(masuk('628222@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
});

test('@lid: dipetakan ke nomor sebelum cek kontak', async () => {
	isMyContact = undefined;
	nama = 'Kakak';
	await waAi.terima(masuk('111@lid', 'halo'));
	await maju(11);
	expect(urls().some((u) => u.includes('/lids/111%40lid'))).toBe(true);
	expect(urls().some((u) => u.includes('contactId=628555%40c.us'))).toBe(true);
	expect(kirim()).toHaveLength(0);

	nama = '';
	await waAi.terima(masuk('222@lid', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
	expect(JSON.parse(kirim()[0][1].body).chatId).toBe('222@lid');
});

test('@lid yang tidak bisa dipetakan: diam', async () => {
	isMyContact = undefined;
	lidPn = null;
	await waAi.terima(masuk('333@lid', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
});

test('pesan lanjutan setelah AI membalas: jeda 1 menit, bukan 10', async () => {
	await waAi.terima(masuk('628777@c.us', 'Punten pak'));
	await maju(11);
	expect(kirim()).toHaveLength(1);

	await waAi.terima(masuk('628777@c.us', 'Saya lupa sandi'));
	await maju(2);
	expect(kirim()).toHaveLength(2);
});

test('pesan masuk saat LLM masih berpikir: ditunda, riwayat tetap berselang-seling', async () => {
	await waAi.terima(masuk('628888@c.us', 'satu'));
	await maju(11);
	expect(kirim()).toHaveLength(1);

	llmLambat = true;
	await waAi.terima(masuk('628888@c.us', 'dua'));
	await maju(1.1); // balasan "dua" mulai, LLM butuh 90 detik
	await waAi.terima(masuk('628888@c.us', 'tiga'));
	await maju(1.1); // timer "tiga" berbunyi saat "dua" belum selesai
	expect(kirim()).toHaveLength(1);

	await maju(5);
	expect(kirim()).toHaveLength(3);
	const llm = global.fetch.mock.calls.filter((c) => c[0].includes('/chat/completions'));
	const pesan = JSON.parse(llm[llm.length - 1][1].body).messages.slice(1);
	expect(pesan.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
	expect(pesan[4].content).toBe('tiga');
});

test('sasaran semua: kontak ber-name tetap dibalas', async () => {
	mockCfg.sasaran = 'semua';
	isMyContact = undefined;
	nama = 'Ibu';
	await waAi.terima(masuk('628111@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
});

test('daftar kecuali: nomor langsung dan @lid terpetakan tidak dibalas', async () => {
	mockCfg.sasaran = 'semua';
	mockCfg.kecuali = ['628111', '628555'];
	await waAi.terima(masuk('628111@c.us', 'halo'));
	await waAi.terima(masuk('111@lid', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru()).filter((j) => j.jenis === 'diabaikan' && j.alasan === 'dikecualikan')).toHaveLength(2);
});

test('LLM menjawab [DIAM]: tidak dikirim, tercatat diam_ai', async () => {
	llmIsi = '[DIAM]';
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru()).some((j) => j.jenis === 'diam_ai')).toBe(true);
});

test('balasan cadangan kosong + LLM gagal: diam, tercatat gagal', async () => {
	mockCfg.balasan_cadangan = '';
	llmOk = false;
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru()).some((j) => j.jenis === 'gagal')).toBe(true);
});

test('ujiJawaban: tidak mengirim apa pun dan memakai persona yang diberikan', async () => {
	const hasil = await waAi.ujiJawaban('halo', 'Persona X');
	expect(hasil).toEqual({ jawaban: 'Jawaban AI', diam: false, alat: [], contoh: [] });
	expect(kirim()).toHaveLength(0);
	const llm = global.fetch.mock.calls.find((c) => c[0].includes('/chat/completions'));
	expect(JSON.parse(llm[1].body).messages[0].content).toContain('Persona X');
});

test('setelah dibalas: jejak terbaru berjenis dibalas', async () => {
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect((await waAi.jejakTerbaru())[0].jenis).toBe('dibalas');
});

// --- State di database: bertahan saat backend restart ---

const dariSaya = (to, body, extra) => ({ event: 'message.any', payload: { from: '62999@c.us', to, fromMe: true, source: 'app', body, ...extra } });
const llmTerakhir = () => {
	const llm = global.fetch.mock.calls.filter((c) => c[0].includes('/chat/completions'));
	return JSON.parse(llm[llm.length - 1][1].body).messages;
};

test('restart: masa diam setelah pemilik membalas tetap berlaku', async () => {
	await waAi.terima(dariSaya('1@c.us', 'nanti saya cek'));
	waAi._reset(); // memori hilang, DB tetap
	await waAi.terima(masuk('1@c.us', 'halo lagi'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru())[0].alasan).toMatch(/^pemilik baru membalas \(terakhir \d{2}\.\d{2}, AI diam sampai /);
});

test('restart: balasan yang sudah terjadwal dilanjutkan', async () => {
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(3);
	waAi._reset(); // timer ikut hilang
	await waAi.pulihkanJadwal();
	await maju(8);
	expect(kirim()).toHaveLength(1);
	expect(mockDb.chat.get('1@c.us').jadwal_balas).toBeNull();
});

test('restart: jadwal yang terlewat >30 menit dibatalkan', async () => {
	await waAi.terima(masuk('1@c.us', 'halo'));
	waAi._reset();
	await maju(45);
	await waAi.pulihkanJadwal();
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru())[0].alasan).toBe('jadwal terlewat saat backend mati');
});

test('balasan pemilik masuk riwayat sebagai assistant; pesan saat diam ikut riwayat', async () => {
	mockCfg.diam_jam = 1;
	await waAi.terima(masuk('1@c.us', 'pak, mau tanya'));
	await maju(11);
	await waAi.terima(dariSaya('1@c.us', 'iya silakan'));
	await waAi.terima(masuk('1@c.us', 'soal dana desa'));
	waAi._reset();
	await maju(61);
	await waAi.terima(masuk('1@c.us', 'jadi gimana pak?'));
	await maju(11);
	expect(kirim()).toHaveLength(2);
	const m = llmTerakhir().slice(1);
	expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'user']);
	expect(m[1].content).toBe('Jawaban AI\niya silakan');
	expect(m[2].content).toBe('soal dana desa\njadi gimana pak?');
});

test('chat yang tidak dilayani AI: balasan pemilik tidak disimpan', async () => {
	await waAi.terima(dariSaya('5@c.us', 'rahasia keluarga'));
	expect(mockDb.chat.get('5@c.us').riwayat).toEqual([]);
});

// --- Batas harian, jadwal, perintah, nama kontak ---

test('batas harian keseluruhan', async () => {
	mockCfg.maks_per_hari = 2;
	for (const id of ['1@c.us', '2@c.us', '3@c.us']) await waAi.terima(masuk(id, 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(2);
	expect((await waAi.jejakTerbaru()).some((j) => j.alasan === 'batas balasan harian')).toBe(true);
});

test('dalamJamNonaktif: WIB, hari kerja, melewati tengah malam', () => {
	const kerja = { hari: [1, 2, 3, 4, 5], mulai: '07:30', selesai: '16:00' };
	const wib = (s) => Date.parse(`${s}+07:00`);
	expect(waAi.dalamJamNonaktif(kerja, wib('2026-11-30T09:00:00'))).toBe(true); // Senin
	expect(waAi.dalamJamNonaktif(kerja, wib('2026-11-30T16:00:00'))).toBe(false);
	expect(waAi.dalamJamNonaktif(kerja, wib('2026-11-29T09:00:00'))).toBe(false); // Minggu
	expect(waAi.dalamJamNonaktif(null, wib('2026-11-30T09:00:00'))).toBe(false);
	const malam = { hari: [1, 2, 3, 4, 5, 6, 7], mulai: '22:00', selesai: '06:00' };
	expect(waAi.dalamJamNonaktif(malam, wib('2026-11-30T23:30:00'))).toBe(true);
	expect(waAi.dalamJamNonaktif(malam, wib('2026-11-30T05:59:00'))).toBe(true);
	expect(waAi.dalamJamNonaktif(malam, wib('2026-11-30T12:00:00'))).toBe(false);
});

test('jam nonaktif: tidak dibalas', async () => {
	mockCfg.jam_nonaktif = { hari: [1, 2, 3, 4, 5, 6, 7], mulai: '00:00', selesai: '23:59' };
	jest.setSystemTime(Date.parse('2026-11-30T12:00:00+07:00'));
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru())[0].alasan).toBe('jam nonaktif');
});

test('parsePerintah', () => {
	expect(waAi.parsePerintah('AI off')).toEqual({ status: 'off', durasi: null });
	expect(waAi.parsePerintah(' ai on 2 jam ')).toEqual({ status: 'on', durasi: 2 * 3600000 });
	expect(waAi.parsePerintah('AI OFF 30 menit')).toEqual({ status: 'off', durasi: 30 * 60000 });
	expect(waAi.parsePerintah('AI offline dulu ya')).toBeNull();
	expect(waAi.parsePerintah('tolong matikan AI off')).toBeNull();
});

test('perintah "AI off" ke nomor sendiri: AI berhenti, dikonfirmasi; "AI on" menyalakan lagi', async () => {
	await waAi.terima(dariSaya('62999@c.us', 'AI off'));
	expect(JSON.parse(kirim()[0][1].body)).toMatchObject({ chatId: '62999@c.us', text: expect.stringContaining('dimatikan') });
	waAi._reset(); // status off juga bertahan restart
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(1);

	await waAi.terima(dariSaya('62999@c.us', 'AI on'));
	await waAi.terima(masuk('2@c.us', 'halo'));
	await maju(11);
	expect(kirim().map((c) => JSON.parse(c[1].body).chatId)).toEqual(['62999@c.us', '62999@c.us', '2@c.us']);
});

test('perintah "AI on 2 jam" mengabaikan jam nonaktif, lalu kedaluwarsa', async () => {
	mockCfg.jam_nonaktif = { hari: [1, 2, 3, 4, 5, 6, 7], mulai: '00:00', selesai: '23:59' };
	jest.setSystemTime(Date.parse('2026-11-30T12:00:00+07:00'));
	await waAi.terima(dariSaya('62999@c.us', 'AI on 2 jam'));
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(2);
	await maju(120);
	await waAi.terima(masuk('2@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(2);
});

test('teks "AI off" ke orang lain bukan perintah', async () => {
	await waAi.terima(dariSaya('1@c.us', 'AI off'));
	expect(mockDb.setelan.wa_ai_paksa).toBeUndefined();
	expect(kirim()).toHaveLength(0);
});

test('nama kontak dikirim ke AI di ujung prompt sistem', async () => {
	mockCfg.sasaran = 'semua';
	isMyContact = undefined;
	nama = 'Budi Kades';
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	const sistem = llmTerakhir()[0].content;
	expect(sistem.startsWith('Kamu membalas')).toBe(true);
	expect(sistem).toMatch(/Budi Kades\. Sapa dengan namanya/);
	expect(sistem).toContain('buku kontak pemilik');
});

// --- Pemantau sesi ---

test('pemantau sesi: status bukan WORKING â†’ periksa(true); mode mati â†’ periksa(false)', async () => {
	global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ status: 'SCAN_QR_CODE', me: null }) }));
	await waAi.pantauSesi();
	expect(alerts.periksa).toHaveBeenLastCalledWith('wa_ai:sesi', true, expect.objectContaining({ level: 'critical' }));

	global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ status: 'WORKING', me: { id: '62999@c.us' } }) }));
	await waAi.pantauSesi();
	expect(alerts.periksa).toHaveBeenLastCalledWith('wa_ai:sesi', false, expect.anything());

	global.fetch = jest.fn(async () => { throw new Error('ECONNREFUSED'); });
	await waAi.pantauSesi();
	expect(alerts.periksa.mock.calls.at(-1)[2].message).toContain('ECONNREFUSED');

	mockCfg.mode = 'mati';
	await waAi.pantauSesi();
	expect(alerts.periksa).toHaveBeenLastCalledWith('wa_ai:sesi', false);
});

// --- Riwayat WAHA, jid ganda, dan pengalihan ---

const detik = (menitLalu) => Math.floor((Date.now() - menitLalu * 60000) / 1000);
const llmPesan = () => {
	const llm = global.fetch.mock.calls.filter((c) => c[0].includes('/chat/completions'));
	return JSON.parse(llm[llm.length - 1][1].body).messages.slice(1);
};

test('status, saluran, dan siaran tidak pernah diproses', async () => {
	for (const from of ['status@broadcast', '123@newsletter', '456@broadcast']) await waAi.terima(masuk(from, 'promo'));
	await maju(11);
	expect(global.fetch).not.toHaveBeenCalled();
});

test('pesan datang sebagai @lid, pemilik membalas via @c.us: tetap diam', async () => {
	await waAi.terima(masuk('111@lid', 'halo'));
	await maju(5);
	await waAi.terima({ event: 'message.any', payload: { from: 'me@c.us', to: '628555@c.us', fromMe: true, source: 'app', body: 'ya' } });
	await maju(11);
	expect(kirim()).toHaveLength(0);
});

test('riwayat WAHA: pemilik membalas 30 menit lalu tanpa webhook → diam', async () => {
	riwayat = [
		{ id: 'a', fromMe: true, body: 'Udh lunas', timestamp: detik(30) },
		{ id: 'b', fromMe: false, body: 'halo', timestamp: detik(0) },
	];
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru())[0].alasan).toMatch(/^pemilik baru membalas \(terakhir \d{2}\.\d{2}, AI diam sampai /);
});

test('Lanjutkan dengan AI: balasan pemilik sebelumnya diabaikan, pesan yang belum terjawab dibalas', async () => {
	riwayat = [
		{ id: 'a', fromMe: true, body: 'Udh lunas', timestamp: detik(30) },
		{ id: 'b', fromMe: false, body: 'halo', timestamp: detik(0) },
	];
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);

	expect(await waAi.lanjutkanAi('1@c.us')).toEqual({ antre: 1 });
	await maju(1);
	expect(kirim()).toHaveLength(1);
	await expect(waAi.lanjutkanAi('9@c.us')).rejects.toThrow('belum pernah');
});

test('riwayat WAHA: pernah dibalas pemilik (2 hari lalu), sasaran asing → diam', async () => {
	riwayat = [{ id: 'a', fromMe: true, body: 'sip', timestamp: detik(2 * 24 * 60) }, { id: 'b', fromMe: false, body: 'kang', timestamp: detik(0) }];
	await waAi.terima(masuk('1@c.us', 'kang'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru())[0].alasan).toBe('pernah Anda balas');
});

test('riwayat WAHA jadi konteks LLM; balasan bot sendiri tidak dianggap pemilik', async () => {
	riwayat = [{ id: 'a', fromMe: false, body: 'halo', timestamp: detik(0) }];
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(1);

	riwayat = [...riwayat,
		{ id: 'b', fromMe: true, body: 'Jawaban AI', timestamp: detik(0) },
		{ id: 'c', fromMe: false, body: 'lanjut', timestamp: detik(0), replyTo: { body: 'Jawaban AI' } }];
	await waAi.terima(masuk('1@c.us', 'lanjut'));
	await maju(2);
	expect(kirim()).toHaveLength(2);
	expect(llmPesan()).toEqual([
		{ role: 'user', content: 'halo' },
		{ role: 'assistant', content: 'Jawaban AI' },
		{ role: 'user', content: '(membalas "Jawaban AI") lanjut' },
	]);
});

test('pemilik membalas saat LLM berpikir (hanya terlihat di riwayat WAHA): batal kirim', async () => {
	riwayat = [{ id: 'a', fromMe: false, body: 'halo', timestamp: detik(0) }];
	llmLambat = true;
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(10.5);
	riwayat = [...riwayat, { id: 'b', fromMe: true, body: 'aku yg jawab', timestamp: detik(0) }];
	await maju(5);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru())[0].alasan).toBe('pemilik membalas saat AI menyiapkan jawaban');
});

const alih = { alih_nomor: '62895364547298', alih_pesan: 'Nomor ini tidak aktif, hubungi {nomor}' };

test('pengalihan: kontak tersimpan dengan sasaran alihkan diberi nomor baru, tanpa LLM, sekali sehari', async () => {
	Object.assign(mockCfg, alih, { sasaran: 'alihkan' });
	isMyContact = true;
	await waAi.terima(masuk('628111@c.us', 'bro'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Nomor ini tidak aktif, hubungi +62 895-3645-47298');
	expect(urls().some((u) => u.includes('/chat/completions'))).toBe(false);
	expect((await waAi.jejakTerbaru())[0].jenis).toBe('dialihkan');

	await waAi.terima(masuk('628111@c.us', 'bro??'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
	expect((await waAi.jejakTerbaru())[0].alasan).toBe('nomor baru sudah diberikan hari ini');
});

test('pengalihan: nomor baru sudah diberikan sebelum restart (terlihat di riwayat WAHA) → tidak diulang', async () => {
	Object.assign(mockCfg, alih, { sasaran: 'alihkan', diam_jam: 0 });
	isMyContact = true;
	riwayat = [{ id: 'a', fromMe: true, body: 'hubungi +62 895-3645-47298', timestamp: detik(60) }];
	await waAi.terima(masuk('628111@c.us', 'bro'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect((await waAi.jejakTerbaru())[0].alasan).toBe('nomor baru sudah diberikan hari ini');
});

test('aturan per nomor menimpa sasaran', async () => {
	Object.assign(mockCfg, alih, { aturan: { 628111: 'ai', 628222: 'diam', 628333: 'alihkan' } });
	isMyContact = true; // sasaran asing: kontak tersimpan biasanya diam
	for (const n of ['628111', '628222', '628333']) await waAi.terima(masuk(`${n}@c.us`, 'halo'));
	await maju(11);
	const k = kirim().map((c) => JSON.parse(c[1].body));
	expect(k.map((b) => b.chatId).sort()).toEqual(['628111@c.us', '628333@c.us']);
	expect(k.find((b) => b.chatId === '628333@c.us').text).toContain('+62 895-3645-47298');
});

test('nomor tak tersimpan yang pernah dibalas pemilik TIDAK diberi nomor baru (sasaran keduanya)', async () => {
	// Insiden 30 Nov: penanya FORBASI yang tak ada di buku kontak menerima nomor pribadi pemilik.
	Object.assign(mockCfg, alih, { sasaran: 'keduanya' });
	riwayat = [{ id: 'a', fromMe: true, body: 'wkwk', timestamp: detik(3 * 24 * 60) }];
	await waAi.terima(masuk('1234567890@c.us', 'woy'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
	expect(JSON.parse(kirim()[0][1].body).text).not.toContain('895-3645-47298');
});

test('nomor tak tersimpan yang pernah dibalas pemilik tetap tidak diberi nomor baru (sasaran alihkan)', async () => {
	Object.assign(mockCfg, alih, { sasaran: 'alihkan' });
	riwayat = [{ id: 'a', fromMe: true, body: 'wkwk', timestamp: detik(3 * 24 * 60) }];
	await waAi.terima(masuk('1234567890@c.us', 'woy'));
	await maju(11);
	expect(kirim().every(([, o]) => !JSON.parse(o.body).text.includes('895-3645-47298'))).toBe(true);
});

test('mode uji: nomor uji bisa diuji dengan aturan alihkan', async () => {
	Object.assign(mockCfg, alih, { mode: 'uji', nomor_uji: ['628111'], aturan: { 628111: 'alihkan' } });
	await waAi.terima(masuk('628111@c.us', 'tes'));
	await maju(11);
	expect(JSON.parse(kirim()[0][1].body).text).toContain('+62 895-3645-47298');
});

// --- Alat model: data DPMD/FORBASI & permintaan reset sandi ---

jest.mock('../waAiAkun.service', () => ({
	...jest.requireActual('../waAiAkun.service'),
	akunDpmd: jest.fn(async () => null),
	tanyaDpmd: jest.fn(async () => 'Kecamatan Cibinong punya 12 desa.'),
	catatPermintaan: jest.fn(async () => 'Permintaan #1 tercatat. Sandi BELUM berubah.'),
	jumlahMenunggu: jest.fn(async () => 0),
	pushPengelola: jest.fn(async () => {}),
	wilayahAkun: jest.fn(async () => null),
	tanyaWilayah: jest.fn(async () => 'Desa Pakansari: 2 usulan bankeu, 1 diverifikasi.'),
	siapCepat: jest.fn(async () => null),
	jawabCepat: jest.fn(async () => null),
	PANDUAN_KOSONG: 'Tidak ada panduan yang cocok.',
	panduanAplikasi: jest.fn(async () => 'Tidak ada panduan yang cocok. Jangan mengarang.'),
	catatTakTerjawab: jest.fn(async () => {}),
}));
const akunWa = require('../waAiAkun.service');

// Putaran LLM berurutan: tiap elemen = message dari model.
const putaranLLM = (daftar) => {
	const asli = global.fetch;
	global.fetch = jest.fn(async (url, opsi) => {
		if (url.includes('/chat/completions')) {
			const m = daftar.shift() || { content: 'Jawaban akhir' };
			return { ok: true, json: async () => ({ choices: [{ message: m }] }) };
		}
		return asli(url, opsi);
	});
};
const panggilLLM = () => global.fetch.mock.calls.filter((c) => c[0].includes('/chat/completions')).map((c) => JSON.parse(c[1].body));
const panggil = (name, args) => ({ content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

test('alat: nomor tanpa akun DPMD → tanpa data_dpmd; reset sandi tetap bisa dicatat', async () => {
	akunWa.akunDpmd.mockResolvedValueOnce(null);
	putaranLLM([panggil('catat_permintaan_reset_sandi', { sistem: 'dpmd', akun: 'budi@desa.id', program: 'bumdes' }), { content: 'Baik, admin akan cek dulu ya.' }]);
	await waAi.terima(masuk('628111@c.us', 'saya lupa sandi dpmd, akun budi@desa.id'));
	await maju(11);
	const [p1, p2] = panggilLLM();
	expect(p1.tools.map((t) => t.function.name)).toEqual(['catat_permintaan_reset_sandi', 'teruskan_ke_pemilik', 'ingat_tentang_kontak', 'kontak_admin_desa', 'panduan_aplikasi']);
	expect(akunWa.catatPermintaan).toHaveBeenCalledWith(expect.objectContaining({ sistem: 'dpmd', kata: 'budi@desa.id', program: 'bumdes', nomor: '628111', jid: '628111@c.us' }));
	expect(p2.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1', content: expect.stringContaining('BELUM berubah') });
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Baik, admin akan cek dulu ya.');
});

test('alat: catatan prompt memuat PIC ASTA DESA dari buku kontak WAHA, nama mirip tidak terpilih', async () => {
	waAi._resetPicAsta();
	akunWa.akunDpmd.mockResolvedValueOnce(null);
	putaranLLM([{ content: 'Halo.' }]);
	const dasar = global.fetch;
	global.fetch = jest.fn(async (url, opsi) => (String(url).includes('/api/contacts/all')
		? { ok: true, json: async () => [{ id: '6282222222222@c.us', name: 'Ayu Dira Pemdes' }, { id: '6281111111111@c.us', name: 'Ayu Dpmd' }] }
		: dasar(url, opsi)));
	const llm = dasar;
	await waAi.terima(masuk('628555@c.us', 'siapa yang urus aturan honor asta desa?'));
	await maju(11);
	const sistem = JSON.parse(llm.mock.calls.find((c) => c[0].includes('/chat/completions'))[1].body).messages[0].content;
	expect(sistem).toContain('PIC ASTA DESA');
	expect(sistem).toContain('+6281111111111');
	expect(sistem).not.toContain('6282222222222');
	global.fetch = dasar;
	waAi._resetPicAsta();
});

test('alat: reset sandi tanpa aplikasi disebut pengirim → tidak dicatat, model disuruh bertanya', async () => {
	akunWa.catatPermintaan.mockClear();
	akunWa.akunDpmd.mockResolvedValueOnce(null);
	putaranLLM([panggil('catat_permintaan_reset_sandi', { sistem: 'forbasi', akun: 'budi' }), { content: 'Akunnya di aplikasi apa?' }]);
	await waAi.terima(masuk('628112@c.us', 'saya lupa password, akun budi'));
	await maju(11);
	expect(akunWa.catatPermintaan).not.toHaveBeenCalled();
	expect(panggilLLM()[1].messages.at(-1).content).toContain('belum menyebut sendiri aplikasinya');
});

test('alat: reset sandi ASTA DESA → tidak dicatat, diteruskan ke pemilik', async () => {
	akunWa.catatPermintaan.mockClear();
	akunWa.akunDpmd.mockResolvedValueOnce(null);
	putaranLLM([panggil('catat_permintaan_reset_sandi', { sistem: 'astadesa', akun: 'kader01' }), { content: 'Saya teruskan ke admin ya.' }]);
	await waAi.terima(masuk('628113@c.us', 'lupa sandi aplikasi asta desa, username kader01'));
	await maju(11);
	expect(akunWa.catatPermintaan).not.toHaveBeenCalled();
	expect(panggilLLM()[1].messages.at(-1).content).toContain('super admin ASTA DESA');
});

test('alat: akun internal DPMD → data_dpmd memakai identitas akun itu', async () => {
	const { PERAN_INTERNAL_DPMD } = require('../../config/peranDpmd');
	akunWa.akunDpmd.mockResolvedValueOnce({ id: 77, name: 'Sekdis', email: 's@x', role: PERAN_INTERNAL_DPMD[0] });
	putaranLLM([panggil('data_dpmd', { pertanyaan: 'berapa desa di Cibinong?' }), { content: 'Ada 12 desa, Pak.' }]);
	await waAi.terima(masuk('628222@c.us', 'berapa desa di Cibinong?'));
	await maju(11);
	expect(panggilLLM()[0].tools.map((t) => t.function.name)).toContain('data_dpmd');
	expect(panggilLLM()[0].messages[0].content).toContain('terdaftar di sistem DPMD sebagai Sekdis');
	expect(akunWa.tanyaDpmd).toHaveBeenCalledWith('berapa desa di Cibinong?', expect.objectContaining({ id: '77', mfa: true }), '628222');
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Ada 12 desa, Pak.');
});

test('alat: akun desa (bukan peran Gema) → tanpa data_dpmd', async () => {
	akunWa.akunDpmd.mockResolvedValueOnce({ id: 5, name: 'Desa X', role: 'desa' });
	putaranLLM([{ content: 'Nanti saya cek ya.' }]);
	await waAi.terima(masuk('628333@c.us', 'data bumdes desa saya?'));
	await maju(11);
	expect(panggilLLM()[0].tools.map((t) => t.function.name)).not.toContain('data_dpmd');
});

test('alat: model meminta alat terus-menerus → putaran terakhir tanpa alat, tetap ada jawaban', async () => {
	putaranLLM([1, 2, 3].map(() => panggil('catat_permintaan_reset_sandi', { sistem: 'dpmd', akun: 'x1', program: 'bumdes' })).concat([{ content: 'Sudah dicatat.' }]));
	await waAi.terima(masuk('628444@c.us', 'reset sandi'));
	await maju(11);
	const p = panggilLLM();
	expect(p).toHaveLength(4);
	expect(p[3].tools).toBeUndefined();
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Sudah dicatat.');
});

test('alat: panduan_aplikasi kosong → pertanyaan dicatat; ada panduan → tidak', async () => {
	akunWa.catatTakTerjawab.mockClear();
	putaranLLM([panggil('panduan_aplikasi', { pertanyaan: 'cara cetak lisensi wasit', aplikasi: 'forbasi' }), { content: 'Saya cek dulu ya.' }]);
	await waAi.terima(masuk('628666@c.us', 'cara cetak lisensi wasit?'));
	await maju(11);
	expect(akunWa.catatTakTerjawab).toHaveBeenCalledWith(expect.objectContaining({ aplikasi: 'forbasi', pertanyaan: 'cara cetak lisensi wasit', chatId: '628666@c.us' }));

	akunWa.catatTakTerjawab.mockClear();
	akunWa.panduanAplikasi.mockResolvedValueOnce('Kandidat panduan FORBASI. Panduan (alur aplikasi): Mendaftar KTA');
	putaranLLM([panggil('panduan_aplikasi', { pertanyaan: 'cara daftar kta', aplikasi: 'forbasi' }), { content: 'Begini caranya.' }]);
	await waAi.terima(masuk('628667@c.us', 'cara daftar kta?'));
	await maju(11);
	expect(akunWa.catatTakTerjawab).not.toHaveBeenCalled();
});

test('alat: nama alat asing tidak dijalankan', async () => {
	putaranLLM([panggil('hapus_semua', {}), { content: 'Maaf.' }]);
	await waAi.terima(masuk('628555@c.us', 'halo'));
	await maju(11);
	expect(panggilLLM()[1].messages.at(-1).content).toBe('Alat tidak ada.');
});

test('keduanya: jawaban AI + pesan nomor baru dalam satu kiriman, nomor baru sekali sehari', async () => {
	Object.assign(mockCfg, alih, { sasaran: 'keduanya' });
	isMyContact = true;
	await waAi.terima(masuk('628111@c.us', 'gimana caranya'));
	await maju(11);
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Jawaban AI\n\nNomor ini tidak aktif, hubungi +62 895-3645-47298');

	await waAi.terima(masuk('628111@c.us', 'ok makasih infonya'));
	await maju(2);
	expect(JSON.parse(kirim()[1][1].body).text).toBe('Jawaban AI');
});

test('keduanya: AI memilih [DIAM] tetapi nomor baru tetap dikirim', async () => {
	Object.assign(mockCfg, alih, { aturan: { 628111: 'keduanya' } });
	llmIsi = '[DIAM]';
	await waAi.terima(masuk('628111@c.us', 'oke'));
	await maju(11);
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Nomor ini tidak aktif, hubungi +62 895-3645-47298');
	expect((await waAi.jejakTerbaru())[0].jenis).toBe('dialihkan');
});

test('jejak diam_ai mencatat sumber konteks', async () => {
	llmIsi = '[DIAM]';
	await waAi.terima(masuk('1@c.us', 'gimana caranya'));
	await maju(11);
	expect((await waAi.jejakTerbaru())[0]).toMatchObject({ jenis: 'diam_ai', alasan: 'riwayat WAHA tidak tersedia, konteks cadangan' });
});

test('setelah restart: kiriman bot (source=api) di riwayat WAHA tidak dianggap pemilik', async () => {
	riwayat = [
		{ id: 'a', fromMe: false, source: 'app', body: 'halo', timestamp: detik(20) },
		{ id: 'b', fromMe: true, source: 'api', body: 'Halo, ada yang bisa dibantu?', timestamp: detik(19) },
		{ id: 'c', fromMe: false, source: 'app', body: 'mau tanya', timestamp: detik(0) },
	];
	await waAi.terima(masuk('1@c.us', 'mau tanya'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
	expect(llmPesan().map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
});

test('ketikan pemilik (source=app) yang kebetulan sama dengan teks bot tetap dianggap pemilik', async () => {
	riwayat = [{ id: 'a', fromMe: false, body: 'halo', timestamp: detik(0) }];
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
	riwayat = [...riwayat, { id: 'b', fromMe: true, source: 'app', body: 'Jawaban AI', timestamp: detik(0) }];
	await waAi.terima(masuk('1@c.us', 'lagi'));
	await maju(2);
	expect(kirim()).toHaveLength(1);
});

test('alat: akun admin desa → data_desa_saya (terkunci desanya), tanpa data_dpmd', async () => {
	const w = { peran: 'desa', desa: { id: 10, nama: 'Pakansari' }, kecamatan: { id: 1, nama: 'Cibinong' } };
	akunWa.akunDpmd.mockResolvedValueOnce({ id: 5, name: 'Desa Pakansari', role: 'desa', desa_id: 10 });
	akunWa.wilayahAkun.mockResolvedValueOnce(w);
	putaranLLM([panggil('data_desa_saya', { pertanyaan: 'status bankeu kami?' }), { content: 'Ada 2 usulan, 1 sudah diverifikasi.' }]);
	await waAi.terima(masuk('628666@c.us', 'status bankeu kami?'));
	await maju(11);
	const nama = panggilLLM()[0].tools.map((t) => t.function.name);
	expect(nama).toContain('data_desa_saya');
	expect(nama).not.toContain('data_dpmd');
	expect(panggilLLM()[0].messages[0].content).toContain('admin Desa Pakansari, Kecamatan Cibinong');
	expect(akunWa.tanyaWilayah).toHaveBeenCalledWith('status bankeu kami?', w);
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Ada 2 usulan, 1 sudah diverifikasi.');
});

// --- Eskalasi, ingatan kontak, ringkasan harian ---

test('batas per jam: pemilik dapat push, kalimat serah-terima paling sering sekali per 6 jam', async () => {
	mockCfg.jeda_menit = 1;
	mockCfg.maks_per_jam = 1;
	await waAi.terima(masuk('1@c.us', 'pertama'));
	await maju(2);
	await waAi.terima(masuk('1@c.us', 'kedua, tolong cek status bankeu'));
	await maju(2);
	expect(akunWa.pushPengelola).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('tolong cek status bankeu'), type: 'wa_ai_teruskan' }));
	await waAi.terima(masuk('1@c.us', 'ketiga'));
	await maju(2);
	const serah = kirim().filter((c) => /teruskan dulu/.test(JSON.parse(c[1].body).text));
	expect(serah).toHaveLength(1);
	expect((await waAi.jejakTerbaru()).filter((j) => j.jenis === 'diteruskan')).toHaveLength(2);
});

test('batas harian: hanya push, tanpa pesan ke pengirim', async () => {
	mockCfg.maks_per_hari = 1;
	for (const id of ['1@c.us', '2@c.us']) {
		await waAi.terima(masuk(id, 'halo'));
		await maju(11);
	}
	expect(kirim()).toHaveLength(1);
	expect(akunWa.pushPengelola).toHaveBeenCalled();
});

test('alat teruskan_ke_pemilik: push + jejak diteruskan, model tetap menjawab', async () => {
	putaranLLM([panggil('teruskan_ke_pemilik', { ringkasan: 'minta jadwal rapat dengan bupati' }), { content: 'Baik, saya teruskan ya.' }]);
	await waAi.terima(masuk('628777@c.us', 'bisa atur jadwal rapat dengan bupati?'));
	await maju(11);
	expect(akunWa.pushPengelola).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('minta jadwal rapat') }));
	expect((await waAi.jejakTerbaru()).some((j) => j.jenis === 'diteruskan' && j.alasan === 'AI meneruskan')).toBe(true);
	expect(JSON.parse(kirim()[0][1].body).text).toBe('Baik, saya teruskan ya.');
});

test('ingatan kontak: disimpan (NIK dibuang), dipakai di percakapan berikutnya', async () => {
	putaranLLM([panggil('ingat_tentang_kontak', { catatan: 'Pak Ujang, operator Desa Karanggan, NIK 3201012345678901, sedang urus LPJ.' }), { content: 'Siap Pak.' }]);
	await waAi.terima(masuk('628888@c.us', 'saya ujang operator karanggan, mau tanya LPJ'));
	await maju(11);
	expect(mockDb.chat.get('628888@c.us').meta.catatan).toBe('Pak Ujang, operator Desa Karanggan, NIK [angka panjang dihapus], sedang urus LPJ.');
	waAi._reset();
	putaranLLM([{ content: 'Halo Pak Ujang.' }]);
	await maju(61);
	await waAi.terima(masuk('628888@c.us', 'halo lagi'));
	await maju(11);
	expect(panggilLLM()[0].messages[0].content).toContain('Catatan tentang lawan bicara dari percakapan sebelumnya: Pak Ujang, operator Desa Karanggan');
});

test('ringkasan harian: sekali sehari setelah 19.00 WIB ke nomor sendiri, berisi yang menunggu Anda', async () => {
	global.fetch = jest.fn(async (url) => (url.includes('/api/sessions/')
		? { ok: true, json: async () => ({ status: 'WORKING', me: { id: '62999@c.us' } }) }
		: { ok: true, json: async () => ({}) }));
	await waAi.pantauSesi();
	mockDb.jejak.push({ jenis: 'masuk', chatId: '1@c.us' }, { jenis: 'dibalas', chatId: '1@c.us' }, { jenis: 'diteruskan', chatId: '2@c.us', nama: 'Hawsyi', teks: 'admin desa lupa sandi' });
	jest.setSystemTime(Date.parse('2026-11-30T18:59:00+07:00'));
	await waAi.periksaRingkasan();
	expect(kirim()).toHaveLength(0);
	jest.setSystemTime(Date.parse('2026-11-30T19:01:00+07:00'));
	await waAi.periksaRingkasan();
	await waAi.periksaRingkasan();
	expect(kirim()).toHaveLength(1);
	const isi = JSON.parse(kirim()[0][1].body);
	expect(isi.chatId).toBe('62999@c.us');
	expect(isi.text).toMatch(/1 orang chat · 1 dibalas AI/);
	expect(isi.text).toMatch(/Hawsyi: "admin desa lupa sandi"/);
	mockCfg.ringkasan_harian = false;
	jest.setSystemTime(Date.parse('2026-12-01T19:01:00+07:00'));
	await waAi.periksaRingkasan();
	expect(kirim()).toHaveLength(1);
});

test('jalur cepat: akun desa bertanya data → dijawab mesin dalam hitungan detik, tanpa LLM', async () => {
	mockCfg.jalur_cepat = true;
	akunWa.siapCepat.mockResolvedValueOnce({ peran: 'desa' });
	akunWa.jawabCepat.mockResolvedValueOnce('Ada 2 usulan Bantuan Keuangan di Desa Pakansari.');
	await waAi.terima(masuk('628777@c.us', 'status bankeu desa kami?'));
	await jest.advanceTimersByTimeAsync(15000);
	expect(kirim()).toHaveLength(1);
	expect(JSON.parse(kirim()[0][1].body).text).toContain('Ada 2 usulan');
	expect(panggilLLM()).toHaveLength(0);
	expect((await waAi.jejakTerbaru())[0].alasan).toBe('jalur cepat: data aplikasi tanpa LLM');
});

test('jalur cepat: mesin ragu → tetap lewat jeda & LLM; sakelar mati → tidak dicek', async () => {
	mockCfg.jalur_cepat = true;
	akunWa.siapCepat.mockResolvedValueOnce(null);
	await waAi.terima(masuk('628777@c.us', 'pak mau tanya'));
	await jest.advanceTimersByTimeAsync(15000);
	expect(kirim()).toHaveLength(0);
	await maju(11);
	expect(kirim()).toHaveLength(1);
	expect(panggilLLM()).toHaveLength(1);

	akunWa.siapCepat.mockClear();
	mockCfg.jalur_cepat = false;
	await waAi.terima(masuk('628778@c.us', 'status bankeu?'));
	expect(akunWa.siapCepat).not.toHaveBeenCalled();
});

describe('pesan suara', () => {
	const suara = (extra = {}) => masuk('1@c.us', '', {
		id: 'v1', hasMedia: true, timestamp: detik(0),
		media: { url: 'http://localhost:3000/api/files/default/x.oga', mimetype: 'audio/ogg; codecs=opus' }, ...extra,
	});
	let whisperOk;
	beforeEach(() => {
		process.env.WHISPER_URL = 'http://whisper.test';
		whisperOk = true;
		const asli = global.fetch;
		global.fetch = jest.fn(async (url, opsi) => {
			if (url.includes('/api/files/')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(10) };
			if (url.includes('/inference')) return whisperOk ? { ok: true, json: async () => ({ text: ' status bankeu  desa kami ' }) } : { ok: false, status: 503 };
			return asli(url, opsi);
		});
	});
	afterEach(() => { delete process.env.WHISPER_URL; });

	test('ditranskripsi; transkrip sampai ke LLM walau riwayat WAHA hanya berisi lampiran', async () => {
		riwayat = [{ id: 'v1', fromMe: false, hasMedia: true, body: '', timestamp: detik(0) }];
		await waAi.terima(suara());
		// URL localhost dari WAHA diganti WAHA_URL.
		expect(urls()).toContain('http://waha.test/api/files/default/x.oga');
		await maju(11);
		expect(kirim()).toHaveLength(1);
		expect(JSON.stringify(llmPesan())).toContain('[pesan suara] status bankeu desa kami');
		expect(JSON.stringify(llmPesan())).not.toContain('lampiran');
	});

	test('whisper gagal: tetap diproses sebagai "[mengirim pesan suara]"', async () => {
		whisperOk = false;
		await waAi.terima(suara());
		await maju(11);
		expect(kirim()).toHaveLength(1);
		expect(JSON.stringify(llmPesan())).toContain('[mengirim pesan suara]');
	});

	test('tanpa WHISPER_URL: tidak mengunduh berkas', async () => {
		delete process.env.WHISPER_URL;
		await waAi.terima(suara());
		expect(urls().some((u) => u.includes('/api/files/'))).toBe(false);
	});
});

describe('gambar', () => {
	const gambar = (body = '', extra = {}) => masuk('1@c.us', body, {
		id: 'g1', hasMedia: true, timestamp: detik(0),
		media: { url: 'http://localhost:3000/api/files/default/g.jpeg', mimetype: 'image/jpeg' }, ...extra,
	});
	let visiOk;
	const panggilVisi = () => global.fetch.mock.calls.filter((c) => c[0].includes('/chat/completions') && c[1].body.includes('image_url'));
	afterEach(() => { delete process.env.GEMA_VISI_URL; });
	beforeEach(() => {
		process.env.GEMA_VISI_URL = 'http://visi.test/v1';
		visiOk = true;
		const asli = global.fetch;
		global.fetch = jest.fn(async (url, opsi) => {
			if (url.includes('/api/files/')) return { ok: true, arrayBuffer: async () => new ArrayBuffer(10) };
			if (url.includes('/chat/completions') && String(opsi?.body).includes('image_url')) {
				return visiOk
					? { ok: true, json: async () => ({ choices: [{ message: { content: 'Screenshot aplikasi DPMD, pesan error "Gagal mengunggah LPJ: berkas melebihi 10 MB".' } }] }) }
					: { ok: false, status: 400, json: async () => ({}) };
			}
			return asli(url, opsi);
		});
	});

	test('dibaca model visi; isi & keterangan sampai ke LLM walau riwayat WAHA hanya berisi caption', async () => {
		riwayat = [{ id: 'g1', fromMe: false, hasMedia: true, body: 'ini kenapa ya', timestamp: detik(0) }];
		await waAi.terima(gambar('ini kenapa ya'));
		expect(urls()).toContain('http://waha.test/api/files/default/g.jpeg');
		expect(JSON.parse(panggilVisi()[0][1].body).messages[0].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
		await maju(11);
		expect(kirim()).toHaveLength(1);
		const isi = JSON.stringify(llmPesan());
		expect(isi).toContain('ini kenapa ya');
		expect(isi).toContain('[gambar] Screenshot aplikasi DPMD');
	});

	test('visi gagal (tanpa mmproj): tetap diproses sebagai "[mengirim gambar]"', async () => {
		visiOk = false;
		await waAi.terima(gambar());
		await maju(11);
		expect(kirim()).toHaveLength(1);
		expect(JSON.stringify(llmPesan())).toContain('[mengirim gambar]');
	});

	test('stiker dan masa diam pemilik: model visi tidak dipanggil', async () => {
		await waAi.terima(gambar('', { type: 'sticker', media: { url: 'http://localhost:3000/api/files/default/s.webp', mimetype: 'image/webp' } }));
		await waAi.terima({ event: 'message.any', payload: { from: 'me@c.us', to: '1@c.us', fromMe: true, source: 'app', body: 'sebentar' } });
		await waAi.terima(gambar());
		expect(panggilVisi()).toHaveLength(0);
	});
});

test('gambar tanpa GEMA_VISI_URL: tidak diunduh, tercatat "[mengirim gambar]"', async () => {
	await waAi.terima(masuk('1@c.us', '', { id: 'g2', hasMedia: true, media: { url: 'http://localhost:3000/api/files/default/g.jpeg', mimetype: 'image/jpeg' } }));
	expect(urls().some((u) => u.includes('/api/files/'))).toBe(false);
	expect((await waAi.jejakTerbaru())[0].teks).toBe('[mengirim gambar]');
});

test('riwayat WAHA diawali pesan nomor ini: tetap jadi konteks, tidak dibuang', async () => {
	riwayat = [
		{ id: 'a', fromMe: true, source: 'app', body: 'Mau acara tanggal berapa?', timestamp: detik(150) },
		{ id: 'b', fromMe: false, body: 'Bebas sok aja', timestamp: detik(0) },
	];
	await waAi.terima(masuk('1@c.us', 'Bebas sok aja'));
	await waAi.lanjutkanAi('1@c.us');
	await maju(1);
	const pesan = llmPesan();
	expect(pesan[0].role).toBe('user');
	expect(pesan[0].content).toBe('(Sebelumnya nomor ini menulis: "Mau acara tanggal berapa?")\nBebas sok aja');
});

test('ujiJawaban denganAlat: alat yang mengubah sesuatu tidak dijalankan, hanya dicatat', async () => {
	putaranLLM([panggil('teruskan_ke_pemilik', { ringkasan: 'uji' }), { content: 'Baik, saya teruskan.' }]);
	akunWa.pushPengelola.mockClear();
	const r = await waAi.ujiJawaban('tolong sambungkan ke bapaknya', 'Persona uji', { denganAlat: true });
	expect(r).toMatchObject({ jawaban: 'Baik, saya teruskan.', diam: false, alat: ['teruskan_ke_pemilik'] });
	expect(akunWa.pushPengelola).not.toHaveBeenCalled();
	expect(kirim()).toHaveLength(0);
	expect(mockDb.jejak.some((j) => j.jenis === 'diteruskan')).toBe(false);
});

test('keLLM ingatan: pesan >24 jam s.d. 90 hari jadi catatan di giliran pertama, tanpa ingatan tidak ada', () => {
	const lalu = (jam) => Math.floor((Date.now() - jam * 3600000) / 1000);
	const r = [
		{ fromMe: false, body: 'terlalu lama', timestamp: lalu(24 * 100) },
		{ fromMe: false, body: 'proposal sudah dikirim?', timestamp: lalu(48) },
		{ fromMe: true, source: 'app', body: 'sudah kemarin', timestamp: lalu(47) },
		{ fromMe: false, body: 'pak, besok ke kantor?', timestamp: lalu(1) },
	];
	const dengan = waAi.keLLM(r, 'pak, besok ke kantor?', null, true);
	expect(dengan).toHaveLength(1);
	expect(dengan[0].content).toMatch(/^\(Catatan percakapan lama[^]*\] Dia: proposal sudah dikirim\?\n\[[^\]]+\] Saya: sudah kemarin\)\n\npak, besok ke kantor\?$/);
	expect(dengan[0].content).not.toContain('terlalu lama');
	expect(waAi.keLLM(r, 'pak, besok ke kantor?')).toEqual([{ role: 'user', content: 'pak, besok ke kantor?' }]);
});

test('personaDengan: profil gaya ditempel di ujung persona kecuali dimatikan atau kosong', () => {
	expect(waAi.personaDengan({ persona: 'P', gaya: '- singkat', belajar: { gaya: true } })).toMatch(/^P\n\nGaya menulis pemilik[^]*\n- singkat$/);
	expect(waAi.personaDengan({ persona: 'P', gaya: '- singkat', belajar: { gaya: false } })).toBe('P');
	expect(waAi.personaDengan({ persona: 'P', gaya: '  ' })).toBe('P');
	expect(waAi.personaDengan({ persona: 'P', gaya: 'x' }, 'Lain')).toMatch(/^Lain\n\n/);
});

test('ujiJawaban: profil gaya dari draf dipakai tanpa disimpan', async () => {
	mockCfg = { ...mockCfg, gaya: '- tersimpan', belajar: { gaya: true, ingatan: true, contoh: true } };
	await waAi.ujiJawaban('halo', 'Persona X', { gaya: '- dari draf' });
	const sistem = () => JSON.parse(global.fetch.mock.calls.filter((c) => c[0].includes('/chat/completions')).pop()[1].body).messages[0].content;
	expect(sistem()).toContain('- dari draf');
	expect(sistem()).not.toContain('- tersimpan');
	await waAi.ujiJawaban('halo', 'Persona X', { belajar: { gaya: false } });
	expect(sistem()).not.toContain('Gaya menulis pemilik');
});
