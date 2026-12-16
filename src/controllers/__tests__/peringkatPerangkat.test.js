/**
 * Peringkat presensi perangkat desa: cakupan swalayan (desa/kecamatan/kabupaten),
 * skor desa = jumlah skor ÷ aparatur berhak, desa tanpa titik kantor tidak diperingkat,
 * operator desa terkunci ke desanya.
 */
const jamWIB = (hhmm) => new Date(`1970-01-01T${hhmm}:00+07:00`);
const hari = (tgl, masuk, keluar = '16:00') => ({ tanggal: new Date(`${tgl}T00:00:00Z`), status: 'hadir', jam_masuk: jamWIB(masuk), jam_keluar: jamWIB(keluar) });

// Desa 1 & 2 di kecamatan 10, desa 3 di kecamatan 20 (tanpa titik kantor).
const mockDesa = {
  1: { id: 1n, nama: 'Alfa', kecamatans: { id: 10n, nama: 'Satu' }, berhak: 3, titik: true },
  2: { id: 2n, nama: 'Beta', kecamatans: { id: 10n, nama: 'Satu' }, berhak: 1, titik: true },
  3: { id: 3n, nama: 'Gama', kecamatans: { id: 20n, nama: 'Dua' }, berhak: 1, titik: false },
};
const akun = (id, desa, jabatan) => ({
  id: BigInt(id), name: `u${id}`, avatar: null, desa_id: BigInt(desa), role: 'perangkat_desa', device_id: null, email: null,
  aparatur_desa: { nama_lengkap: `Nama ${id}`, jabatan, nipd: `N${id}`, file_pas_foto: null },
});
const mockAkun = [akun(1, 1, 'Kaur Umum'), akun(2, 1, 'Kasi Pelayanan'), akun(3, 2, 'Sekretaris Desa'), akun(4, 3, 'Kadus I')];
const tgl5 = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
const mockAbsen = {
  1: tgl5.map((t) => hari(t, '07:00')), // 5 hari lengkap, 30 menit lebih awal
  3: ['2026-12-01', '2026-12-02'].map((t) => hari(t, '08:00')), // 2 hari, terlambat
  4: tgl5.map((t) => hari(t, '07:10')),
};

jest.mock('../../config/prisma', () => ({
  users: {
    findUnique: jest.fn(async ({ where }) => mockAkun.find((u) => u.id === where.id) || null),
    findMany: jest.fn(async ({ where }) => mockAkun.filter((u) => {
      const d = where.desa_id;
      if (d === undefined) return true;
      return typeof d === 'bigint' ? u.desa_id === d : d.in.includes(u.desa_id);
    })),
  },
  desas: {
    findUnique: jest.fn(async ({ where }) => mockDesa[String(where.id)] || null),
    findMany: jest.fn(async ({ where }) => {
      const semua = Object.values(mockDesa);
      // Pemetaan user → desa (petakanUserPD)
      if (where.id?.in) return semua.filter((d) => where.id.in.includes(d.id));
      // Daftar desa untuk peringkat antar desa
      return semua
        .filter((d) => !where.kecamatan_id || d.kecamatans.id === where.kecamatan_id)
        .map((d) => ({
          ...d,
          profil_desas: d.titik ? { latitude: -6.5, longitude: 106.8 } : null,
          _count: { aparatur_desa: d.berhak },
        }));
    }),
  },
  kecamatans: { findUnique: jest.fn(async () => ({ nama: 'Satu' })) },
  absensi_settings: { findMany: jest.fn(async () => [{ key: 'perangkat_desa.jam_masuk', value: '07:30' }]) },
  absensi_pegawai: {
    findMany: jest.fn(async ({ where }) => where.user_id.in.flatMap((id) => (mockAbsen[String(id)] || []).map((r) => ({ ...r, user_id: id })))),
  },
}));
jest.mock('../../config/sqlMentah', () => ({ kueri: jest.fn(), jalankan: jest.fn(), galatUnik: () => false, BatalTrx: class extends Error {} }));
jest.mock('../../services/pushNotificationService', () => ({}));
jest.mock('../../services/holidayCache.service', () => ({ getHolidayReason: () => null }));
jest.mock('../../services/duaLangkah.service', () => ({}));
jest.mock('../../middlewares/auth', () => ({ invalidateRoleCache: jest.fn() }));

const absensi = require('../absensi.controller');

const panggil = async (req) => {
  const res = { statusCode: 200 };
  res.status = (k) => { res.statusCode = k; return res; };
  res.json = (b) => { res.body = b; return res; };
  await absensi.getLeaderboard({ kelompokAbsensi: 'perangkat_desa', query: { periode: 'bulan', bulan: '12', tahun: '2026' }, ...req }, res);
  return res;
};
const nama = (kat) => kat.ranking.map((r) => r.name);

beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-07T05:00:00.000Z'), doNotFake: ['nextTick', 'setImmediate'] }));
afterEach(() => jest.useRealTimers());

test('swalayan: tiga cakupan perorangan + antar desa, desa tanpa titik tidak diperingkat', async () => {
  const res = await panggil({ user: { id: 1, role: 'perangkat_desa' } });
  expect(res.statusCode).toBe(200);
  const d = res.body.data;
  expect(d.saya).toEqual({ user_id: 1, desa_id: 1 });
  expect(d.categories.map((c) => c.label)).toEqual(['Desa Alfa', 'Kec. Satu', 'Kabupaten']);
  expect(nama(d.categories[0])).toEqual(['Nama 1']);
  expect(nama(d.categories[1])).toEqual(['Nama 1', 'Nama 3']);
  expect(nama(d.categories[2])).toEqual(['Nama 1', 'Nama 4', 'Nama 3']);
  // 5 lengkap×10 + 5 tepat×6 + 5 hadir×4 + 30 menit awal×0,6 = 118
  expect(d.categories[0].ranking[0]).toMatchObject({ score: 118, keterangan: 'Kaur Umum • Desa Alfa • 5 hari hadir • datang 07:00' });

  expect(d.desa_categories.map((c) => c.label)).toEqual(['Kec. Satu', 'Kabupaten']);
  // Alfa: 118 ÷ 3 berhak = 39, hadir 5/(3×5 hari kerja) = 33%; Beta: 2×10 + 2×4 − 2×5 = 18, 2/5 = 40%
  expect(d.desa_categories[0].ranking).toEqual([
    expect.objectContaining({ rank: 1, desa_id: 1, score: 39, persen_hadir: 33, keterangan: 'Kec. Satu • 1/3 perangkat presensi' }),
    expect.objectContaining({ rank: 2, desa_id: 2, score: 18, persen_hadir: 40 }),
  ]);
  expect(nama(d.desa_categories[1])).toEqual(['Alfa', 'Beta']); // Gama tanpa titik kantor
  expect(() => JSON.stringify(res.body)).not.toThrow(); // tidak ada BigInt bocor
});

test('operator desa: terkunci ke desanya, tanpa peringkat antar desa', async () => {
  const res = await panggil({ user: { id: 99, role: 'desa', desa_id: 2 }, operatorDesa: true, query: { periode: 'bulan', bulan: '12', tahun: '2026', desa_id: '1' } });
  const d = res.body.data;
  expect(d.categories.map((c) => c.label)).toEqual(['Desa Beta']);
  expect(nama(d.categories[0])).toEqual(['Nama 3']);
  expect(d.desa_categories).toEqual([]);
  expect(d.saya).toBeUndefined();
});

test('admin per kecamatan: perorangan & antar desa sebatas kecamatan itu', async () => {
  const res = await panggil({ user: { id: 50, role: 'superadmin' }, query: { periode: 'bulan', bulan: '12', tahun: '2026', kecamatan_id: '10' } });
  const d = res.body.data;
  expect(d.categories.map((c) => c.label)).toEqual(['Kec. Satu']);
  expect(nama(d.categories[0])).toEqual(['Nama 1', 'Nama 3']);
  expect(d.desa_categories.map((c) => nama(c))).toEqual([['Alfa', 'Beta']]);
});

test('swalayan: permintaan serentak memakai satu hitungan sekabupaten (cache 1 menit)', async () => {
  const prisma = require('../../config/prisma');
  const sebelum = prisma.absensi_pegawai.findMany.mock.calls.length;
  // Periode lain dari tes pertama supaya tidak memakai isi cache yang sudah ada.
  const q = { periode: 'bulan', bulan: '11', tahun: '2026' };
  const [a, b] = await Promise.all([
    panggil({ user: { id: 1, role: 'perangkat_desa' }, query: q }),
    panggil({ user: { id: 3, role: 'perangkat_desa' }, query: q }),
  ]);
  expect(prisma.absensi_pegawai.findMany.mock.calls.length - sebelum).toBe(1);
  // Cakupan desa & kecamatan tetap milik masing-masing akun.
  expect(a.body.data.categories[0].label).toBe('Desa Alfa');
  expect(b.body.data.categories[0].label).toBe('Desa Beta');
  expect(b.body.data.saya).toEqual({ user_id: 3, desa_id: 2 });
});
