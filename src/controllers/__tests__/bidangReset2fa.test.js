/**
 * Staf bidang mereset 2FA operator desa: hanya untuk akun yang memegang fitur
 * INTI bidangnya. Izin lintas bidang 'pesan' saja tidak cukup.
 */

const mockPrisma = { users: { findUnique: jest.fn() } };
jest.mock('../../config/prisma', () => mockPrisma);
jest.mock('../../utils/activityLogger', () => ({
  log: jest.fn(() => Promise.resolve()), getIpFromRequest: jest.fn(), getUserAgentFromRequest: jest.fn(),
}));
const mockReset2fa = jest.fn();
jest.mock('../../services/duaLangkah.service', () => ({ reset: (...a) => mockReset2fa(...a) }));

const ctl = require('../bidangAkunDesa.controller');

const panggil = async (izin) => {
  mockPrisma.users.findUnique.mockResolvedValue({
    id: 9n, name: 'Op', email: 'op@x', role: 'desa',
    desa_user_permissions: izin.map((permission_key) => ({ permission_key })),
  });
  const res = { statusCode: 200, body: null };
  res.status = (k) => ((res.statusCode = k), res);
  res.json = (b) => ((res.body = b), res);
  await ctl.resetDuaLangkah({
    user: { id: 1n, name: 'Staf', role: 'kepala_bidang', bidang_id: 6 },
    modulAkunDesa: 'aparatur-desa', params: { id: '9' }, headers: {},
  }, res);
  return res;
};

beforeEach(() => jest.clearAllMocks());

it('mereset 2FA operator Aparatur Desa', async () => {
  const res = await panggil(['aparatur-desa', 'pesan']);
  expect(res.statusCode).toBe(200);
  expect(mockReset2fa).toHaveBeenCalledWith(9n);
});

it('menolak operator bidang lain yang hanya berbagi izin pesan', async () => {
  const res = await panggil(['bankeu', 'pesan']);
  expect(res.statusCode).toBe(403);
  expect(mockReset2fa).not.toHaveBeenCalled();
});
