const { uraiRka, angka } = require('../sipdRka');

// Potongan sintetis meniru format laporan RKA SIPD (tanpa data pribadi)
const html = `
<table><tr><td class="pemda">Pemerintah Kabupaten Bogor Tahun Anggaran 2026</td></tr></table>
<table class="identitas">
<tr><th>Sub Kegiatan</th><td class="titik">:</td><td>2.13.01.2.01.0001 Penyusunan Dokumen
Perencanaan</td></tr>
</table>
<table><tbody>
<tr class="akun"><td class="kode">5</td><td class="uraian" colspan="5">BELANJA DAERAH</td><td class="angka">100.000,00</td><td colspan="4"></td><td class="angka">150.000,00</td><td class="angka">50.000,00</td></tr>
<tr class="kelompok"><td class="kode">5.1.02.01.001.00024</td><td class="uraian" colspan="5">Belanja ATK</td><td class="angka">100.000,00</td><td colspan="4"></td><td class="angka">150.000,00</td><td class="angka">50.000,00</td></tr>
<tr class="paket"><td class="kode"></td><td class="uraian" colspan="5">[ # ] RAPAT &amp; FORUM<br><span class="sumber-dana">Sumber Dana : PENDAPATAN ASLI DAERAH (PAD)</span></td><td class="angka">0,00</td><td colspan="4"></td><td class="angka">0,00</td><td class="angka">0,00</td></tr>
<tr class="paket"><td class="kode"></td><td class="uraian" colspan="5">[ - ] Belanja Pendukung</td><td class="angka">0,00</td><td colspan="4"></td><td class="angka">0,00</td><td class="angka">0,00</td></tr>
<tr class="rinci"><td class="kode"></td><td class="uraian">Spanduk<br><span class="spesifikasi">Spesifikasi : Flexy</span></td><td>1 Meter x 2 Meter</td><td>Meter Meter</td><td class="angka">50.000,00</td><td class="angka">0%</td><td class="angka">100.000,00</td><td>1 Meter x 3 Meter</td><td>Meter Meter</td><td class="angka">50.000,00</td><td class="angka">0%</td><td class="angka">150.000,00</td><td class="angka">50.000,00
</td></tr>
<tr class="jumlah"><td colspan="6" class="angka">Jumlah Anggaran Sub Kegiatan Sebelum</td><td class="angka">100.000,00</td><td colspan="4" class="angka">Jumlah Anggaran Sub Kegiatan Sesudah</td><td class="angka">150.000,00</td><td class="angka">50.000,00</td></tr>
</tbody></table>`;

describe('uraiRka', () => {
  it('mengurai rincian beserta konteks rekening, paket, dan sumber dana', () => {
    const r = uraiRka(html);
    expect(r.tahun).toBe(2026);
    expect(r.kode_sub_giat).toBe('2.13.01.2.01.0001');
    expect(r.nama_sub_giat).toBe('Penyusunan Dokumen Perencanaan');
    expect(r.total).toEqual({ sebelum: 100000, sesudah: 150000, selisih: 50000 });
    expect(r.cocok).toBe(true);
    expect(r.rinci).toHaveLength(1);
    expect(r.rinci[0]).toMatchObject({
      kode_rekening: '5.1.02.01.001.00024',
      paket: 'RAPAT & FORUM',
      keterangan: 'Belanja Pendukung',
      sumber_dana: 'PENDAPATAN ASLI DAERAH (PAD)',
      uraian: 'Spanduk',
      spesifikasi: 'Flexy',
      sesudah: { koefisien: '1 Meter x 3 Meter', harga: 50000, jumlah: 150000 },
      selisih: 50000,
    });
  });

  it('menandai tidak cocok bila jumlah rincian berbeda dari total', () => {
    expect(uraiRka(html.replace('<td class="angka">150.000,00</td><td class="angka">50.000,00</td></tr>\n</tbody>', '<td class="angka">999.000,00</td><td class="angka">50.000,00</td></tr>\n</tbody>')).cocok).toBe(false);
  });

  it('gagal keras bila format berubah', () => {
    expect(() => uraiRka('<table></table>')).toThrow(/format/);
    expect(() => angka('abc')).toThrow();
    expect(angka('11%')).toBe(11);
  });
});
