/**
 * Akun sekda hanya melihat: tulis ditolak global di middleware auth, tanpa 2FA.
 */

process.env.JWT_SECRET = 'rahasia-uji';

jest.mock('../../config/prisma', () => ({
  users: {
    findUnique: jest.fn(async () => null),
    update: jest.fn(() => Promise.resolve()),
  },
}));

const jwt = require('jsonwebtoken');
const { auth } = require('../auth');
const { wajib2fa } = require('../../services/duaLangkah.service');

const jalankan = async (payload, method = 'GET', originalUrl = '/api/apa-saja') => {
  const token = jwt.sign({ id: 1, email: 'u1@uji', ...payload }, process.env.JWT_SECRET);
  const req = { method, originalUrl, header: (nama) => (nama === 'Authorization' ? `Bearer ${token}` : undefined) };
  const res = { statusCode: 200, body: null, setHeader() {}, once() {} };
  res.status = (kode) => {
    res.statusCode = kode;
    return res;
  };
  res.json = (isi) => {
    res.body = isi;
    return res;
  };
  let lanjut = false;
  await auth(req, res, () => {
    lanjut = true;
  });
  return { lanjut, res };
};

describe('auth — akun sekda', () => {
  afterEach(() => {
    delete process.env.WAJIB_2FA;
  });

  it('GET tanpa mfa lolos (tidak kena WAJIB_2FA)', async () => {
    expect((await jalankan({ role: 'sekda' })).lanjut).toBe(true);
  });

  it('POST ke rute tulis ditolak HANYA_LIHAT', async () => {
    const { lanjut, res } = await jalankan({ role: 'sekda' }, 'POST', '/api/kelembagaan/rt');
    expect(lanjut).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('HANYA_LIHAT');
  });

  it.each(['/api/perjadin/dashboard', '/api/perjadin', '/api/sipd/ringkasan?tahun=2026'])('GET %s ditolak untuk sekda', async (url) => {
    const { lanjut, res } = await jalankan({ role: 'sekda' }, 'GET', url);
    expect(lanjut).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('DI_LUAR_WEWENANG');
  });

  it('GET jalur berawalan mirip tetap lolos (/api/perjadinx)', async () => {
    expect((await jalankan({ role: 'sekda' }, 'GET', '/api/perjadinx')).lanjut).toBe(true);
  });

  it('pegawai ber-mfa tetap bisa GET perjadin', async () => {
    expect((await jalankan({ role: 'pegawai', mfa: true }, 'GET', '/api/perjadin/dashboard')).lanjut).toBe(true);
  });

  it('POST Gema tanya lolos', async () => {
    expect((await jalankan({ role: 'sekda' }, 'POST', '/api/gema/tanya?x=1')).lanjut).toBe(true);
  });

  it('POST Gema konfirmasi ditolak', async () => {
    const { lanjut, res } = await jalankan({ role: 'sekda' }, 'POST', '/api/gema/konfirmasi');
    expect(lanjut).toBe(false);
    expect(res.body.code).toBe('HANYA_LIHAT');
  });

  it('pegawai ber-mfa tetap bisa POST', async () => {
    expect((await jalankan({ role: 'pegawai', mfa: true }, 'POST', '/api/perjadin/kegiatan')).lanjut).toBe(true);
  });

  it.each([undefined, 'pegawai', 'off'])('wajib2fa(sekda) false untuk mode %s', (mode) => {
    if (mode) process.env.WAJIB_2FA = mode;
    expect(wajib2fa('sekda')).toBe(false);
  });
});
