// Tanpa DB: store.query ditiru dengan data kecil, security ditiru agar tidak memuat Prisma.
jest.mock('../serverStore.service', () => ({ query: jest.fn(), getConfigSync: () => ({ notifications: {} }) }));
jest.mock('../serverSecurity.service', () => ({ isBlocked: (ip) => (ip === '1.2.3.4' ? { auto: true } : null), normalisasiPath: (p) => p.replace(/\d+/g, ':n') }));

const store = require('../serverStore.service');
const { rentangWib, periksaRentang, buatLaporan, pathArsip } = require('../laporanKeamanan.service');

const tiruan = (sql) => {
  if (sql.includes('COUNT(DISTINCT e.ip_address)')) return [{ total: 12, ip_unik: 3, kritis: 2, tinggi: 4 }];
  if (sql.includes('TO_CHAR')) return [{ tgl: '2026-11-30', total: 12, kritis: 2, tinggi: 4 }];
  if (sql.includes('server_ip_geo') && sql.includes('MAX(g.country)')) return [{ ip: '1.2.3.4', negara: 'Russia', n: 9, serius: 5 }];
  if (sql.includes('server_ip_geo')) return [{ negara: 'Russia', n: 9 }];
  if (sql.includes('GROUP BY e.event_type')) return [{ event_type: 'sql_injection', n: 5 }];
  if (sql.includes('GROUP BY e.path')) return [{ path: '/api/u/1', n: 3 }, { path: '/api/u/2', n: 4 }];
  if (sql.includes('/24')) return [{ subnet: '1.2.3.0/24', jumlah_ip: 3, n: 9 }];
  if (sql.includes('server_ip_blocklist')) return [{ auto: true, n: 2 }, { auto: false, n: 1 }];
  if (sql.includes('soc_insiden')) return [{ n: 4 }];
  return [];
};

describe('rentangWib', () => {
  test('00:00 WIB s/d 23:59:59 WIB dalam UTC (akhir eksklusif)', () => {
    const { mulai, akhir } = rentangWib('2026-11-30', '2026-12-06');
    expect(mulai.toISOString()).toBe('2026-11-29T17:00:00.000Z');
    expect(akhir.toISOString()).toBe('2026-12-06T17:00:00.000Z');
  });
  test('validasi masukan', () => {
    expect(() => periksaRentang('2026-13-01', '2026-12-01')).toThrow('Format');
    expect(() => periksaRentang('2026-12-02', '2026-12-01')).toThrow('setelah');
    expect(() => periksaRentang('2025-01-01', '2026-12-01')).toThrow('366');
    expect(() => periksaRentang('2026-12-01', '2026-12-01')).not.toThrow();
  });
});

test('buatLaporan menghasilkan PDF dan arsip menolak nama berbahaya', async () => {
  store.query.mockImplementation(async (sql) => tiruan(sql));
  const pdf = await buatLaporan({ dari: '2026-11-30', sampai: '2026-12-06' });
  expect(Buffer.isBuffer(pdf)).toBe(true);
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  if (process.env.CONTOH_PDF) require('fs').writeFileSync(process.env.CONTOH_PDF, pdf);
  expect(pathArsip('../../.env')).toBeNull();
  expect(pathArsip('laporan-keamanan-2026-01-01.pdf')).toBeNull(); // pola sah tapi berkas tidak ada
});
