/**
 * Peta Ancaman: rantai serangan, histogram normal/anomali, sasaran, catatan.
 */
const mockQuery = jest.fn();
jest.mock('../serverStore.service', () => ({
  getConfigSync: () => ({ security: {} }),
  query: (...a) => mockQuery(...a),
  execute: jest.fn(),
}));
jest.mock('../serverAlerts.service', () => ({}));
jest.mock('../serverGeo.service', () => ({
  resolveMany: async () => ({}),
  status: () => ({}),
  dariCache: (ip) => (ip === '1.2.3.4' ? { lat: 1, lon: 2, cc: 'ID', city: 'X', asn: 'z' } : null),
  antre: () => {},
}));
const { getGeoMap, getRantai, tambahCatatan } = require('../serverSecurity.service');

const MNT = 60 * 1000;
const T0 = Date.UTC(2026, 11, 1, 0, 0, 0);
const ev = (id, menit, event_type, severity = 'low', path = null) => ({
  id, created_at: new Date(T0 + menit * MNT), event_type, severity, path, method: 'GET', source: 'app', blocked: 0,
});

beforeEach(() => mockQuery.mockReset());

test('rantai: jeda >10 menit & tipe beda memisah; tahap, severity tertinggi, path unik', async () => {
  // query mengembalikan terbaru dulu (id DESC)
  const urut = [
    ev(1, 0, 'scanner', 'low', '/admin/a'),
    ev(2, 5, 'scanner', 'high', '/wp/b'),
    ev(3, 30, 'scanner', 'low', '/wp/b'),
    ev(4, 31, 'sql_injection', 'critical', '/api/x?id=1'),
    ev(5, 32, 'aneh', 'low'),
  ];
  mockQuery.mockResolvedValue([...urut].reverse());
  const r = await getRantai('::ffff:1.2.3.4');
  expect(r.ip).toBe('1.2.3.4');
  expect(r.langkah.map((l) => [l.type, l.n])).toEqual([['scanner', 2], ['scanner', 1], ['sql_injection', 1], ['aneh', 1]]);
  expect(r.langkah[0]).toMatchObject({ tahap: 'pengintaian', severity: 'high' });
  expect(r.langkah[0].contoh_path).toHaveLength(2);
  expect(r.langkah[2].tahap).toBe('eksploitasi');
  expect(r.ringkasan).toEqual({ pengintaian: 3, kredensial: 0, eksploitasi: 1, ditolak: 0, lain: 1 });
  expect(r.total).toBe(5);
  expect(r.pertama).toBe(new Date(T0).toISOString());
  expect(r.dipotong).toBe(false);
  expect(r.geo).toEqual({ lat: 1, lon: 2, cc: 'ID', city: 'X' });
  expect(mockQuery.mock.calls[0][0]).toMatch(/ORDER BY id DESC LIMIT 2000/);
});

test('rantai: lebih dari 60 langkah → 60 terakhir, dipotong', async () => {
  const urut = Array.from({ length: 70 }, (_, i) => ev(i + 1, i * 20, 'scanner'));
  mockQuery.mockResolvedValue([...urut].reverse());
  const r = await getRantai('9.9.9.9');
  expect(r.langkah).toHaveLength(60);
  expect(r.dipotong).toBe(true);
  expect(r.langkah[59].akhir).toBe(new Date(T0 + 69 * 20 * MNT).toISOString());
  expect(r.geo).toBeNull();
});

test('rantai: IP tidak sah → 400', async () => {
  await expect(getRantai('bukan-ip')).rejects.toMatchObject({ status: 400 });
});

test('histogram: normal = rerata K periode, anomali ditandai; sasaran 5 kategori berurutan', async () => {
  mockQuery.mockImplementation(async (sql) => {
    // P = 96; umur 0 (k=95) = 20; umur 96,192,... = 3 (7 periode: 3 terisi 6,6,... )
    if (/FLOOR\(EXTRACT/.test(sql)) return [{ i: 0, n: 20, serius: 1 }, { i: 96, n: 7, serius: 0 }, { i: 192, n: 14, serius: 0 }, { i: 1, n: 4, serius: 0 }];
    if (/AS kunci/.test(sql)) return [{ kunci: 'login', n: 4, serius: 1 }, { kunci: 'web', n: 2, serius: 0 }];
    if (/DISTINCT g/.test(sql)) return [{ n: 0 }];
    if (/AS kejadian/.test(sql)) return [{ kejadian: 0, penyerang: 0, serius: 0 }];
    return [];
  });
  const r = await getGeoMap({ range: '24h' });
  expect(r.histogram.normal).toHaveLength(96);
  expect(r.histogram.normal[95]).toBe(3);
  expect(r.histogram.anomali).toEqual([95]);
  expect(mockQuery.mock.calls.find((c) => /FLOOR\(EXTRACT/.test(c[0]))[2]).toBe(900 * 96 + 7 * 86400);
  expect(r.sasaran).toEqual([
    { kunci: 'web', label: 'Halaman web', n: 2, serius: 0 },
    { kunci: 'api', label: 'API aplikasi', n: 0, serius: 0 },
    { kunci: 'login', label: 'Login & akun', n: 4, serius: 1 },
    { kunci: 'honeypot', label: 'Honeypot (umpan)', n: 0, serius: 0 },
    { kunci: 'ssh', label: 'Server (SSH)', n: 0, serius: 0 },
  ]);
});

test('histogram 30d: tanpa normal', async () => {
  mockQuery.mockImplementation(async (sql) => (/DISTINCT g/.test(sql) ? [{ n: 0 }] : /AS kejadian/.test(sql) ? [{ kejadian: 0, penyerang: 0, serius: 0 }] : []));
  const r = await getGeoMap({ range: '30d' });
  expect(r.histogram.normal).toBeNull();
  expect(r.histogram.anomali).toEqual([]);
});

test('tambahCatatan mengubah id jadi Number', async () => {
  mockQuery.mockResolvedValue([{ id: 5n, lat: 1, lon: 2, teks: 'a', created_at: new Date(T0) }]);
  const r = await tambahCatatan({ lat: 1, lon: 2, teks: 'a' });
  expect(r.id).toBe(5);
});
