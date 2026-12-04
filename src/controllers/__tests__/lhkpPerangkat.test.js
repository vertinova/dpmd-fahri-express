/**
 * LHKP perangkat desa: validasi isian kegiatan (foto bukti wajib), kirim tanpa kegiatan,
 * dan batas peran. Alur SQL diuji e2e di PostgreSQL.
 */
const mockKueri = jest.fn();
jest.mock('../../config/sqlMentah', () => ({
  kueri: (...a) => mockKueri(...a),
  jalankan: jest.fn(async () => 0),
  galatUnik: () => false,
  BatalTrx: class extends Error {},
}));
jest.mock('../../config/prisma', () => ({ users: { findUnique: jest.fn(async () => null) } }));
jest.mock('../../services/pushNotificationService', () => ({}));
jest.mock('../../services/attendanceAward.service', () => ({}));
jest.mock('../../services/holidayCache.service', () => ({ getHolidayReason: () => null }));
jest.mock('../../services/duaLangkah.service', () => ({}));
jest.mock('../../middlewares/auth', () => ({ invalidateRoleCache: jest.fn() }));

const lhkp = require('../lhkpPerangkat.controller');

const panggil = async (fungsi, req) => {
  const res = { statusCode: 200 };
  res.status = (k) => { res.statusCode = k; return res; };
  res.json = (b) => { res.body = b; return res; };
  await lhkp[fungsi]({ user: { id: 7, desa_id: 3 }, params: {}, query: {}, body: {}, ...req }, res);
  return res;
};
const PNG = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')}`;
const sah = { tanggal: '2026-12-02', uraian: 'Melayani warga', foto: PNG };

beforeEach(() => {
  mockKueri.mockReset();
  jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00.000Z'), doNotFake: ['nextTick', 'setImmediate'] });
});
afterEach(() => jest.useRealTimers());

test.each([
  ['tanggal masa depan', { tanggal: '2026-12-05' }, /masa depan/],
  ['tanggal tidak sah', { tanggal: '2026-02-30' }, /Tanggal tidak sah/],
  ['uraian kosong', { uraian: '  ' }, /Uraian kegiatan wajib/],
  ['volume negatif', { volume: -1 }, /Volume/],
  ['foto tidak ada', { foto: undefined }, /Foto bukti kegiatan wajib/],
])('tambahKegiatan menolak %s', async (_n, ubah, pesan) => {
  const r = await panggil('tambahKegiatan', { body: { ...sah, ...ubah } });
  expect(r.statusCode).toBe(422);
  expect(r.body.message).toMatch(pesan);
  expect(mockKueri).not.toHaveBeenCalled();
});

test('tambahKegiatan menolak foto PDF dan isi yang bukan gambar', async () => {
  for (const foto of ['data:application/pdf;base64,JVBERi0x', `data:image/png;base64,${Buffer.from('bukan gambar').toString('base64')}`]) {
    mockKueri.mockResolvedValueOnce([{ id: 1, status: 'draft' }]); // upsert laporan
    const r = await panggil('tambahKegiatan', { body: { ...sah, foto } });
    expect(r.statusCode).toBe(422);
    expect(r.body.message).toMatch(/Foto bukti harus berupa gambar|tidak sesuai jenisnya/);
  }
});

test('kirimLhkp tanpa kegiatan ditolak', async () => {
  mockKueri.mockResolvedValueOnce([{ jumlah: 0 }]);
  const r = await panggil('kirimLhkp', { body: { tahun: 2026, bulan: 12 } });
  expect(r.statusCode).toBe(422);
  expect(r.body.message).toMatch(/minimal satu kegiatan/);
});

test('putuskanAdmin oleh non-operator 403; tolak tanpa catatan 422', async () => {
  const params = { id: '5' };
  expect((await panggil('putuskanAdmin', { params, body: { keputusan: 'setujui' } })).statusCode).toBe(403);
  const r = await panggil('putuskanAdmin', { operatorDesa: true, params, body: { keputusan: 'tolak' } });
  expect(r.statusCode).toBe(422);
  expect(r.body.message).toMatch(/Alasan penolakan wajib/);
});

test('teruskanAdmin oleh non-operator 403', async () => {
  expect((await panggil('teruskanAdmin', { body: { tahun: 2026, bulan: 12 } })).statusCode).toBe(403);
});
