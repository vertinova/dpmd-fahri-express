/**
 * Kelola akun perangkat desa (Pemdes): daftar berangkat dari aparatur yang
 * berhak login, reset per bagian, dan nonaktifkan langsung memutus token.
 */

const mockPrisma = {
  aparatur_desa: { findMany: jest.fn() },
  user_totp: { findMany: jest.fn() },
  users: { findUnique: jest.fn(), update: jest.fn() },
};
jest.mock('../../config/prisma', () => mockPrisma);
jest.mock('../../utils/activityLogger', () => ({
  log: jest.fn(() => Promise.resolve()), getIpFromRequest: jest.fn(), getUserAgentFromRequest: jest.fn(),
}));
const mockReset2fa = jest.fn();
jest.mock('../../services/duaLangkah.service', () => ({ reset: (...a) => mockReset2fa(...a) }));
const mockInvalidate = jest.fn();
jest.mock('../../middlewares/auth', () => ({ invalidateRoleCache: (...a) => mockInvalidate(...a) }));

const bcrypt = require('bcryptjs');
const ctl = require('../akunPerangkat.controller');
const { SANDI_DEFAULT_PERANGKAT } = require('../../config/sandiDefault');

const panggil = async (fn, req) => {
  const res = { statusCode: 200, body: null };
  res.status = (k) => ((res.statusCode = k), res);
  res.json = (b) => ((res.body = b), res);
  await fn({ user: { id: 1n, name: 'Staf Pemdes', role: 'kepala_bidang' }, query: {}, params: {}, body: {}, ...req }, res);
  return res;
};

const desa = { id: 5n, nama: 'Cibodas', kecamatans: { id: 2n, nama: 'Rumpin' } };
const baris = (id, users) => ({ id, nama_lengkap: `Nama ${id}`, jabatan: 'Kaur', nipd: '123', desas: desa, users });

beforeEach(() => jest.clearAllMocks());

describe('daftar', () => {
  it('tanpa cakupan wilayah atau kata kunci: hanya yang sudah punya akun', async () => {
    mockPrisma.aparatur_desa.findMany.mockResolvedValue([baris(1n, { id: 9n, is_active: true, device_id: 'hp' })]);
    mockPrisma.user_totp.findMany.mockResolvedValue([]);
    const res = await panggil(ctl.daftar, { query: { q: 'ab' } });
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.aparatur_desa.findMany.mock.calls[0][0].where.users).toEqual({ isNot: null });
    expect(res.body.data).toHaveLength(1);
  });

  it('dengan kecamatan: yang belum aktivasi ikut tampil', async () => {
    mockPrisma.aparatur_desa.findMany.mockResolvedValue([]);
    await panggil(ctl.daftar, { query: { kecamatan_id: '2' } });
    expect(mockPrisma.aparatur_desa.findMany.mock.calls[0][0].where.users).toBeUndefined();
  });

  it('menandai belum aktivasi, belum 2FA, aktif, dan nonaktif', async () => {
    mockPrisma.aparatur_desa.findMany.mockResolvedValue([
      baris('a', null),
      baris('b', { id: 10n, is_active: true, device_id: null }),
      baris('c', { id: 11n, is_active: true, device_id: 'hp' }),
      baris('d', { id: 12n, is_active: false, device_id: null }),
    ]);
    mockPrisma.user_totp.findMany.mockResolvedValue([{ user_id: 11n }, { user_id: 12n }]);

    const res = await panggil(ctl.daftar, { query: { kecamatan_id: '2' } });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.map((r) => r.status)).toEqual(['belum_aktivasi', 'belum_2fa', 'aktif', 'nonaktif']);
    expect(res.body.ringkasan).toEqual({ total: 4, belum_aktivasi: 1, belum_2fa: 1, aktif: 1, nonaktif: 1 });
    expect(res.body.data[2].akun).toMatchObject({ id: '11', hp_terdaftar: true, dua_langkah_aktif: true });
    // Hanya aparatur yang berhak login NIPD, terbatas kecamatan.
    const where = mockPrisma.aparatur_desa.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ status: 'Aktif', status_verifikasi: 'terverifikasi', desas: { kecamatan_id: 2n } });
  });
});

describe('reset', () => {
  it('menolak bagian yang tidak dikenal', async () => {
    const res = await panggil(ctl.reset, { params: { userId: '10' }, body: { bagian: ['sandi', 'email'] } });
    expect(res.statusCode).toBe(400);
    expect(mockPrisma.users.update).not.toHaveBeenCalled();
  });

  it('menolak akun yang bukan perangkat desa', async () => {
    mockPrisma.users.findUnique.mockResolvedValue({ id: 10n, role: 'desa' });
    const res = await panggil(ctl.reset, { params: { userId: '10' }, body: { bagian: ['sandi'] } });
    expect(res.statusCode).toBe(404);
    expect(mockPrisma.users.update).not.toHaveBeenCalled();
  });

  it('reset sandi saja: HP dan 2FA tidak disentuh', async () => {
    mockPrisma.users.findUnique.mockResolvedValue({ id: 10n, name: 'Budi', email: 'x', role: 'perangkat_desa' });
    const res = await panggil(ctl.reset, { params: { userId: '10' }, body: { bagian: ['sandi'] } });
    expect(res.statusCode).toBe(200);
    const data = mockPrisma.users.update.mock.calls[0][0].data;
    expect(await bcrypt.compare(SANDI_DEFAULT_PERANGKAT, data.password)).toBe(true);
    expect('device_id' in data).toBe(false);
    expect(mockReset2fa).not.toHaveBeenCalled();
  });

  it('reset HP + 2FA tanpa mengubah sandi', async () => {
    mockPrisma.users.findUnique.mockResolvedValue({ id: 10n, name: 'Budi', email: 'x', role: 'perangkat_desa' });
    await panggil(ctl.reset, { params: { userId: '10' }, body: { bagian: ['hp', '2fa'] } });
    const data = mockPrisma.users.update.mock.calls[0][0].data;
    expect(data.device_id).toBeNull();
    expect('password' in data).toBe(false);
    expect(mockReset2fa).toHaveBeenCalledWith(10n);
  });
});

describe('ubahStatus', () => {
  it('menonaktifkan dan langsung membuang cache peran', async () => {
    mockPrisma.users.findUnique.mockResolvedValue({ id: 10n, name: 'Budi', email: 'x', role: 'perangkat_desa' });
    const res = await panggil(ctl.ubahStatus, { params: { userId: '10' }, body: { is_active: false } });
    expect(res.statusCode).toBe(200);
    expect(mockPrisma.users.update.mock.calls[0][0].data.is_active).toBe(false);
    expect(mockInvalidate).toHaveBeenCalledWith(10n);
  });

  it('menolak is_active bukan boolean', async () => {
    const res = await panggil(ctl.ubahStatus, { params: { userId: '10' }, body: { is_active: 'false' } });
    expect(res.statusCode).toBe(400);
  });
});
