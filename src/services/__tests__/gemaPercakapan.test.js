/** Ingatan percakapan Gema: batas giliran dan anggaran karakter. */

const p = require('../gemaPercakapan.service');

const giliran = (n, isi = 'x') => [
  { role: 'user', content: `q${n} ${isi}` },
  { role: 'assistant', content: null, tool_calls: [{ id: `c${n}`, type: 'function', function: { name: 'a', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: `c${n}`, content: isi },
  { role: 'assistant', content: `j${n}` },
];
const banyak = (n, isi) => Array.from({ length: n }, (_, i) => giliran(i, isi)).flat();
const utuh = (pesan) => pesan.every((m, i) => (m.role !== 'tool' || (pesan[i - 1]?.tool_calls || []).some((c) => c.id === m.tool_call_id))
  && (!m.tool_calls || pesan[i + 1]?.role === 'tool'));

describe('gemaPercakapan', () => {
  test('konstanta', () => {
    expect(p.GILIRAN_DISIMPAN).toBe(12);
    expect(p.UMUR_MS).toBe(2 * 60 * 60 * 1000);
  });

  test('12 giliran tersimpan utuh; 13 dipotong ke separuh terbaru', () => {
    p.simpan(1, 'a', banyak(12));
    expect(p.jumlahGiliran(1, 'a')).toBe(12);
    p.simpan(1, 'b', banyak(13));
    expect(p.jumlahGiliran(1, 'b')).toBe(6);
  });

  test('muat -> array yang sama persis dikembalikan', () => {
    const pesan = banyak(3);
    p.simpan(2, 'a', pesan);
    expect(p.ambil(2, 'a')).toBe(p.ambil(2, 'a'));
    expect(p.ambil(2, 'a')).toHaveLength(pesan.length);
  });

  test('riwayat besar dipangkas di awal giliran sampai <= 60% anggaran', () => {
    const besar = banyak(10, 'y'.repeat(4000));
    p.simpan(3, 'a', besar);
    const hasil = p.ambil(3, 'a');
    expect(JSON.stringify(hasil).length).toBeLessThanOrEqual(p.ANGGARAN_KARAKTER * 0.6);
    expect(hasil[0].role).toBe('user');
    expect(utuh(hasil)).toBe(true);
    expect(hasil.at(-1).content).toBe('j9');
  });

  test('sisakan ikut dihitung', () => {
    p.simpan(4, 'a', banyak(5, 'y'.repeat(2000)));
    const ukuran = JSON.stringify(p.ambil(4, 'a')).length;
    expect(ukuran).toBeLessThan(p.ANGGARAN_KARAKTER);
    const hasil = p.ambil(4, 'a', { sisakan: p.ANGGARAN_KARAKTER });
    expect(hasil.length).toBeLessThan(20);
    expect(hasil[0].role).toBe('user');
  });

  test('satu giliran raksasa tidak pernah dibuang seluruhnya', () => {
    p.simpan(5, 'a', giliran(0, 'z'.repeat(40000)));
    expect(p.ambil(5, 'a')).toHaveLength(4);
  });
});
