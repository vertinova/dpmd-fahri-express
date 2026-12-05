/**
 * Penguatan keamanan: CIDR, normalisasi path, deteksi lonjakan, aturan respons.
 */
const mockCfg = { security: { whitelist: ['127.0.0.1'], aturan_respons: [], auto_block: false } };
const mockStore = { getConfigSync: () => mockCfg, execute: jest.fn().mockResolvedValue(1), query: jest.fn().mockResolvedValue([]) };
const mockAlerts = { raise: jest.fn(), clear: jest.fn() };
jest.mock('../serverStore.service', () => mockStore);
jest.mock('../serverAlerts.service', () => mockAlerts);
jest.mock('../serverGeo.service', () => ({ dariCache: () => null, antre: () => {} }));
const sec = require('../serverSecurity.service');

test('parseCidr menormalkan ke alamat jaringan & menolak prefix di luar batas', () => {
  expect(sec.parseCidr('1.2.3.77/24').teks).toBe('1.2.3.0/24');
  expect(sec.parseCidr('1.2.3.0/15')).toBeNull();
  expect(sec.parseCidr('1.2.3.0/33')).toBeNull();
  expect(sec.parseCidr('1.2.3.0')).toBeNull();
  expect(sec.parseCidr('2001:db8::1/48').teks).toBe('2001:db8:0:0:0:0:0:0/48');
  expect(sec.parseCidr('2001:db8::/47')).toBeNull();
  expect(sec.parseCidr('::1/128').versi).toBe(6);
});

test('cidrMemuat', () => {
  expect(sec.cidrMemuat('1.2.3.0/24', '1.2.3.200')).toBe(true);
  expect(sec.cidrMemuat('1.2.3.0/24', '1.2.4.1')).toBe(false);
  expect(sec.cidrMemuat('2001:db8::/48', '2001:db8:0:5::9')).toBe(true);
  expect(sec.cidrMemuat('2001:db8::/48', '1.2.3.4')).toBe(false);
});

test('blockIp menolak subnet berisi IP tepercaya, privat, atau tidak valid', async () => {
  await expect(sec.blockIp({ ip: '103.51.103.0/24' })).rejects.toThrow(/ditolak/);
  await expect(sec.blockIp({ ip: '192.168.0.0/16' })).rejects.toThrow(/ditolak/);
  await expect(sec.blockIp({ ip: '1.2.3.0/8' })).rejects.toThrow(/Subnet tidak valid/);
});

test('blockIp subnet sah mengaktifkan isBlocked untuk anggotanya', async () => {
  await sec.blockIp({ ip: '45.9.8.77/24', minutes: 5 });
  expect(sec.isBlocked('45.9.8.1').kunci).toBe('45.9.8.0/24');
  expect(sec.isBlocked('45.9.9.1')).toBeNull();
  await sec.unblockIp('45.9.8.0/24');
  expect(sec.isBlocked('45.9.8.1')).toBeNull();
});

test('normalisasiPath', () => {
  expect(sec.normalisasiPath('/api/users/123/edit?x=1#a')).toBe('/api/users/:id/edit');
  expect(sec.normalisasiPath('/f/550e8400-e29b-41d4-a716-446655440000')).toBe('/f/:id');
  expect(sec.normalisasiPath('/x/0123456789abcdef01')).toBe('/x/:id');
  expect(sec.normalisasiPath(`/${'z'.repeat(200)}`)).toHaveLength(80);
});

test('nilaiLonjakan', () => {
  const kini = 10_000_000;
  const lama = Array.from({ length: 15 }, (_, k) => ({ t: kini - 120000 - k * 1000, type: 'x', severity: 'low' }));
  const baru = Array.from({ length: 40 }, () => ({ t: kini - 1000, type: 'x', severity: 'critical' }));
  const r = sec.nilaiLonjakan([...lama, ...baru, { t: kini - 500, type: 'blocked_request', severity: 'low' }], kini, { lonjakan_min: 30, kritis_min: 5 });
  expect(r).toMatchObject({ c1: 40, rata: 1, lonjak: true, kritis5: 40, kritis: true });
  expect(sec.nilaiLonjakan(lama, kini, {})).toMatchObject({ c1: 0, lonjak: false, kritis: false });
});

test('aturan ip terpicu setelah ambang', async () => {
  mockCfg.security.aturan_respons = [{ id: 'r1', nama: 'Uji', aktif: true, jenis: ['sql_injection'], ambang: 3, jendela_menit: 5, cakupan: 'ip', durasi_menit: 30 }];
  for (let k = 0; k < 3; k += 1) sec.recordEvent({ ip: '45.1.1.1', type: 'sql_injection' });
  await new Promise((r) => setImmediate(r));
  expect(sec.isBlocked('45.1.1.1')).toBeTruthy();
  expect(sec.getAturanRiwayat()).toHaveLength(1);
  expect(mockAlerts.raise).toHaveBeenCalledWith('aturan:r1:45.1.1.1', expect.objectContaining({ wa: true }));
});
