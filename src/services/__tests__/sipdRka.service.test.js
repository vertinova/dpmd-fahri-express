jest.mock('../../config/prisma', () => ({}));
jest.mock('../../config/sqlMentah', () => ({ kueri: jest.fn(), jalankan: jest.fn() }));

const { bacaDaftar, GalatSipd } = require('../sipdRka.service');

const item = (o = {}) => ({
  id_sub_bl: '101', id_skpd: 7, kode_program: '2.13.01', kode_giat: '2.13.01.2.01', kode_sub_giat: '2.13.01.2.01.0001',
  nama_program: 'Program', nama_giat: 'Giat', nama_sub_giat: 'Sub\r\n\n  kegiatan',
  pagu: 1000, pagu_sebelum: '900.5', total_rincian: null, updated_date: '01-12-2026', updated_time: '10:00:00', user_updated: 'budi',
  ...o,
});
const ambil = (body) => { try { bacaDaftar(body); } catch (e) { return e; } };
const tolak = (body) => {
  const e = ambil(body);
  expect(e).toBeInstanceOf(GalatSipd);
  expect(e.status).toBe(400);
};

describe('bacaDaftar', () => {
  test('item sah dinormalkan', () => {
    const r = bacaDaftar({ tahun: 2026, items: [item()] });
    expect(r.tahun).toBe(2026);
    expect(r.idSkpd).toBe(7);
    expect(r.items[0]).toMatchObject({
      id_sub_bl: 101, nama_sub_giat: 'Sub kegiatan', pagu: '1000', pagu_sebelum: '900.5', total_rincian: '0',
      diubah_sipd: '01-12-2026 10:00:00', diubah_oleh_sipd: 'budi',
    });
  });
  test('tahun tak sah', () => tolak({ tahun: 1999, items: [item()] }));
  test('items kosong', () => tolak({ tahun: 2026, items: [] }));
  test('kode tak sah', () => tolak({ tahun: 2026, items: [item({ kode_sub_giat: 'abc' })] }));
  test('id_skpd campur', () => tolak({ tahun: 2026, items: [item(), item({ id_sub_bl: 102, id_skpd: 8 })] }));
  test('id ganda', () => tolak({ tahun: 2026, items: [item(), item()] }));
});
