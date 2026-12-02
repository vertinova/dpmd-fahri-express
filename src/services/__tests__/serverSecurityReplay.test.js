/**
 * Rentang replay Peta Ancaman: preset atau dari–sampai (maks satu tahun).
 */
jest.mock('../serverStore.service', () => ({ getConfigSync: () => ({ security: {} }) }));
jest.mock('../serverAlerts.service', () => ({}));
jest.mock('../serverGeo.service', () => ({}));
const { rentangReplay } = require('../serverSecurity.service');

const KINI = Date.parse('2026-12-02T12:00:00Z');
const JAM = 3600 * 1000;

test('preset dipakai bila dari/sampai kosong', () => {
  expect(rentangReplay({ range: '7d' }, KINI)).toEqual({ awal: KINI - 168 * JAM, akhir: KINI });
  expect(rentangReplay({ range: 'ngawur' }, KINI)).toEqual({ awal: KINI - 24 * JAM, akhir: KINI });
});

test('rentang kustom; sampai di masa depan dipotong ke sekarang', () => {
  expect(rentangReplay({ dari: '2026-11-01T00:00:00+07:00', sampai: '2026-11-30T23:59:59+07:00' }, KINI)).toEqual({
    awal: Date.parse('2026-10-31T17:00:00Z'),
    akhir: Date.parse('2026-11-30T16:59:59Z'),
  });
  expect(rentangReplay({ dari: '2026-12-01T00:00:00Z', sampai: '2027-01-01T00:00:00Z' }, KINI).akhir).toBe(KINI);
  expect(rentangReplay({ dari: '2026-12-01T00:00:00Z' }, KINI).akhir).toBe(KINI);
});

test.each([
  [{ dari: 'kemarin' }, /tidak sah/],
  [{ dari: '2026-11-10T00:00:00Z', sampai: '2026-11-01T00:00:00Z' }, /sebelum/],
  [{ dari: '2027-01-01T00:00:00Z' }, /sebelum/],
  [{ dari: '2025-01-01T00:00:00Z', sampai: '2026-06-01T00:00:00Z' }, /satu tahun/],
])('ditolak 400: %p', (opsi, pesan) => {
  let galat;
  try {
    rentangReplay(opsi, KINI);
  } catch (e) {
    galat = e;
  }
  expect(galat?.status).toBe(400);
  expect(galat?.message).toMatch(pesan);
});
