/**
 * Peta Ancaman: histogram sikat waktu, jendela kustom, dan pembanding.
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
  dariCache: () => null,
  antre: () => {},
}));
const { getGeoMap } = require('../serverSecurity.service');

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql) => {
    if (/FLOOR\(EXTRACT/.test(sql)) return [{ i: 0, n: 5, serius: 2 }, { i: 95, n: 3, serius: 1 }, { i: 96, n: 9, serius: 9 }, { i: -1, n: 9, serius: 9 }];
    if (/COUNT\(DISTINCT g\.country_code\)/.test(sql)) return [{ n: 2 }];
    if (/COUNT\(\*\)::int AS kejadian/.test(sql)) return [{ kejadian: 10, penyerang: 4, serius: 1 }];
    return [];
  });
});

test('histogram memetakan umur ke indeks dan mengabaikan di luar rentang', async () => {
  const r = await getGeoMap({ range: '24h' });
  const h = r.histogram;
  expect(h.ember_detik).toBe(900);
  expect(h.n).toHaveLength(96);
  expect(h.n[95]).toBe(5);
  expect(h.serius[95]).toBe(2);
  expect(h.n[0]).toBe(3);
  expect(h.n.reduce((a, b) => a + b, 0)).toBe(8);
  expect(r.dari).toBeNull();
});

test('dari/sampai tidak sah → 400', async () => {
  await expect(getGeoMap({ dari: 'kemarin' })).rejects.toMatchObject({ status: 400 });
  await expect(getGeoMap({ dari: '2026-01-02T00:00:00Z', sampai: '2026-01-01T00:00:00Z' })).rejects.toMatchObject({ status: 400 });
});

test('jendela kustom memakai make_interval dalam detik', async () => {
  const kini = Date.now();
  const dari = new Date(kini - 7200 * 1000).toISOString();
  const sampai = new Date(kini - 3600 * 1000).toISOString();
  const r = await getGeoMap({ dari, sampai });
  const q = mockQuery.mock.calls.find((c) => /GROUP BY ip_address/.test(c[0]));
  expect(q[1]).toBeCloseTo(7200, -1);
  expect(q[2]).toBeCloseTo(3600, -1);
  expect(r.dari).toBe(dari);
  expect(r.pembanding.ringkasan.kejadian).toBe(10);
  expect(r.pembanding.ringkasan.negara).toBe(2);
});

test('pembanding preset di-cache 5 menit', async () => {
  await getGeoMap({ range: '7d' });
  const sebelum = mockQuery.mock.calls.length;
  await getGeoMap({ range: '7d' });
  // Panggilan kedua hanya kueri penyerang + histogram + sasaran.
  expect(mockQuery.mock.calls.length - sebelum).toBe(3);
});
