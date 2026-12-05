/** Analisis angka Gema: pengurai angka Indonesia dan statistik tabel. */

const { keAngka, analisis } = require('../gemaAnalisis.service');

describe('keAngka', () => {
  test.each([
    ['Rp 1.234.567', 1234567],
    ['1.234,5', 1234.5],
    ['45%', 45],
    ['12.5', 12.5],
    ['1,234', 1.234],
    ['1,234.5', 1234.5],
    [7, 7],
  ])('%p -> %p', (masuk, keluar) => expect(keAngka(masuk)).toBe(keluar));

  test.each(['—', '', null, 'abc'])('%p -> NaN', (v) => expect(keAngka(v)).toBeNaN());
});

describe('analisis', () => {
  const tabel = {
    kolom: [{ kunci: 'desa', label: 'Desa' }, { kunci: 'dana', label: 'Dana' }],
    baris: [
      { desa: 'A', dana: 'Rp 100' },
      { desa: 'B', dana: 300 },
      { desa: 'C', dana: '—' },
      { desa: 'D', dana: 600 },
    ],
    total: 4,
  };

  test('statistik dasar, abaikan sel bukan angka', () => {
    const r = analisis(tabel, 'dana', 'desa');
    expect(r.dihitung_dari).toBe(3);
    expect(r.jumlah).toBe(1000);
    expect(r.rata_rata).toBe(333.33);
    expect(r.median).toBe(300);
    expect(r.terbesar).toEqual({ label: 'D', nilai: 600 });
    expect(r.terkecil).toEqual({ label: 'A', nilai: 100 });
    expect(r.lima_teratas[0]).toEqual({ label: 'D', nilai: 600, porsi_persen: 60 });
    expect(r.catatan).toBeUndefined();
    expect(r.tren).toBeUndefined();
  });

  test('catatan bila hanya sebagian baris', () => {
    expect(analisis({ ...tabel, total: 50 }, 'dana', 'desa').catatan).toMatch(/sebagian baris/);
  });

  test('kolom tidak ada / bukan angka', () => {
    expect(analisis(tabel, 'x')).toEqual({ galat: 'kolom tidak ada', kolom_tersedia: ['desa', 'dana'] });
    expect(analisis(tabel, 'desa')).toEqual({ galat: 'kolom ini tidak berisi angka' });
  });

  test('tren per tahun diurutkan', () => {
    const r = analisis({
      kolom: [{ kunci: 'tahun' }, { kunci: 'n' }],
      baris: [{ tahun: '2024', n: 150 }, { tahun: '2022', n: 100 }, { tahun: '2023', n: 120 }],
      total: 3,
    }, 'n', 'tahun');
    expect(r.tren).toEqual({
      awal: { label: '2022', nilai: 100 }, akhir: { label: '2024', nilai: 150 }, selisih: 50, persen_perubahan: 50,
    });
  });
});
