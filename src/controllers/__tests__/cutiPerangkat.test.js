/**
 * Pengajuan cuti perangkat desa: validasi rentang, hitungan hari kerja (tanpa
 * Sabtu, Minggu, tanggal merah), dan cuti instan lewat /izin ditolak.
 * Alur SQL (persetujuan, cakupan desa, klaim atomik) diuji e2e di PostgreSQL.
 */
const mockKueri = jest.fn();
jest.mock('../../config/sqlMentah', () => ({
  kueri: (...a) => mockKueri(...a),
  jalankan: jest.fn(),
  galatUnik: () => false,
  BatalTrx: class extends Error {},
}));
jest.mock('../../config/prisma', () => ({ users: { findUnique: jest.fn(async () => null) } }));
jest.mock('../../services/pushNotificationService', () => ({}));
jest.mock('../../services/attendanceAward.service', () => ({}));
jest.mock('../../services/holidayCache.service', () => ({ getHolidayReason: (ymd) => (ymd === '2026-12-16' ? 'Libur uji' : null) }));
jest.mock('../../services/duaLangkah.service', () => ({}));
jest.mock('../../middlewares/auth', () => ({ invalidateRoleCache: jest.fn() }));

const absensi = require('../absensi.controller');

const panggil = async (fungsi, body) => {
  const res = { statusCode: 200 };
  res.status = (k) => { res.statusCode = k; return res; };
  res.json = (b) => { res.body = b; return res; };
  await absensi[fungsi]({ user: { id: 7 }, kelompokAbsensi: 'perangkat_desa', body }, res);
  return res;
};
const ajukan = (tanggal_mulai, tanggal_selesai, alasan = 'Acara keluarga') => panggil('ajukanCuti', { tanggal_mulai, tanggal_selesai, alasan });

beforeEach(() => {
  mockKueri.mockReset();
  jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00.000Z'), doNotFake: ['nextTick', 'setImmediate'] });
});
afterEach(() => jest.useRealTimers());

test.each([
  ['2026-12-01', '2026-12-02', 'Acara', /sudah lewat/],
  ['2026-02-30', '2026-12-20', 'Acara', /wajib diisi dengan benar/],
  ['2026-12-14', '2026-12-18', '  ', /Alasan cuti wajib/],
  ['2026-12-18', '2026-12-14', 'Acara', /tidak boleh sebelum/],
  ['2026-12-14', '2027-04-01', 'Acara', /maksimal 92 hari/],
  ['2026-12-19', '2026-12-20', 'Acara', /tidak berisi hari kerja/],
])('menolak %s s.d. %s', async (mulai, selesai, alasan, pesan) => {
  const r = await ajukan(mulai, selesai, alasan);
  expect(r.statusCode).toBe(400);
  expect(r.body.message).toMatch(pesan);
  expect(mockKueri).not.toHaveBeenCalled();
});

test('pengajuan sah tersimpan menunggu; hari kerja melewati akhir pekan dan tanggal merah', async () => {
  const baris = { id: 1, user_id: 7, tanggal_mulai: '2026-12-14', tanggal_selesai: '2026-12-20', status: 'menunggu' };
  mockKueri
    .mockResolvedValueOnce([]) // cek tumpang tindih
    .mockResolvedValueOnce([{ id: 1 }]) // INSERT
    .mockResolvedValueOnce([baris]); // baca ulang
  const r = await ajukan('2026-12-14', '2026-12-20');
  expect(r.statusCode).toBe(201);
  expect(r.body.data.hari_kerja).toBe(4); // 14, 15, 17, 18
  expect(mockKueri.mock.calls[1][1]).toEqual(['7', '2026-12-14', '2026-12-20', 'Acara keluarga', null]);
});

test('rentang bertumpuk dengan pengajuan aktif ditolak', async () => {
  mockKueri.mockResolvedValueOnce([{ tanggal_mulai: '2026-12-15', tanggal_selesai: '2026-12-17', status: 'disetujui' }]);
  const r = await ajukan('2026-12-14', '2026-12-18');
  expect(r.statusCode).toBe(400);
  expect(r.body.message).toMatch(/bertumpuk .* sudah disetujui/);
});

test('cuti instan lewat /izin ditolak untuk perangkat desa', async () => {
  const r = await panggil('submitIzin', { tanggal: '2026-12-04', status: 'cuti' });
  expect(r.statusCode).toBe(400);
  expect(r.body.message).toMatch(/rentang tanggal/);
});
