/**
 * Shift 24 jam petugas keamanan: masuk pagi, pulang besok paginya menutup catatan
 * kemarin (bukan ditolak / tercatat sebagai absen masuk baru). Pegawai biasa tetap
 * per tanggal.
 */
const fs = require('fs');

const LAT = -6.47553948391432, LNG = 106.8276556221009; // kantor DPMD
let mockAbsen = [];
let mockIdBerikut = 1;
const mockUsers = {
  1: { id: 1n, role: 'pegawai', device_id: 'hp1', pegawai: { status_kepegawaian: 'PPPK_Paruh_Waktu', jabatan: 'Petugas Keamanan' } },
  2: { id: 2n, role: 'pegawai', device_id: 'hp2', pegawai: { status_kepegawaian: 'PNS', jabatan: 'Analis' } },
};
const kunci = (d) => new Date(d).toISOString().slice(0, 10);

jest.mock('../../config/prisma', () => ({
  users: { findUnique: jest.fn(async ({ where }) => mockUsers[String(where.id)] || null) },
  absensi_settings: { findMany: jest.fn(async () => []) },
  hari_libur: { findMany: jest.fn(async () => []) },
  absensi_lokasi_khusus: { findMany: jest.fn(async () => []) },
  absensi_pegawai: {
    findUnique: jest.fn(async ({ where }) => {
      const { user_id, tanggal } = where.user_id_tanggal;
      return mockAbsen.find((r) => r.user_id === user_id && kunci(r.tanggal) === kunci(tanggal)) || null;
    }),
    findFirst: jest.fn(async ({ where }) => mockAbsen
      .filter((r) => r.user_id === where.user_id && r.jam_masuk && r.tanggal >= where.tanggal.gte && r.tanggal < where.tanggal.lt)
      .sort((a, b) => b.tanggal - a.tanggal)[0] || null),
    create: jest.fn(async ({ data }) => { const r = { id: BigInt(mockIdBerikut++), keluar_hari_berikutnya: false, jam_keluar: null, ...data }; mockAbsen.push(r); return r; }),
    update: jest.fn(async ({ where, data }) => { const r = mockAbsen.find((x) => x.id === where.id); Object.assign(r, data); return r; }),
    count: jest.fn(async () => 0),
    findMany: jest.fn(async () => []),
  },
}));
jest.mock('../../services/pushNotificationService', () => ({ sendToUsers: jest.fn(), sendToRoles: jest.fn() }));

const ctrl = require('../absensi.controller');

const jalankan = async (fn, userId, body = {}) => {
  let status = 200, isi;
  const res = { status(s) { status = s; return this; }, json(j) { isi = j; return this; } };
  await ctrl[fn]({ user: { id: String(userId) }, body: { latitude: LAT, longitude: LNG, foto: 'data:image/jpeg;base64,AAAA', device_id: `hp${userId}`, ...body }, kelompokAbsensi: 'pegawai' }, res);
  return { status, isi };
};
const pada = (iso) => jest.setSystemTime(new Date(iso)); // iso dalam WIB (+07:00)

beforeAll(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {});
  jest.spyOn(fs, 'existsSync').mockReturnValue(true);
});
afterAll(() => jest.useRealTimers());
beforeEach(() => { mockAbsen = []; mockIdBerikut = 1; });

describe('shift 24 jam petugas keamanan', () => {
  test('masuk pagi, pulang besok pagi menutup catatan kemarin', async () => {
    pada('2026-12-07T07:30:00+07:00');
    expect((await jalankan('clockIn', 1)).status).toBe(201);

    pada('2026-12-08T07:40:00+07:00');
    const hariIni = await jalankan('getToday', 1);
    expect(hariIni.isi.data).toMatchObject({ shift_kemarin: true, jam_keluar: null });

    const masukLagi = await jalankan('clockIn', 1);
    expect(masukLagi.status).toBe(400);
    expect(masukLagi.isi.code).toBe('SHIFT_BELUM_DITUTUP');

    expect((await jalankan('clockOut', 1)).status).toBe(200);
    expect(mockAbsen).toHaveLength(1);
    expect(kunci(mockAbsen[0].tanggal)).toBe('2026-12-07');
    expect(mockAbsen[0].keluar_hari_berikutnya).toBe(true);

    // Setelah pulang, layar menampilkan shift yang sudah selesai, bukan tombol masuk.
    const sesudah = await jalankan('getToday', 1);
    expect(sesudah.isi.data).toMatchObject({ shift_kemarin: true, keluar_hari_berikutnya: true });
    expect((await jalankan('clockOut', 1)).status).toBe(400); // tidak bisa pulang dua kali
  });

  test('lewat 30 jam sejak masuk, shift kemarin tidak lagi dianggap berjalan', async () => {
    pada('2026-12-07T07:30:00+07:00');
    await jalankan('clockIn', 1);
    pada('2026-12-08T14:00:00+07:00');
    expect((await jalankan('getToday', 1)).isi.data).toBeNull();
    expect((await jalankan('clockIn', 1)).status).toBe(201);
  });

  test('pulang di hari yang sama tetap shift biasa', async () => {
    pada('2026-12-07T07:30:00+07:00');
    await jalankan('clockIn', 1);
    pada('2026-12-07T19:00:00+07:00');
    expect((await jalankan('clockOut', 1)).status).toBe(200);
    expect(mockAbsen[0].keluar_hari_berikutnya).toBe(false);
    pada('2026-12-08T07:30:00+07:00');
    expect((await jalankan('getToday', 1)).isi.data).toBeNull();
  });

  test('pegawai biasa tidak terpengaruh: catatan tetap per tanggal', async () => {
    pada('2026-12-07T07:30:00+07:00');
    await jalankan('clockIn', 2);
    pada('2026-12-08T07:40:00+07:00');
    expect((await jalankan('getToday', 2)).isi.data).toBeNull();
    expect((await jalankan('clockOut', 2)).status).toBe(400);
    expect((await jalankan('clockIn', 2)).status).toBe(201);
  });
});
