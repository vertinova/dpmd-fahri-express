jest.mock('../../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../../utils/activityLogger', () => ({ log: jest.fn() }));
jest.mock('../pushNotification.service', () => ({ sendToRoles: jest.fn(async () => ({ sentTo: 1 })) }));
jest.mock('../../config/prisma', () => ({
	users: { findUnique: jest.fn(), update: jest.fn(async () => ({})), findMany: jest.fn(async () => [{ id: 9n }]) },
}));
jest.mock('../../config/sqlMentah', () => ({ kueri: jest.fn(), jalankan: jest.fn(async () => 1) }));

const bcrypt = require('bcryptjs');
const prisma = require('../../config/prisma');
const { kueri, jalankan } = require('../../config/sqlMentah');
const push = require('../pushNotification.service');
const { PERAN_INTERNAL_DPMD } = require('../../config/peranDpmd');
const { SANDI_DEFAULT } = require('../../config/sandiDefault');
const akun = require('../waAiAkun.service');

const PERMINTAAN = { id: 1, sistem: 'dpmd', kata: 'budi', nomor: '628111', jid: '628111@c.us', status: 'diproses' };
const pengelola = { id: '9', name: 'borgxy', role: 'superadmin' };
let wa;
const statusAkhir = () => {
	const u = jalankan.mock.calls.filter(([sql]) => sql.startsWith('UPDATE wa_ai_permintaan'));
	return u.length ? u[u.length - 1][1][0] : null;
};

beforeEach(() => {
	jest.clearAllMocks();
	wa = { kirimTeks: jest.fn(async () => {}), catat: jest.fn() };
	delete process.env.FORBASI_WA_AI_URL;
	delete process.env.FORBASI_WA_AI_TOKEN;
	kueri.mockImplementation(async (sql) => {
		if (sql.startsWith('UPDATE wa_ai_permintaan')) return [{ ...PERMINTAAN }];
		if (sql.includes('COUNT(*)')) return [{ n: 0 }];
		if (sql.startsWith('INSERT INTO wa_ai_permintaan')) return [{ id: 7 }];
		return [];
	});
	prisma.users.findUnique.mockResolvedValue({ id: 5n, name: 'Budi', email: 'budi@desa.id', role: 'desa', is_active: true });
});

test('pelakuGema: hanya peran internal DPMD, bentuk seperti req.user', () => {
	expect(akun.pelakuGema({ id: 5, role: 'desa' })).toBeNull();
	expect(akun.pelakuGema(null)).toBeNull();
	const p = akun.pelakuGema({ id: 5, name: 'A', role: PERAN_INTERNAL_DPMD[0], desa_id: null });
	expect(p).toMatchObject({ id: '5', role: PERAN_INTERNAL_DPMD[0], mfa: true });
});

test('akunDpmd: nomor ganda = tidak dikenali', async () => {
	kueri.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
	expect(await akun.akunDpmd('628111')).toBeNull();
	kueri.mockResolvedValueOnce([{ id: 1, role: 'desa' }]);
	expect(await akun.akunDpmd('628111')).toEqual({ id: 1, role: 'desa' });
	expect(await akun.akunDpmd('')).toBeNull();
});

test('catatPermintaan: hanya mencatat, tidak mengubah sandi; push ke pengelola saja', async () => {
	const teks = await akun.catatPermintaan({ sistem: 'dpmd', kata: 'budi', nomor: '628111', jid: '628111@c.us' });
	expect(teks).toMatch(/BELUM berubah/);
	expect(kueri.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO wa_ai_permintaan'))).toBe(true);
	expect(prisma.users.update).not.toHaveBeenCalled();
	await new Promise((r) => setImmediate(r));
	expect(push.sendToRoles).toHaveBeenCalledWith([], expect.anything(), { userIds: ['9'] });
});

test('catatPermintaan: sistem/akun kurang, batas harian, FORBASI belum diatur', async () => {
	expect(await akun.catatPermintaan({ sistem: 'x', kata: 'budi', nomor: '1' })).toMatch(/dpmd atau forbasi/);
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: ' ', nomor: '1' })).toMatch(/belum jelas/);
	expect(await akun.catatPermintaan({ sistem: 'forbasi', kata: 'budi', nomor: '1' })).toMatch(/belum bisa/);
	kueri.mockResolvedValueOnce([{ n: 3 }]);
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: 'budi', nomor: '1' })).toMatch(/sudah banyak/);
	expect(kueri.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(false);
});

test('setujui DPMD: sandi default ter-hash, dikirim ke jid peminta, status disetujui', async () => {
	const h = await akun.setujui(1, '5', pengelola, wa);
	expect(h).toEqual({ status: 'disetujui', terkirim: true });
	const data = prisma.users.update.mock.calls[0][0].data;
	expect(await bcrypt.compare(SANDI_DEFAULT, data.password)).toBe(true);
	expect(wa.kirimTeks).toHaveBeenCalledWith('628111@c.us', expect.stringContaining('budi@desa.id'));
	expect(statusAkhir()).toBe('disetujui');
	expect(wa.catat.mock.calls[0][2].alasan).not.toContain(SANDI_DEFAULT);
});

test('setujui: superadmin ditolak, sandi tidak diubah, tidak ada pesan', async () => {
	prisma.users.findUnique.mockResolvedValue({ id: 1n, name: 'Root', email: 'r@x', role: 'superadmin', is_active: true });
	await expect(akun.setujui(1, '1', pengelola, wa)).rejects.toMatchObject({ status: 403 });
	expect(prisma.users.update).not.toHaveBeenCalled();
	expect(wa.kirimTeks).not.toHaveBeenCalled();
	expect(statusAkhir()).toBe('gagal');
});

test('setujui: sudah diproses (klaim gagal) → 409, tanpa perubahan', async () => {
	kueri.mockImplementation(async () => []);
	await expect(akun.setujui(1, '5', pengelola, wa)).rejects.toMatchObject({ status: 409 });
	expect(prisma.users.update).not.toHaveBeenCalled();
});

test('setujui: akun_id wajib angka', async () => {
	await expect(akun.setujui(1, 'x', pengelola, wa)).rejects.toMatchObject({ status: 400 });
	await expect(akun.setujui(1, undefined, pengelola, wa)).rejects.toMatchObject({ status: 400 });
});

test('setujui: WA gagal terkirim → status gagal (boleh disetujui ulang), terkirim false', async () => {
	wa.kirimTeks.mockRejectedValue(new Error('sendText HTTP 500'));
	expect(await akun.setujui(1, '5', pengelola, wa)).toEqual({ status: 'gagal', terkirim: false });
	expect(statusAkhir()).toBe('gagal');
});

test('setujui FORBASI: lewat endpoint bertoken, sandi sementara dikirim ke peminta', async () => {
	process.env.FORBASI_WA_AI_URL = 'http://fb.test:5025/';
	process.env.FORBASI_WA_AI_TOKEN = 'rahasia';
	kueri.mockImplementation(async (sql) => (sql.startsWith('UPDATE') ? [{ ...PERMINTAAN, sistem: 'forbasi' }] : []));
	global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ success: true, data: { username: 'klub1', sandi_sementara: 'Ab3dEf7hJk' } }) }));
	expect(await akun.setujui(1, '42', pengelola, wa)).toEqual({ status: 'disetujui', terkirim: true });
	const [url, opsi] = global.fetch.mock.calls[0];
	expect(url).toBe('http://fb.test:5025/api/integrasi/wa-ai/reset-sandi');
	expect(opsi.headers['x-integrasi-token']).toBe('rahasia');
	expect(JSON.parse(opsi.body)).toEqual({ user_id: 42 });
	expect(wa.kirimTeks.mock.calls[0][1]).toContain('Ab3dEf7hJk');
	expect(prisma.users.update).not.toHaveBeenCalled();
});

test('tolak: status ditolak dan pemberitahuan sopan ke peminta', async () => {
	expect(await akun.tolak(1, pengelola, wa)).toEqual({ status: 'ditolak' });
	expect(statusAkhir()).toBe('ditolak');
	expect(wa.kirimTeks).toHaveBeenCalledWith('628111@c.us', expect.stringMatching(/belum bisa kami proses/));
});
