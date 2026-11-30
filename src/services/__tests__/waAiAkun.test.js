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
	const teks = await akun.catatPermintaan({ sistem: 'dpmd', kata: 'budi', program: 'kecamatan', nomor: '628111', jid: '628111@c.us' });
	expect(teks).toMatch(/BELUM berubah/);
	expect(kueri.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO wa_ai_permintaan'))).toBe(true);
	expect(prisma.users.update).not.toHaveBeenCalled();
	await new Promise((r) => setImmediate(r));
	expect(push.sendToRoles).toHaveBeenCalledWith([], expect.anything(), { userIds: ['9'] });
});

test('catatPermintaan: sistem/akun kurang, batas harian, FORBASI belum diatur', async () => {
	expect(await akun.catatPermintaan({ sistem: 'x', kata: 'budi', nomor: '1' })).toMatch(/dpmd atau forbasi/);
	expect(await akun.catatPermintaan({ sistem: 'forbasi', kata: ' ', nomor: '1' })).toMatch(/belum jelas/);
	expect(await akun.catatPermintaan({ sistem: 'forbasi', kata: 'budi', nomor: '1' })).toMatch(/belum bisa/);
	kueri.mockResolvedValueOnce([{ n: 3 }]);
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: 'budi', program: 'kecamatan', nomor: '1' })).toMatch(/sudah banyak/);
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

// --- Akun tingkat desa → admin desa ---

const desaTiruan = (sql, p) => {
	if (sql.includes('FROM desas d LEFT JOIN kecamatans k ON k.id = d.kecamatan_id WHERE d.id')) return [{ nama: 'Cibinong', kecamatan: 'Cibinong' }];
	if (sql.includes("role = 'admin_desa' AND is_active = TRUE AND desa_id")) return [{ name: 'Admin Cibinong', no_hp: '0812-3456-7890' }];
	return null;
};

test('reset sandi DPMD tanpa program: belum jelas, tidak ada INSERT', async () => {
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: 'budi', nomor: '628111', jid: 'j' })).toMatch(/Program akunnya belum jelas/);
	expect(kueri.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(false);
});

test('reset sandi operator desa (role desa, program bankeu): TIDAK dicatat, diarahkan ke nama & WhatsApp Admin Desa', async () => {
	kueri.mockImplementation(async (sql, p) => {
		const d = desaTiruan(sql, p);
		if (d) return d;
		if (sql.includes('COUNT(*)')) return [{ n: 0 }];
		if (sql.includes('aparatur_desa_id IN')) return [{ role: 'desa', desa_id: 3 }];
		return [];
	});
	const t = await akun.catatPermintaan({ sistem: 'dpmd', kata: '3201xxxx', program: 'bankeu', nomor: '628111', jid: 'j' });
	expect(t).toMatch(/TIDAK dicatat/);
	expect(t).toContain('Admin Cibinong (WhatsApp +6281234567890)');
	expect(t).toContain('Desa Cibinong, Kecamatan Cibinong');
	expect(kueri.mock.calls.some(([sql]) => sql.startsWith('INSERT'))).toBe(false);
});

test('reset sandi DPMD tanpa nama akun tetap dicatat; kandidat dicari juga dari nomor', async () => {
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: '', program: 'kecamatan', nomor: '628111', jid: 'j' })).toMatch(/#7 tercatat/);
	const ins = kueri.mock.calls.find(([sql]) => sql.startsWith('INSERT'));
	expect(ins[1][1]).toBe('(tidak disebut)');
	kueri.mockImplementation(async (sql) => (sql.includes('FROM wa_ai_permintaan') ? [{ ...PERMINTAAN, kata: '(tidak disebut)' }] : [{ id: 5, name: 'Budi', email: 'b@x', role: 'desa', cocok: true }]));
	const k = await akun.kandidat(1);
	expect(k).toEqual([expect.objectContaining({ id: '5', cocok_nomor: true })]);
	const sqlKandidat = kueri.mock.calls.find(([sql]) => sql.includes('ILIKE'));
	expect(sqlKandidat[0]).toMatch(/email ILIKE \? OR [\s\S]* = \?\)/);
});

test('reset sandi Admin Desa sendiri (program admin_desa) dicatat untuk pengelola, memuat program', async () => {
	kueri.mockImplementation(async (sql) => {
		if (sql.includes('COUNT(*)')) return [{ n: 0 }];
		if (sql.includes('aparatur_desa_id IN')) return [{ role: 'admin_desa', desa_id: 3 }];
		if (sql.startsWith('INSERT')) return [{ id: 8 }];
		return [];
	});
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: 'admin cibinong', program: 'admin_desa', nomor: '628111', jid: 'j' })).toMatch(/#8 tercatat/);
	const ins = kueri.mock.calls.find(([sql]) => sql.startsWith('INSERT'));
	expect(ins[1]).toContain('admin_desa');
});

test('reset sandi presensi perangkat desa (role perangkat_desa) dicatat, tidak dialihkan', async () => {
	kueri.mockImplementation(async (sql) => {
		if (sql.includes('COUNT(*)')) return [{ n: 0 }];
		if (sql.includes('aparatur_desa_id IN')) return [{ role: 'perangkat_desa', desa_id: 3 }];
		if (sql.startsWith('INSERT')) return [{ id: 10 }];
		return [];
	});
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: '3201xxxx', program: 'presensi', nomor: '628111', jid: 'j' })).toMatch(/#10 tercatat/);
});

test('daftarPermintaan: program_label dari kode program', async () => {
	kueri.mockImplementation(async () => [{ ...PERMINTAAN, program: 'bumdes' }, { ...PERMINTAAN, program: null }]);
	const d = await akun.daftarPermintaan();
	expect(d[0].program_label).toBe('BUMDes');
	expect(d[1].program_label).toBeNull();
});

test('reset sandi: kata cocok ke akun dari dua desa berbeda → tidak ditebak, tetap dicatat', async () => {
	kueri.mockImplementation(async (sql) => {
		if (sql.includes('COUNT(*)')) return [{ n: 0 }];
		if (sql.includes('aparatur_desa_id IN')) return [{ role: 'desa', desa_id: 3 }, { role: 'desa', desa_id: 4 }];
		if (sql.startsWith('INSERT')) return [{ id: 9 }];
		return [];
	});
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: 'budi', program: 'bankeu', nomor: '628111', jid: 'j' })).toMatch(/#9 tercatat/);
});

test('reset sandi: kata tak ditemukan, nomor pengirim milik operator desa → arahkan ke Admin Desa', async () => {
	kueri.mockImplementation(async (sql, p) => {
		const d = desaTiruan(sql, p);
		if (d) return d;
		if (sql.includes('COUNT(*)')) return [{ n: 0 }];
		if (sql.includes('LIMIT 2') && sql.includes('regexp_replace')) return [{ id: 5, role: 'desa', desa_id: 3 }];
		return [];
	});
	expect(await akun.catatPermintaan({ sistem: 'dpmd', kata: 'saya sendiri', program: 'bankeu', nomor: '628111', jid: 'j' })).toMatch(/TIDAK dicatat[\s\S]*Admin Cibinong/);
});

test('kontakAdminDesa: desa ganda minta kecamatan; desa tunggal beri nama & WA; tanpa nomor → kantor desa', async () => {
	kueri.mockImplementation(async (sql, p) => {
		if (sql.includes('WHERE d.nama ILIKE')) return [{ id: 1, nama: 'Sukamaju', kecamatan: 'A' }, { id: 2, nama: 'Sukamaju', kecamatan: 'B' }];
		return [];
	});
	expect(await akun.kontakAdminDesa({ desa: 'Desa Sukamaju' })).toMatch(/beberapa desa[\s\S]*Kec. A[\s\S]*Kec. B/);

	kueri.mockImplementation(async (sql, p) => desaTiruan(sql, p) || (sql.includes('WHERE d.nama ILIKE') ? [{ id: 3, nama: 'Cibinong', kecamatan: 'Cibinong' }] : []));
	expect(await akun.kontakAdminDesa({ desa: 'cibinong' })).toMatch(/Admin Cibinong \(WhatsApp \+6281234567890\)/);

	kueri.mockImplementation(async (sql) => {
		if (sql.includes('WHERE d.nama ILIKE')) return [{ id: 3, nama: 'Cibinong', kecamatan: 'Cibinong' }];
		if (sql.includes('WHERE d.id')) return [{ nama: 'Cibinong', kecamatan: 'Cibinong' }];
		if (sql.includes("role = 'admin_desa'")) return [{ name: 'Admin', no_hp: null }];
		return [];
	});
	expect(await akun.kontakAdminDesa({ desa: 'cibinong' })).toMatch(/belum punya nomor WhatsApp Admin Desa/);
	expect(await akun.kontakAdminDesa({ desa: 'x' })).toMatch(/belum jelas/);
});

// --- Data wilayah untuk akun desa / kecamatan ---

jest.mock('../gemaKamus.service', () => ({
	muatKamus: jest.fn(async () => ({
		kecamatan: [{ id: 1n, nama: 'Cibinong' }, { id: 2n, nama: 'Ciawi' }],
		desa: [
			{ id: 10n, nama: 'Pakansari', kecamatan: 'Cibinong', kecamatan_id: 1n },
			{ id: 11n, nama: 'Sukamaju', kecamatan: 'Cibinong', kecamatan_id: 1n },
			{ id: 12n, nama: 'Sukamaju', kecamatan: 'Ciawi', kecamatan_id: 2n },
		],
	})),
}));
jest.mock('../gemaMesin.service', () => ({ analisis: jest.fn(), cariJawaban: jest.fn() }));
const mesin = require('../gemaMesin.service');
const dasarA = (lain = {}) => ({ teks: 'x', desa: null, kecamatan: null, desaKembar: null, nilai: null, jabatan: null, topik: null, mintaAktif: false, mintaBadanHukum: false, ...lain });

test('wilayahAkun: desa & kecamatan dari kamus; peran lain / desa tak dikenal → null', async () => {
	expect((await akun.wilayahAkun({ role: 'desa', desa_id: 10 })).desa.nama).toBe('Pakansari');
	expect((await akun.wilayahAkun({ role: 'desa', desa_id: 10 })).kecamatan.nama).toBe('Cibinong');
	expect((await akun.wilayahAkun({ role: 'kecamatan', kecamatan_id: 2 })).kecamatan.nama).toBe('Ciawi');
	expect(await akun.wilayahAkun({ role: 'desa', desa_id: 999 })).toBeNull();
	expect(await akun.wilayahAkun({ role: 'perangkat_desa', desa_id: 10 })).toBeNull();
	expect(await akun.wilayahAkun(null)).toBeNull();
});

test('tanyaWilayah desa: menyebut desa lain → ditolak terus terang; tanpa menyebut → desa sendiri', async () => {
	const w = await akun.wilayahAkun({ role: 'desa', desa_id: 10 });
	mesin.cariJawaban.mockClear();
	mesin.analisis.mockResolvedValue(dasarA({ topik: 'bankeu', desa: { id: 12n, nama: 'Sukamaju', kecamatan_id: 2n } }));
	expect(await akun.tanyaWilayah('status bankeu desa sukamaju', w)).toMatch(/hanya bisa melihat data Desa Pakansari/);
	mesin.analisis.mockResolvedValue(dasarA({ topik: 'bankeu', kecamatan: { id: 2n, nama: 'Ciawi' } }));
	expect(await akun.tanyaWilayah('bankeu ciawi', w)).toMatch(/hanya bisa melihat/);
	expect(mesin.cariJawaban).not.toHaveBeenCalled();
	mesin.analisis.mockResolvedValue(dasarA({ topik: 'bankeu', kecamatan: { id: 1n, nama: 'Cibinong' } }));
	mesin.cariJawaban.mockResolvedValue({ maksud: 'daftar-bankeu', kalimat: 'Ada 2 usulan.', kolom: [{ kunci: 'status', label: 'Status' }], baris: [{ status: 'diverifikasi' }], total: 2 });
	const t = await akun.tanyaWilayah('status bankeu desa sukamaju', w);
	const a = mesin.cariJawaban.mock.calls.at(-1)[0];
	expect(a.desa.nama).toBe('Pakansari');
	expect(a.kecamatan.nama).toBe('Cibinong');
	expect(mesin.cariJawaban.mock.calls.at(-1)[1]).toBeNull();
	expect(t).toContain('Ada 2 usulan.');
	expect(t).toContain('Status: diverifikasi');
});

test('tanyaWilayah desa: penyaring nilai/jabatan di topik desa dipaksa jadi rapor desa sendiri', async () => {
	const w = await akun.wilayahAkun({ role: 'desa', desa_id: 10 });
	mesin.analisis.mockResolvedValue(dasarA({ topik: 'desa', nilai: { kolom: 'status_desa', nilai: 'Maju' } }));
	mesin.cariJawaban.mockResolvedValue({ maksud: 'rapor-desa', kalimat: 'Desa Pakansari.', rincian: [{ label: 'Status desa', nilai: 'Maju' }] });
	expect(await akun.tanyaWilayah('desa maju mana saja', w)).toContain('Status desa: Maju');
	expect(mesin.cariJawaban.mock.calls.at(-1)[0]).toMatchObject({ topik: null, nilai: null, desa: expect.objectContaining({ nama: 'Pakansari' }) });
});

test('tanyaWilayah: akun pegawai ditutup, pencarian menyeluruh tidak dibocorkan', async () => {
	const w = await akun.wilayahAkun({ role: 'desa', desa_id: 10 });
	mesin.analisis.mockResolvedValue(dasarA({ topik: 'akun-pegawai' }));
	mesin.cariJawaban.mockClear();
	expect(await akun.tanyaWilayah('reset sandi pegawai budi', w)).toMatch(/tidak tersedia/);
	expect(mesin.cariJawaban).not.toHaveBeenCalled();
	mesin.analisis.mockResolvedValue(dasarA());
	mesin.cariJawaban.mockResolvedValue({ maksud: 'pencarian-menyeluruh', kalimat: 'Rahasia se-kabupaten', total: 9 });
	const t = await akun.tanyaWilayah('apa saja', w);
	expect(t).toMatch(/Belum ada data/);
	expect(t).not.toContain('Rahasia');
});

test('tanyaWilayah kecamatan: desa di luar kecamatan ditolak; desa kembar diselesaikan oleh kecamatan sendiri', async () => {
	const w = await akun.wilayahAkun({ role: 'kecamatan', kecamatan_id: 1 });
	mesin.cariJawaban.mockClear();
	mesin.analisis.mockResolvedValue(dasarA({ topik: 'bumdes', desa: { id: 12n, nama: 'Sukamaju', kecamatan_id: 2n } }));
	expect(await akun.tanyaWilayah('bumdes sukamaju ciawi', w)).toMatch(/hanya bisa melihat data desa-desa di Kecamatan Cibinong/);
	expect(mesin.cariJawaban).not.toHaveBeenCalled();

	mesin.analisis.mockResolvedValue(dasarA({ topik: 'bumdes', desaKembar: [{ id: 11n, nama: 'Sukamaju', kecamatan_id: 1n }, { id: 12n, nama: 'Sukamaju', kecamatan_id: 2n }] }));
	mesin.cariJawaban.mockResolvedValue({ maksud: 'daftar-bumdes', kalimat: 'BUMDes Sukamaju.' });
	await akun.tanyaWilayah('bumdes sukamaju', w);
	const a = mesin.cariJawaban.mock.calls.at(-1)[0];
	expect(String(a.desa.id)).toBe('11');
	expect(a.desaKembar).toBeNull();
	expect(a.kecamatan.nama).toBe('Cibinong');
});

test('jalur cepat: hanya pertanyaan data yang jelas', () => {
	for (const t of ['status bankeu desa kami?', 'Assalamualaikum pak, posisi bankeu sampai mana', 'LPJ kami sudah diverifikasi belum', 'berapa jumlah posyandu', 'mohon info penyaluran dana desa'])
		expect([t, akun.cocokCepat(t)]).toEqual([t, true]);
	for (const t of ['laporan bankeu sudah kami kirim', 'lupa password akun bankeu?', 'kenapa gak bisa upload LPJ?', 'gimana caranya upload proposal?', 'x'.repeat(201), ''])
		expect([t, akun.cocokCepat(t)]).toEqual([t, false]);
});

test('teksChat: kolom wilayah sendiri disembunyikan, rincian & sisa baris ditulis', () => {
	const h = {
		kalimat: 'Ada 3 usulan Bantuan Keuangan di Desa Pakansari tahun anggaran 2027.',
		kolom: [{ kunci: 'judul' }, { kunci: 'desa' }, { kunci: 'kecamatan' }, { kunci: 'anggaran' }, { kunci: 'status' }],
		baris: [{ judul: 'Jalan desa', desa: 'Pakansari', kecamatan: 'Cibinong', anggaran: 'Rp 100', status: 'Di kecamatan, sedang diperiksa' }],
		total: 3,
		rincian: [{ label: 'Di kecamatan', nilai: '1 usulan' }],
	};
	const t = akun.teksChat(h, { desa: { nama: 'Pakansari' } });
	expect(t).toContain('• Jalan desa — Rp 100 — Di kecamatan, sedang diperiksa');
	expect(t).not.toContain('Cibinong');
	expect(t).toContain('• Di kecamatan: 1 usulan');
	expect(t).toContain('…dan 2 lainnya');
	expect(t).toMatch(/dijawab otomatis/);
});

jest.mock('../helpdesk.service', () => ({ faqUntuk: jest.fn() }));

test('panduanAplikasi: FAQ helpdesk apa adanya + tautan; tidak cocok = larangan mengarang', async () => {
	const Helpdesk = require('../helpdesk.service');
	akun._aturAlur([]); // hanya FAQ di tes ini
	Helpdesk.faqUntuk.mockResolvedValue([
		{ id: 1, category_id: 1, question: 'Bagaimana cara mengunggah LPJ Bantuan Keuangan?', answer: '1. Buka menu Bankeu > LPJ.\n2. Isi link video.\n3. Unggah PDF.', keywords: 'upload lpj, unggah lpj', action_url: '/desa/bankeu/lpj', hits: 3 },
		{ id: 2, category_id: 2, question: 'Cara menambah aparatur desa', answer: 'Menu Aparatur > Tambah.', keywords: 'tambah aparatur', action_url: null, hits: 1 },
	]);
	const t = await akun.panduanAplikasi('gimana cara upload lpj bankeu?', true);
	expect(Helpdesk.faqUntuk).toHaveBeenCalledWith(true);
	expect(t).toMatch(/^Kandidat panduan .*HANYA yang benar-benar menjawab/);
	expect(t).toContain('Panduan (FAQ helpdesk): Bagaimana cara mengunggah LPJ');
	expect(t).toContain('2. Isi link video.');
	expect(t).toContain('Tautan: https://dpmd.bogorkab.go.id/desa/bankeu/lpj');
	expect(t).not.toContain('aparatur');
	expect(await akun.panduanAplikasi('harga cabai hari ini', false)).toMatch(/Jangan mengarang langkah/);
});

jest.mock('../astadesaDb.service', () => ({ aktif: jest.fn(() => true), rekapWilayah: jest.fn(), kuesionerBaru: jest.fn(), petugasDesa: jest.fn() }));

describe('tanyaAsta (ASTA DESA)', () => {
	const asta = require('../astadesaDb.service');
	beforeEach(() => {
		akun._resetAsta();
		asta.rekapWilayah.mockReset();
		asta.rekapWilayah.mockResolvedValue([
			{ kecamatan: 'CIBINONG', desa: 'Ds. Sukamaju 1', keluarga: 120, jiwa: 400, pekan: 10, terakhir: '2026-11-28', status: { pending_desa: 20, terverifikasi: 100 } },
			{ kecamatan: 'Cibinong', desa: 'Pakansari', keluarga: 300, jiwa: 1000, pekan: 0, terakhir: '2026-11-20', status: {} },
			{ kecamatan: 'Jonggol', desa: 'Sukamaju I', keluarga: 50, jiwa: 170, pekan: 5, terakhir: '2026-11-27', status: {} },
		]);
	});

	test('normWil menyamakan tulisan bebas', () => {
		expect(akun.normWil('Ds. Sukamaju 1')).toBe(akun.normWil('sukamaju satu'));
		expect(akun.normWil('Kec. Cibinong')).toBe(akun.normWil('CIBINONG'));
	});

	test('pegawai DPMD: desa kembar ditanya balik, desa+kecamatan dirinci, kecamatan & kabupaten direkap', async () => {
		expect(await akun.tanyaAsta({ desa: 'Sukamaju I' }, {})).toMatch(/Ada beberapa Desa .*Kecamatan CIBINONG.*Kecamatan Jonggol/);
		const d = await akun.tanyaAsta({ desa: 'sukamaju 1', kecamatan: 'cibinong' }, {});
		expect(akun.normWil('Ds. Pamagarsari')).toBe(akun.normWil('Pamegarsari')); // ejaan ASTA ≠ DPMD
		expect(akun.normWil('Ds. Cibadak')).not.toBe(akun.normWil('Cibodas'));
		expect(d).toContain('Desa Sukamaju 1, Kecamatan CIBINONG: 120 keluarga, 400 jiwa; 10 keluarga didata 7 hari terakhir; pendataan terakhir 2026-11-28; status data: pending_desa 20, terverifikasi 100');
		const k = await akun.tanyaAsta({ kecamatan: 'Cibinong' }, {});
		expect(k).toContain('Kecamatan CIBINONG (2 desa): 420 keluarga, 1.400 jiwa');
		expect(k.indexOf('Pakansari')).toBeLessThan(k.indexOf('Sukamaju')); // urut keluarga terbanyak
		const kab = await akun.tanyaAsta({}, {});
		expect(kab).toContain('Se-Kabupaten Bogor: 470 keluarga, 1.570 jiwa');
		expect(kab).toContain('Jonggol 50 KK/170 jiwa');
		expect(asta.rekapWilayah).toHaveBeenCalledTimes(1); // satu hitungan dipakai bersama (cache)
	});

	test('akun desa dipaksa ke desanya; wilayah lain ditolak jujur', async () => {
		const cak = { kecamatan: 'Cibinong', desa: 'Pakansari' };
		expect(await akun.tanyaAsta({}, cak)).toContain('Desa Pakansari, Kecamatan Cibinong: 300 keluarga');
		expect(await akun.tanyaAsta({ desa: 'Sukamaju 1' }, cak)).toMatch(/hanya bisa melihat data ASTA DESA Desa Pakansari/);
		expect(await akun.tanyaAsta({ kecamatan: 'Jonggol' }, { kecamatan: 'Cibinong' })).toMatch(/hanya bisa melihat/);
	});

	test('wilayah tanpa data dan DB belum tersambung: tanpa angka karangan', async () => {
		expect(await akun.tanyaAsta({ desa: 'Antah' }, {})).toMatch(/Belum ada data ASTA DESA untuk Desa Antah.*Jangan menebak/);
		asta.aktif.mockReturnValueOnce(false);
		expect(await akun.tanyaAsta({}, {})).toMatch(/belum tersambung/);
	});
});

describe('cekAsta (pemeriksaan server & data ASTA DESA)', () => {
	const asta = require('../astadesaDb.service');
	const fetchAsli = global.fetch;
	beforeEach(() => {
		akun._resetAsta();
		asta.rekapWilayah.mockReset();
		asta.rekapWilayah.mockResolvedValue([
			{ kecamatan: 'CIBINONG', desa: 'Ds. Sukamaju 1', keluarga: 120, jiwa: 400, pekan: 10, terakhir: '2026-11-28', status: {} },
			{ kecamatan: 'Jonggol', desa: 'Sukamaju I', keluarga: 50, jiwa: 170, pekan: 5, terakhir: '2026-11-27', status: {} },
		]);
		asta.kuesionerBaru.mockReset().mockResolvedValue(1234);
		asta.petugasDesa.mockReset();
		global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
	});
	afterAll(() => { global.fetch = fetchAsli; });

	test('tanpa desa: status server + kuesioner baru; server mati dilaporkan', async () => {
		const t = await akun.cekAsta({});
		expect(t).toMatch(/Server ASTA DESA: normal, merespons dalam \d+ ms/);
		expect(t).toContain('1.234 kuesioner baru tersimpan');
		expect(asta.petugasDesa).not.toHaveBeenCalled();
		global.fetch.mockRejectedValue(new Error('timeout'));
		expect(await akun.cekAsta({})).toContain('tidak merespons');
	});

	test('desa + petugas cocok: angka per petugas dengan ejaan mentah rekap', async () => {
		asta.petugasDesa.mockResolvedValue([{ nama: 'Budi Enum', total: 40, menunggu: 5, revisi: 3, terverifikasi: 32, tanpa_foto: 7, terakhir: '28/11 09.15', draf: 2, draf_terakhir: '28/11 08.00' }]);
		const t = await akun.cekAsta({ desa: 'sukamaju 1', kecamatan: 'cibinong', petugas: ' Budi ' });
		expect(asta.petugasDesa).toHaveBeenCalledWith('CIBINONG', 'Ds. Sukamaju 1', 'Budi');
		expect(t).toContain('Budi Enum: 40 kuesioner');
		expect(t).toContain('7 tanpa foto rumah');
		expect(t).toContain('WIB');
		expect(t).toContain('Cara membaca:');
	});

	test('petugas tak cocok dan desa kembar', async () => {
		asta.petugasDesa.mockResolvedValue([]);
		expect(await akun.cekAsta({ desa: 'Sukamaju 1', kecamatan: 'Cibinong', petugas: 'Zzz' })).toContain('Tidak ada petugas bernama');
		asta.petugasDesa.mockClear();
		expect(await akun.cekAsta({ desa: 'Sukamaju I' })).toMatch(/Ada beberapa Desa/);
		expect(asta.petugasDesa).not.toHaveBeenCalled();
	});
});

test('uraiAlur + panduanAplikasi: dokumen alur per aplikasi, komentar sumber dibuang, FAQ DPMD tidak ikut ke FORBASI', async () => {
	const md = [
		'# FORBASI', '',
		'## Mendaftar KTA anggota',
		'Kata kunci: kta, kartu tanda anggota, daftar kta, bikin kta',
		'Untuk: anggota/klub',
		'1. Masuk ke akun.', '2. Pilih menu KTA > Ajukan.', '<!-- sumber: backend/routes/kta.js -->', '',
		'## Lupa sandi',
		'Kata kunci: lupa sandi, password',
		'Untuk: semua',
		'Klik "Lupa kata sandi" di halaman masuk.',
	].join('\n');
	const bagian = akun.uraiAlur(md, 'forbasi');
	expect(bagian).toHaveLength(2);
	expect(bagian[0]).toMatchObject({ aplikasi: 'forbasi', question: 'Mendaftar KTA anggota', keywords: 'kta, kartu tanda anggota, daftar kta, bikin kta', untuk: 'anggota/klub' });
	expect(bagian[0].answer).toBe('1. Masuk ke akun.\n2. Pilih menu KTA > Ajukan.');

	const Helpdesk = require('../helpdesk.service');
	Helpdesk.faqUntuk.mockClear();
	akun._aturAlur(bagian);
	const t = await akun.panduanAplikasi('gimana cara daftar kta?', false, 'forbasi');
	expect(t).toMatch(/^Kandidat panduan FORBASI/);
	expect(t).toContain('Panduan (alur aplikasi, untuk anggota/klub): Mendaftar KTA anggota\n1. Masuk ke akun.');
	expect(t).not.toContain('sumber:');
	expect(Helpdesk.faqUntuk).not.toHaveBeenCalled(); // FAQ helpdesk hanya untuk DPMD
	expect(await akun.panduanAplikasi('cara daftar kta', false, 'astadesa')).toMatch(/Tidak ada panduan yang cocok/);
	akun._aturAlur(null);
});

test('uraiAlur membaca Tautan; panduanAplikasi menyusun tautan lengkap per aplikasi', async () => {
	const md = ['## Ajukan KTA', 'Kata kunci: kta, ajukan kta', 'Untuk: anggota', 'Tautan: /kta/ajukan', 'Pilih menu KTA > Ajukan.'].join('\n');
	const bagian = akun.uraiAlur(md, 'forbasi');
	expect(bagian[0].action_url).toBe('/kta/ajukan');
	expect(bagian[0].answer).toBe('Pilih menu KTA > Ajukan.');
	akun._aturAlur(bagian);
	expect(await akun.panduanAplikasi('cara ajukan kta', false, 'forbasi')).toContain('Tautan: https://forbasi.or.id/kta/ajukan');
	akun._aturAlur(null);
});

test('catatTakTerjawab: tanpa chatId tidak menyentuh DB; dengan chatId aplikasi dinormalkan', async () => {
	jalankan.mockClear();
	await akun.catatTakTerjawab({ aplikasi: 'dpmd', pertanyaan: 'cara x', chatId: null });
	expect(jalankan).not.toHaveBeenCalled();
	await akun.catatTakTerjawab({ aplikasi: 'xyz', pertanyaan: ' cara x ', chatId: '628@c.us', nama: 'Budi' });
	expect(jalankan).toHaveBeenCalledTimes(1);
	expect(jalankan.mock.calls[0][0]).toContain('wa_ai_tak_terjawab');
	expect(jalankan.mock.calls[0][1].slice(0, 4)).toEqual(['dpmd', 'cara x', '628@c.us', 'Budi']);
});

test('selesaiTakTerjawab menolak ID tidak valid', async () => {
	await expect(akun.selesaiTakTerjawab('abc')).rejects.toMatchObject({ status: 400 });
});
