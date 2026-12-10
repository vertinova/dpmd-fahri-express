/**
 * Menit kerja: lupa absen pulang berjalan sampai absen masuk berikutnya dan
 * ditandai tanpa pulang; hari ini yang belum pulang = berjalan.
 */
const { hitungMenitKerja, ringkasPeriode, batasPeriode } = require('../menitKerja');

// Bentuk data Prisma: tanggal UTC 00:00, jam TIME 1970 berisi (jam WIB − 7) UTC.
const jam = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(1970, 0, 1, (h - 7 + 24) % 24, m));
};
const rec = (id, tanggal, masuk, keluar) => ({
  id, tanggal: new Date(`${tanggal}T00:00:00.000Z`), jam_masuk: masuk ? jam(masuk) : null, jam_keluar: keluar ? jam(keluar) : null,
});
// "Sekarang" = Jumat 4 Des 2026 14:00 WIB.
const SEKARANG = new Date('2026-12-04T07:00:00.000Z');

describe('hitungMenitKerja', () => {
  test('masuk–pulang biasa', () => {
    const h = hitungMenitKerja([rec(1, '2026-12-01', '08:00', '16:00')], SEKARANG).get('1');
    expect(h).toMatchObject({ menit: 480, tanpaPulang: false, berjalan: false });
  });

  test('shift lewat tengah malam', () => {
    expect(hitungMenitKerja([rec(1, '2026-12-01', '22:00', '06:00')], SEKARANG).get('1').menit).toBe(480);
  });

  test('shift 24 jam keamanan: pulang besoknya pada jam ≥ jam masuk tetap 24 jam lebih', () => {
    const r = { ...rec(1, '2026-12-01', '07:30', '07:45'), keluar_hari_berikutnya: true };
    expect(hitungMenitKerja([r], SEKARANG).get('1')).toMatchObject({ menit: 24 * 60 + 15, tanpaPulang: false });
  });

  test('shift keamanan pulang besoknya lebih pagi dari jam masuk tidak ditambah dua kali', () => {
    const r = { ...rec(1, '2026-12-01', '07:30', '06:00'), keluar_hari_berikutnya: true };
    expect(hitungMenitKerja([r], SEKARANG).get('1').menit).toBe(22 * 60 + 30);
  });

  test('lupa pulang berjalan sampai absen masuk berikutnya, ditandai', () => {
    const h = hitungMenitKerja([rec(1, '2026-12-01', '08:00', null), rec(2, '2026-12-02', '07:30', '16:00')], SEKARANG);
    expect(h.get('1')).toMatchObject({ menit: 24 * 60 - 30, tanpaPulang: true });
    expect(h.get('2')).toMatchObject({ menit: 510, tanpaPulang: false });
  });

  test('lupa pulang tanpa absen masuk lagi berjalan sampai sekarang', () => {
    const h = hitungMenitKerja([rec(1, '2026-12-03', '08:00', null)], SEKARANG).get('1');
    expect(h).toMatchObject({ menit: 30 * 60, tanpaPulang: true, berjalan: false });
  });

  test('hari ini belum pulang = berjalan, bukan lupa', () => {
    const h = hitungMenitKerja([rec(1, '2026-12-04', '08:00', null)], SEKARANG).get('1');
    expect(h).toMatchObject({ menit: 360, tanpaPulang: false, berjalan: true });
  });

  test('izin/sakit tanpa jam masuk diabaikan dan tidak memutus runtun', () => {
    const h = hitungMenitKerja([rec(1, '2026-12-01', '08:00', null), rec(2, '2026-12-02', null, null), rec(3, '2026-12-03', '08:00', '16:00')], SEKARANG);
    expect(h.has('2')).toBe(false);
    expect(h.get('1').menit).toBe(48 * 60);
  });
});

describe('ringkasPeriode', () => {
  test('batas minggu mulai Senin', () => {
    expect(batasPeriode('2026-12-04').minggu).toEqual(['2026-11-30', '2026-12-04']);
  });

  test('menjumlah per hari/minggu/bulan/tahun dan memisahkan menit tanpa pulang', () => {
    const hasil = hitungMenitKerja([
      rec(1, '2026-11-27', '08:00', '16:00'), // minggu lalu
      rec(2, '2026-12-01', '08:00', null), // lupa → sampai 2 Des 08:00
      rec(3, '2026-12-02', '08:00', '16:00'),
      rec(4, '2026-12-04', '08:00', null), // berjalan
    ], SEKARANG);
    const r = ringkasPeriode(hasil, '2026-12-04');
    expect(r.hari).toEqual({ menit: 360, menit_tanpa_pulang: 0, hari_tanpa_pulang: 0 });
    expect(r.minggu).toEqual({ menit: 1440 + 480 + 360, menit_tanpa_pulang: 1440, hari_tanpa_pulang: 1 });
    expect(r.bulan.menit).toBe(1440 + 480 + 360);
    expect(r.tahun.menit).toBe(480 + 1440 + 480 + 360);
  });
});
