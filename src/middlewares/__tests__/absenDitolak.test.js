jest.mock('../../config/sqlMentah', () => ({ kueri: jest.fn().mockResolvedValue([]) }));
jest.mock('../../utils/logger', () => ({ warn: jest.fn(), error: jest.fn(), info: jest.fn() }));
const { kueri } = require('../../config/sqlMentah');
const { catatAbsenDitolak } = require('../catatAbsenDitolak');

const jalankan = async (status, body, reqBody = {}, locals = {}) => {
  const res = { statusCode: status, locals, json(b) { return b; } };
  const req = { user: { id: 7n }, kelompokAbsensi: 'perangkat_desa', body: reqBody };
  catatAbsenDitolak('masuk')(req, res, () => {});
  res.json(body);
  await new Promise((r) => setImmediate(r));
};

beforeEach(() => kueri.mockClear());

test('400 di luar radius dicatat dengan jarak & akurasi', async () => {
  await jalankan(400, { success: false, message: 'Anda berada 350 meter...' },
    { latitude: '-6.5', longitude: '106.8', akurasi: 42 }, { absenDitolak: { jarak: 350, radius: 200, titik: 'Kantor Desa' } });
  expect(kueri).toHaveBeenCalledTimes(1);
  const p = kueri.mock.calls[0][1];
  expect(p).toEqual(['7', 'perangkat_desa', 'masuk', 400, null, 'Anda berada 350 meter...', -6.5, 106.8, 42, 350, 200, 'Kantor Desa', '7']);
});

test('respons 200 tidak dicatat', async () => {
  await jalankan(200, { success: true });
  expect(kueri).not.toHaveBeenCalled();
});

test('tekan dobel (sudah absen) tidak dicatat', async () => {
  await jalankan(400, { success: false, message: 'Anda sudah melakukan absen masuk hari ini' });
  expect(kueri).not.toHaveBeenCalled();
});

test('latitude tidak valid jadi null', async () => {
  await jalankan(400, { success: false, message: 'x' }, { latitude: 'abc', longitude: '200' });
  const p = kueri.mock.calls[0][1];
  expect(p[6]).toBeNull();
  expect(p[7]).toBeNull();
});
