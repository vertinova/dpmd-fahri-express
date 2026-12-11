/**
 * Hasil kuesioner untuk operator desa dan penyamaran NIK. Kesalahan yang paling
 * mahal: desa melihat data desa lain, angka yang menunjuk satu orang ikut
 * terkirim, atau NIK utuh keluar dari server.
 */

jest.mock('../../services/astadesa.service', () => ({}));
jest.mock('../../services/astadesaDb.service', () => ({ aktif: () => false }));
jest.mock('../../utils/activityLogger', () => ({ log: jest.fn() }));

const { susunHasilDesa, pembandingKabupaten, bangunIndeksPeta, isiPeta, susunDemografiDb, OLAH_KATEGORI } = require('../astadesa.controller').__uji;
const { samarkanDalam, samarkanKeluarga, samarkanNama, samarkanNik, lihatUtuh, penyamarBintang } = require('../../utils/samarkanIdentitas');

const olahKeluarga = (baris) => {
  const s = OLAH_KATEGORI.buat();
  baris.forEach((r) => OLAH_KATEGORI.tambah(s, r));
  return OLAH_KATEGORI.selesai(s);
};
const ulang = (n, r) => Array.from({ length: n }, () => ({ kecamatan: 'Cileungsi', desa: 'Ds. Dayeuh', ...r }));
const cocok = (k, d) => k === 'Cileungsi' && /dayeuh/i.test(d);

const keluarga = olahKeluarga([
  // 30 penghasilan berbeda: melewati 12 nilai, jadi terbaca sebagai kolom angka.
  ...Array.from({ length: 30 }, (_, i) => ulang(1, { kk_nama: 'RAHASIA', kk_nik: '3201234567890001', spp_lantai: 'Keramik', spp_dinding: 'Bata', eko_penghasilan: 100 + i })[0]),
  ...ulang(3, { spp_lantai: 'Tanah', kes_penyakit: 'TBC' }),
  // Ejaan lain dari desa yang sama harus ikut terjumlah.
  ...ulang(7, { desa: 'Desa Dayeuh', spp_lantai: 'Keramik' }),
  { kecamatan: 'Cibinong', desa: 'Ds. Pakansari', spp_lantai: 'RahasiaDesaLain' }
]);
const demografi = susunDemografiDb([
  { kec: 'Cileungsi', desa: 'Ds. Dayeuh', jk: 'L', usia: 30, gj: 0, gp: 1, gh: 1, gd: 1, n: 50 },
  { kec: 'Cileungsi', desa: 'Ds. Dayeuh', dis: 'Tidak', gj: 1, gp: 1, gh: 1, gd: 0, n: 48 },
  { kec: 'Cileungsi', desa: 'Ds. Dayeuh', dis: 'Mental', gj: 1, gp: 1, gh: 1, gd: 0, n: 2 },
  { kec: 'Cibinong', desa: 'Ds. Pakansari', jk: 'P', usia: 30, gj: 0, gp: 1, gh: 1, gd: 1, n: 900 }
]);

describe('susunHasilDesa', () => {
  const h = susunHasilDesa(demografi, keluarga, cocok);
  const kolom = (kunci) => h.kategori.flatMap((k) => k.kolom).find((k) => k.kunci === kunci);

  test('hanya desanya sendiri, semua ejaannya terjumlah', () => {
    expect(h.total_keluarga).toBe(40);
    expect(h.anggota.total_anggota).toBe(50);
    expect(JSON.stringify(h)).not.toMatch(/RahasiaDesaLain|Pakansari/i);
  });

  test('tanpa nama dan NIK', () => expect(JSON.stringify(h)).not.toMatch(/RAHASIA|3201234567890001/));

  test('hitungan di bawah 5 tidak dikirim', () => {
    expect(h.anggota.per_disabilitas).toEqual([{ label: 'Tidak', total: 48 }, { label: 'Mental', total: null }]);
    expect(kolom('spp_lantai')).toMatchObject({ terisi: 37, nilai: [{ label: 'Keramik', total: 37 }, { label: 'Tanah', total: null }] });
    expect(kolom('kes_penyakit')).toBeUndefined();
  });

  test('kolom angka tanpa nilai terendah/tertinggi', () => {
    expect(kolom('eko_penghasilan').statistik).toEqual({ rata_rata: 114.5, median: 115 });
  });

  test('desa yang hampir kosong tidak dirinci', () => {
    expect(susunHasilDesa(demografi, keluarga, (k) => k === 'Cibinong')).toEqual({ total_keluarga: 1, terlalu_sedikit: true });
    expect(susunHasilDesa(demografi, keluarga, () => false)).toEqual({ total_keluarga: 0, terlalu_sedikit: true });
  });
});

describe('penyamar NIK', () => {
  test('tabel, detail bersarang, dan akun petugas', () => {
    const asli = { data: { sensus: { kk_nik: '3201234567890001', kk_no_kk: '3201000000000009' }, anggotas: [{ nik: '3201111111111111', nama: 'A' }] } };
    const hasil = samarkanDalam(asli);
    expect(JSON.stringify(hasil)).not.toMatch(/3201234567890001|3201000000000009|3201111111111111/);
    expect(hasil.data.anggotas[0].nama).toBe('A');
    expect(asli.data.sensus.kk_nik).toBe('3201234567890001'); // cache tidak ikut berubah
    expect(samarkanDalam(hasil)).toBe(hasil); // sudah tersamar: tidak diubah lagi
  });
});

describe('nama dan NIK berbintang', () => {
  test.each([
    ['fahri setya', 'F***** *e***'],
    ['  SITI   NUR AISYAH ', 'S***** *u*** A*****'],
    ['Budi A', 'B***** *****'],
    ['', null],
    [null, null]
  ])('nama %p', (asli, hasil) => expect(samarkanNama(asli)).toBe(hasil));

  test.each([
    ['3201234567890133', '320********33'],
    ['320********33', '320********33'],
    ['123', null],
    [null, null]
  ])('NIK %p', (asli, hasil) => expect(samarkanNik(asli)).toBe(hasil));
});

describe('pembandingKabupaten', () => {
  const p = pembandingKabupaten(demografi, keluarga);

  test('persentase seluruh wilayah, tanpa jumlah orang', () => {
    expect(p.piramida['25–39']).toEqual({ L: 5.3, P: 94.7 });
    expect(p.kolom.spp_lantai).toMatchObject({ jenis: 'kategori', persen: { keramik: 100 } });
    expect(p.kolom.eko_penghasilan).toEqual({ jenis: 'angka', rata_rata: 114.5, median: 115 });
    expect(JSON.stringify(p)).not.toMatch(/RahasiaDesaLain|RAHASIA|total/i);
  });

  test('dihitung sekali per potret', () => expect(pembandingKabupaten(demografi, keluarga)).toBe(p));
});

describe('Core Dashboard: utuh hanya untuk super admin', () => {
  const kirim = (role) => {
    let keluar;
    const res = { json: (b) => { keluar = b; } };
    penyamarBintang({ user: role ? { role } : undefined }, res, () => {});
    res.json({ data: [{ kk_nama: 'FAHRI SETYA', kk_nik: '3201234567890133', kk_no_kk: '3201888888888877', desa: 'Nambo', petugas: 'Budi' }] });
    return keluar.data[0];
  };

  test('super admin melihat utuh', () => {
    expect(kirim('superadmin')).toMatchObject({ kk_nama: 'FAHRI SETYA', kk_nik: '3201234567890133' });
  });

  test.each(['pegawai', 'kepala_dinas', 'sekretaris_dinas', 'dinas_terkait', 'super', undefined])('%s berbintang', (role) => {
    expect(kirim(role)).toEqual({
      kk_nama: 'F***** *e***', kk_nik: '320********33', kk_no_kk: '320********77', desa: 'Nambo', petugas: 'Budi'
    });
    expect(lihatUtuh({ user: { role } })).toBe(false);
  });

  test('detail keluarga: semua kolom nama warga tertutup, wilayah dan petugas tidak', () => {
    const asli = {
      sensus: { kk_nama: 'FAHRI SETYA', nama_ibu: 'SITI AISYAH', nama_usaha: 'WARUNG SITI', nama_petugas: 'Budi', nama_desa: 'Nambo', kk_nik: '3201234567890133', spp_lantai: 'Keramik' },
      anggotas: [{ nama: 'RANI', nik: '3201999999999944', hubungan_kk: 'Anak' }]
    };
    const h = samarkanKeluarga(asli);
    expect(h.sensus).toEqual({ kk_nama: 'F***** *e***', nama_ibu: 'S***** *i***', nama_usaha: 'W***** *i***', nama_petugas: 'Budi', nama_desa: 'Nambo', kk_nik: '320********33', spp_lantai: 'Keramik' });
    expect(h.anggotas).toEqual([{ nama: 'R*****', nik: '320********44', hubungan_kk: 'Anak' }]);
    expect(asli.anggotas[0].nama).toBe('RANI'); // aslinya dipakai bersama lewat cache
  });

  test('titik peta (dikirim sebagai gzip, di luar penyamar res.json)', () => {
    const indeks = bangunIndeksPeta({ rows: [{ id: 1, rumah_lat: -6.48, rumah_lon: 106.83, kecamatan: 'Cibinong', desa: 'Nambo', kk_nama: 'FAHRI SETYA', kk_nik: '3201234567890133' }] });
    expect(JSON.stringify(isiPeta(indeks, 'Cibinong'))).not.toMatch(/FAHRI|SETYA|320123/);
    expect(isiPeta(indeks, 'Cibinong').titik[0].slice(5, 7)).toEqual(['F***** *e***', '320**********']);
    expect(isiPeta(indeks, 'Cibinong', true).titik[0][5]).toBe('FAHRI SETYA');
  });
});
