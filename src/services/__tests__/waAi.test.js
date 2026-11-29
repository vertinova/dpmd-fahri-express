jest.mock('../../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const waAi = require('../waAi.service');

let isMyContact;
let nama;
let lidPn;
let llmOk;
let contactsError;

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
		WA_AI_MODE: 'aktif', WA_AI_JEDA_MENIT: '10', WAHA_URL: 'http://waha.test',
		WAHA_API_KEY: 'k', GEMA_LLM_URL: 'http://llm.test/v1',
	});
	delete process.env.WA_AI_NOMOR_UJI;
	isMyContact = false;
	nama = '';
	lidPn = '628555@c.us';
	llmOk = true;
	contactsError = false;
	waAi._reset();
	global.fetch = jest.fn(async (url) => {
		if (url.includes('/lids/')) return { ok: true, json: async () => ({ lid: 'x@lid', pn: lidPn }) };
		if (url.includes('/api/contacts')) {
			if (contactsError) throw new Error('jaringan putus');
			// GOWS: tanpa isMyContact, hanya name/pushname.
			const isi = isMyContact === undefined ? { name: nama, pushname: 'Profil' } : { isMyContact };
			return { ok: true, json: async () => ({ id: 'x@c.us', ...isi }) };
		}
		if (url.includes('/chat/completions')) {
			return llmOk
				? { ok: true, json: async () => ({ choices: [{ message: { content: 'Jawaban AI' } }] }) }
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
	process.env.WA_AI_MODE = 'mati';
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
	expect(JSON.parse(kirim()[0][1].body).text).toContain('Petugas DPMD Kabupaten Bogor akan membalas');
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
	process.env.WA_AI_JEDA_MENIT = '1';
	for (let i = 0; i < 5; i++) {
		await waAi.terima(masuk('1@c.us', `pesan ${i}`));
		await maju(2);
	}
	expect(kirim()).toHaveLength(4);
});

test('mode uji: hanya nomor uji, tanpa cek kontak', async () => {
	process.env.WA_AI_MODE = 'uji';
	process.env.WA_AI_NOMOR_UJI = '628111';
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
