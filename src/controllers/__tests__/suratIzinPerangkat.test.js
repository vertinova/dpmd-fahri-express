/**
 * Aturan surat izin/sakit perangkat desa: lebih dari 2 hari kerja berturut-turut
 * tanpa surat tercatat ALFA mulai hari ke-3, dan surat yang diunggah belakangan
 * memulihkan seluruh runtun. Perangkat juga tidak punya WFH/WFA.
 */

let mockCatatan = [];

jest.mock('../../config/prisma', () => ({
  absensi_pegawai: {
    findUnique: jest.fn(async ({ where }) => mockCatatan.find(
      (r) => r.user_id === where.user_id_tanggal.user_id && +r.tanggal === +where.user_id_tanggal.tanggal,
    ) || null),
    findMany: jest.fn(async ({ where }) => mockCatatan.filter(
      (r) => r.user_id === where.user_id && r.tanggal >= where.tanggal.gte && r.tanggal <= where.tanggal.lte,
    )),
    create: jest.fn(async ({ data }) => data),
    update: jest.fn(async ({ where, data }) => ({ id: where.id, ...data })),
  },
  $transaction: jest.fn(async (ops) => Promise.all(ops)),
}));
jest.mock('../../services/pushNotificationService', () => ({}));
jest.mock('../../services/attendanceAward.service', () => ({}));
jest.mock('../../services/holidayCache.service', () => ({ getHolidayReason: () => null }));
jest.mock('../../services/duaLangkah.service', () => ({}));
jest.mock('../../middlewares/auth', () => ({ invalidateRoleCache: jest.fn() }));

const fs = require('fs');
const prisma = require('../../config/prisma');
const absensi = require('../absensi.controller');

const UID = 7n;
const tgl = (s) => new Date(`${s}T00:00:00.000Z`);
let nomor = 0;
const isi = (tanggal, status, lain = {}) => ({ id: BigInt(++nomor), user_id: UID, tanggal: tgl(tanggal), status, ...lain });
const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 surat').toString('base64')}`;

const panggil = async (fungsi, body) => {
  const res = { statusCode: 200 };
  res.status = (k) => { res.statusCode = k; return res; };
  res.json = (b) => { res.body = b; return res; };
  await absensi[fungsi]({ user: { id: UID }, kelompokAbsensi: 'perangkat_desa', body }, res);
  return res;
};
const ajukan = (tanggal, status, surat) => panggil('submitIzin', { tanggal, status, keterangan: 'uji', surat });
const statusDibuat = () => prisma.absensi_pegawai.create.mock.calls.at(-1)[0].data;

beforeAll(() => {
  jest.spyOn(fs, 'mkdirSync').mockImplementation(() => {});
  jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {});
});
beforeEach(() => {
  mockCatatan = [];
  nomor = 0;
  jest.clearAllMocks();
});
afterEach(() => jest.useRealTimers());

const hariIni = (s) => jest.useFakeTimers({ now: new Date(`${s}T03:00:00.000Z`), doNotFake: ['nextTick', 'setImmediate'] });

describe('aturan alfa izin/sakit tanpa surat', () => {
  test('hari ke-3 tanpa surat tercatat ALFA dengan status asli tersimpan', async () => {
    hariIni('2026-12-02'); // Rabu
    mockCatatan.push(isi('2026-11-30', 'izin'), isi('2026-12-01', 'sakit'));
    const res = await ajukan('2026-12-02', 'sakit');
    expect(res.statusCode).toBe(201);
    expect(statusDibuat()).toMatchObject({ status: 'alpha', status_pengajuan: 'sakit' });
  });

  test('hari ke-2 masih izin', async () => {
    hariIni('2026-12-02');
    mockCatatan.push(isi('2026-12-01', 'izin'));
    await ajukan('2026-12-02', 'izin');
    expect(statusDibuat().status).toBe('izin');
  });

  test('Sabtu-Minggu tidak memutus runtun', async () => {
    hariIni('2026-12-07'); // Senin
    mockCatatan.push(isi('2026-12-03', 'izin'), isi('2026-12-04', 'izin'));
    await ajukan('2026-12-07', 'izin');
    expect(statusDibuat().status).toBe('alpha');
  });

  test('surat di hari mana pun dalam runtun menutup runtun', async () => {
    hariIni('2026-12-03');
    mockCatatan.push(isi('2026-12-01', 'sakit', { surat_izin: 'uploads/absensi/surat/a.pdf' }), isi('2026-12-02', 'sakit'));
    await ajukan('2026-12-03', 'sakit');
    expect(statusDibuat().status).toBe('sakit');
  });

  test('melampirkan surat hari ini mencegah alfa', async () => {
    hariIni('2026-12-02');
    mockCatatan.push(isi('2026-11-30', 'izin'), isi('2026-12-01', 'izin'));
    await ajukan('2026-12-02', 'izin', PDF);
    expect(statusDibuat()).toMatchObject({ status: 'izin', surat_izin: expect.stringMatching(/^uploads\/absensi\/surat\/7_[0-9a-f]{32}\.pdf$/) });
  });
});

describe('batasan pengajuan perangkat desa', () => {
  test('WFH/WFA ditolak', async () => {
    hariIni('2026-12-02');
    for (const status of ['wfh', 'wfa']) expect((await ajukan('2026-12-02', status)).statusCode).toBe(400);
  });

  test('hanya untuk hari ini', async () => {
    hariIni('2026-12-02');
    expect((await ajukan('2026-12-03', 'izin')).statusCode).toBe(400);
  });

  test('berkas yang isinya bukan PDF ditolak', async () => {
    hariIni('2026-12-02');
    const palsu = `data:application/pdf;base64,${Buffer.from('<script>').toString('base64')}`;
    expect((await ajukan('2026-12-02', 'izin', palsu)).statusCode).toBe(400);
  });
});

describe('unggah surat belakangan', () => {
  test('memulihkan semua hari ALFA dalam runtun', async () => {
    mockCatatan.push(
      isi('2026-11-30', 'izin'),
      isi('2026-12-01', 'izin'),
      isi('2026-12-02', 'alpha', { status_pengajuan: 'sakit' }),
      isi('2026-12-03', 'alpha', { status_pengajuan: 'izin' }),
      isi('2026-12-04', 'hadir'),
    );
    const res = await panggil('unggahSurat', { tanggal: '2026-11-30', surat: PDF });
    expect(res.body.data.dipulihkan).toBe(2);
    const diubah = prisma.absensi_pegawai.update.mock.calls.map(([a]) => [a.where.id, a.data.status]);
    expect(diubah).toEqual(expect.arrayContaining([[3n, 'sakit'], [4n, 'izin']]));
    expect(diubah).not.toEqual(expect.arrayContaining([[5n, expect.anything()]]));
  });

  test('ditolak untuk hari hadir', async () => {
    mockCatatan.push(isi('2026-12-04', 'hadir'));
    expect((await panggil('unggahSurat', { tanggal: '2026-12-04', surat: PDF })).statusCode).toBe(400);
  });
});
