const { halanganVerifikasiNik, halanganVerifikasiPengurus } = require('../nikAnomali');

// NIK laki-laki lahir 15-08-1990: 320101 150890 0001
const NIK_OK = '3201011508900001';

describe('halanganVerifikasiNik', () => {
  test('NIK cocok dengan tanggal lahir: boleh diverifikasi', () => {
    expect(halanganVerifikasiNik(NIK_OK, '1990-08-15')).toBeNull();
  });

  test.each([
    ['digit_kurang', '320101150890', '1990-08-15'],
    ['digit_lebih', '32010115089000011', '1990-08-15'],
    ['nol_belakang', '3201011508000000', '1990-08-15'],
    // NIK memuat 08-05-90, database mencatat 1990-08-05 (tanggal & bulan terbalik)
    ['tgl_lahir_tertukar', '3201010805900001', '1990-08-05'],
  ])('%s memblokir, konfirmasi pun tidak membuka', (sebab, nik, tgl) => {
    const h = halanganVerifikasiNik(nik, tgl, true);
    expect(h?.nik_error.sebab).toBe(sebab);
    expect(h.perlu_konfirmasi).toBe(false);
  });

  test('tgl_lahir tidak sesuai: perlu konfirmasi, lolos bila dikonfirmasi', () => {
    const h = halanganVerifikasiNik(NIK_OK, '1991-02-03');
    expect(h?.nik_error.sebab).toBe('tgl_lahir');
    expect(h.perlu_konfirmasi).toBe(true);
    expect(halanganVerifikasiNik(NIK_OK, '1991-02-03', true)).toBeNull();
  });
});

describe('halanganVerifikasiPengurus', () => {
  test('tanpa SK pengangkatan: diblokir walau NIK benar', () => {
    const h = halanganVerifikasiPengurus({ nik: NIK_OK, tanggal_lahir: '1990-08-15', produk_hukum_id: null }, true);
    expect(h?.perlu_konfirmasi).toBe(false);
    expect(h.message).toMatch(/SK pengangkatan/);
  });

  test('dengan SK: aturan NIK yang berlaku', () => {
    expect(halanganVerifikasiPengurus({ nik: NIK_OK, tanggal_lahir: '1990-08-15', produk_hukum_id: 'sk-1' })).toBeNull();
    expect(halanganVerifikasiPengurus({ nik: '320101150890', tanggal_lahir: '1990-08-15', produk_hukum_id: 'sk-1' })?.nik_error.sebab).toBe('digit_kurang');
  });
});
