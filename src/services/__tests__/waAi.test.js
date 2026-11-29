jest.mock('../../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

let mockCfg;
jest.mock('../../config/prisma', () => ({}));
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
		diam_jam: 12, maks_per_jam: 4, persona: 'Persona uji', balasan_cadangan: 'Cadangan uji',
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
	expect(kirim()).toHaveLength(4);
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
	expect(waAi.jejakTerbaru().filter((j) => j.jenis === 'diabaikan' && j.alasan === 'dikecualikan')).toHaveLength(2);
});

test('LLM menjawab [DIAM]: tidak dikirim, tercatat diam_ai', async () => {
	llmIsi = '[DIAM]';
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect(waAi.jejakTerbaru().some((j) => j.jenis === 'diam_ai')).toBe(true);
});

test('balasan cadangan kosong + LLM gagal: diam, tercatat gagal', async () => {
	mockCfg.balasan_cadangan = '';
	llmOk = false;
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect(waAi.jejakTerbaru().some((j) => j.jenis === 'gagal')).toBe(true);
});

test('ujiJawaban: tidak mengirim apa pun dan memakai persona yang diberikan', async () => {
	const hasil = await waAi.ujiJawaban('halo', 'Persona X');
	expect(hasil).toEqual({ jawaban: 'Jawaban AI', diam: false });
	expect(kirim()).toHaveLength(0);
	const llm = global.fetch.mock.calls.find((c) => c[0].includes('/chat/completions'));
	expect(JSON.parse(llm[1].body).messages[0].content).toContain('Persona X');
});

test('setelah dibalas: jejak terbaru berjenis dibalas', async () => {
	await waAi.terima(masuk('1@c.us', 'halo'));
	await maju(11);
	expect(waAi.jejakTerbaru()[0].jenis).toBe('dibalas');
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
	expect(waAi.jejakTerbaru()[0].alasan).toBe('pemilik baru membalas');
});

test('riwayat WAHA: pernah dibalas pemilik (2 hari lalu), sasaran asing → diam', async () => {
	riwayat = [{ id: 'a', fromMe: true, body: 'sip', timestamp: detik(2 * 24 * 60) }, { id: 'b', fromMe: false, body: 'kang', timestamp: detik(0) }];
	await waAi.terima(masuk('1@c.us', 'kang'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect(waAi.jejakTerbaru()[0].alasan).toBe('pernah Anda balas');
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
	expect(waAi.jejakTerbaru()[0].alasan).toBe('pemilik membalas saat AI menyiapkan jawaban');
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
	expect(waAi.jejakTerbaru()[0].jenis).toBe('dialihkan');

	await waAi.terima(masuk('628111@c.us', 'bro??'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
	expect(waAi.jejakTerbaru()[0].alasan).toBe('nomor baru sudah diberikan hari ini');
});

test('pengalihan: nomor baru sudah diberikan sebelum restart (terlihat di riwayat WAHA) → tidak diulang', async () => {
	Object.assign(mockCfg, alih, { sasaran: 'alihkan', diam_jam: 0 });
	isMyContact = true;
	riwayat = [{ id: 'a', fromMe: true, body: 'hubungi +62 895-3645-47298', timestamp: detik(60) }];
	await waAi.terima(masuk('628111@c.us', 'bro'));
	await maju(11);
	expect(kirim()).toHaveLength(0);
	expect(waAi.jejakTerbaru()[0].alasan).toBe('nomor baru sudah diberikan hari ini');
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

test('nomor asing yang pernah dibalas pemilik ikut sasaran kontak tersimpan (alihkan)', async () => {
	Object.assign(mockCfg, alih, { sasaran: 'alihkan' });
	riwayat = [{ id: 'a', fromMe: true, body: 'wkwk', timestamp: detik(3 * 24 * 60) }];
	await waAi.terima(masuk('1234567890@c.us', 'woy'));
	await maju(11);
	expect(kirim()).toHaveLength(1);
	expect(JSON.parse(kirim()[0][1].body).text).toContain('+62 895-3645-47298');
});

test('mode uji: nomor uji bisa diuji dengan aturan alihkan', async () => {
	Object.assign(mockCfg, alih, { mode: 'uji', nomor_uji: ['628111'], aturan: { 628111: 'alihkan' } });
	await waAi.terima(masuk('628111@c.us', 'tes'));
	await maju(11);
	expect(JSON.parse(kirim()[0][1].body).text).toContain('+62 895-3645-47298');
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
	expect(waAi.jejakTerbaru()[0].jenis).toBe('dialihkan');
});

test('jejak diam_ai mencatat sumber konteks', async () => {
	llmIsi = '[DIAM]';
	await waAi.terima(masuk('1@c.us', 'gimana caranya'));
	await maju(11);
	expect(waAi.jejakTerbaru()[0]).toMatchObject({ jenis: 'diam_ai', alasan: 'riwayat WAHA tidak tersedia, konteks memori' });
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
