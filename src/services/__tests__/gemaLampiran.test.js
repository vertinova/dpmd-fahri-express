/** Lampiran Gema: validasi, pemotongan teks, dan pembacaan gambar lewat model visi (fetch di-mock). */

const { siapkan, MAKS_TEKS, MAKS_DATAURL } = require('../gemaLampiran.service');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('gemaLampiran.siapkan', () => {
  afterEach(() => { delete process.env.GEMA_VISI_URL; delete global.fetch; });

  test('tanpa lampiran -> null', async () => {
    expect(await siapkan(undefined)).toBeNull();
    expect(await siapkan(null)).toBeNull();
  });

  test.each([
    ['bukan objek', 'x'],
    ['jenis salah', { jenis: 'video', isi: 'a' }],
    ['isi kosong', { jenis: 'teks', isi: '' }],
    ['isi bukan string', { jenis: 'teks', isi: 5 }],
  ])('tidak valid: %s -> 400', async (_n, lampiran) => {
    await expect(siapkan(lampiran)).rejects.toMatchObject({ status: 400, message: 'Lampiran tidak valid' });
  });

  test('teks dipotong di 16000 dan ditandai', async () => {
    const r = await siapkan({ nama: 'a.txt', jenis: 'teks', isi: 'x'.repeat(MAKS_TEKS + 5) });
    expect(r.isi).toHaveLength(MAKS_TEKS);
    expect(r.terpotong).toBe(true);
    expect((await siapkan({ jenis: 'teks', isi: 'pendek' }))).toEqual({ nama: 'lampiran', jenis: 'teks', isi: 'pendek', terpotong: false });
  });

  test('gambar: format salah, terlalu besar, visi belum aktif', async () => {
    await expect(siapkan({ jenis: 'gambar', isi: 'data:image/gif;base64,AAAA' })).rejects.toMatchObject({ status: 400, message: 'Format gambar tidak didukung' });
    await expect(siapkan({ jenis: 'gambar', isi: `data:image/png;base64,${'A'.repeat(MAKS_DATAURL)}` })).rejects.toMatchObject({ status: 400, message: 'Gambar terlalu besar (maks 5 MB)' });
    await expect(siapkan({ jenis: 'gambar', isi: PNG })).rejects.toMatchObject({ status: 503 });
  });

  test('gambar dibaca lewat model visi', async () => {
    process.env.GEMA_VISI_URL = 'http://visi.test/v1/';
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: ' judul: Laporan ' } }] }) }));
    const r = await siapkan({ nama: 'f.png', jenis: 'gambar', isi: PNG });
    expect(global.fetch.mock.calls[0][0]).toBe('http://visi.test/v1/chat/completions');
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).messages[0].content[1].image_url.url).toBe(PNG);
    expect(r.isi).toBe('[Isi gambar dibaca AI]\njudul: Laporan');
    expect(r.jenis).toBe('gambar');
  });

  test('visi gagal -> 502', async () => {
    process.env.GEMA_VISI_URL = 'http://visi.test/v1';
    global.fetch = jest.fn(async () => ({ ok: false, status: 500 }));
    await expect(siapkan({ jenis: 'gambar', isi: PNG })).rejects.toMatchObject({ status: 502 });
  });
});
