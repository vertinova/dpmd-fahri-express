/** Lapis model Gema: loop alat, SSE, dan jatuh ke mesin cadangan. fetch, mesin, kamus, dan data di-mock. */

jest.mock('../gemaMesin.service', () => ({
  jawab: jest.fn(async () => ({
    maksud: 'desa', kalimat: 'Ada 2 desa', judul: 'Desa', kolom: ['nama'], baris: [{ nama: 'A' }, { nama: 'B' }], total: 2,
  })),
  pencarianMenyeluruh: jest.fn(),
}));
jest.mock('../gemaKamus.service', () => ({
  muatKamus: jest.fn(async () => ({ kecamatan: [{}], desa: [{}, {}] })),
}));
jest.mock('../gemaBelajar.service', () => ({ contohUntuk: jest.fn(async () => '') }));
jest.mock('../gemaAkunPegawai.service', () => ({ cariAkun: jest.fn(), siapkanSetelUlangSandi: jest.fn() }));
jest.mock('../gemaData.service', () => ({
  cariTabel: jest.fn(),
  jalankanKueri: jest.fn(async () => ({ kolom: ['n'], baris: [{ n: 1 }], total: 1 })),
}));

process.env.GEMA_LLM_URL = 'http://llm.test/v1';
const mesin = require('../gemaMesin.service');
const llm = require('../gemaLLM.service');

const sse = (...delta) => {
  const teks = `${delta.map((d) => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`).join('')}data: [DONE]\n\n`;
  return new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(teks)); c.close(); },
  }));
};
// Argumen dipecah ke dua delta, seperti aliran sungguhan.
const panggilan = (args) => [
  { tool_calls: [{ index: 0, id: 'c1', function: { name: 'cari_desa', arguments: args.slice(0, 5) } }] },
  { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] },
];

describe('gemaLLM', () => {
  afterEach(() => { jest.clearAllMocks(); delete global.fetch; });

  test('tool_call lalu jawaban teks', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce(sse({ content: 'Sebentar ' }, ...panggilan('{"status_desa":"Mandiri"}')))
      .mockResolvedValueOnce(sse({ reasoning_content: 'mikir' }, { content: 'Ada ' }, { content: 'dua desa.' }));
    const onToken = jest.fn();
    const onReset = jest.fn();
    const jejak = { alat: [], sql: [] };

    const r = await llm.jawab('desa mandiri', { id: 1 }, null, { onToken, onReset, jejak });

    expect(r.ditenagai).toBe('model');
    expect(r.kalimat).toBe('Ada dua desa.');
    expect(r.baris).toHaveLength(2);
    expect(onToken).toHaveBeenCalledWith('Ada ');
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(mesin.jawab).toHaveBeenCalledWith('desa berstatus Mandiri');
    expect(jejak.alat).toEqual(['cari_desa']);
  });

  test('fetch melempar -> mesin-cadangan', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('putus'));
    const r = await llm.jawab('desa', { id: 1 });
    expect(r.ditenagai).toBe('mesin-cadangan');
  });

  test('signal sudah dibatalkan -> dilempar, tidak jatuh ke mesin', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('abort'));
    const kontrol = new AbortController();
    kontrol.abort();
    await expect(llm.jawab('desa', { id: 1 }, null, { signal: kontrol.signal })).rejects.toThrow();
  });

  test('tool_call terus-menerus -> mesin-cadangan', async () => {
    global.fetch = jest.fn(async () => sse(...panggilan('{}')));
    const r = await llm.jawab('desa', { id: 1 });
    expect(global.fetch).toHaveBeenCalledTimes(6);
    expect(r.ditenagai).toBe('mesin-cadangan');
  });

  test('bacaAliran menggabungkan argumen per index', async () => {
    const r = await llm.bacaAliran(sse(...panggilan('{"a":1}')));
    expect(r.toolCalls).toEqual([{ id: 'c1', name: 'cari_desa', arguments: '{"a":1}' }]);
  });

  describe('pisahUraian', () => {
    test('pemisah ---', () => {
      expect(llm.pisahUraian('Ini **ringkasan**.\n---\n# Judul\nisi')).toEqual({ kalimat: 'Ini ringkasan.', uraian: '# Judul\nisi' });
      expect(llm.pisahUraian('Ringkas.\n---\n').uraian).toBeUndefined();
    });

    test('tanpa pemisah tapi ada blok kode', () => {
      const kode = '```sql\nSELECT 1\n```';
      expect(llm.pisahUraian(`Pakai \`SELECT\`:\n${kode}`)).toEqual({ kalimat: 'Pakai SELECT:', uraian: kode });
      expect(llm.pisahUraian('```js\nx\n```').kalimat).toBe('Ini hasilnya.');
    });

    test('teks biasa', () => {
      expect(llm.pisahUraian('  Halo.  ')).toEqual({ kalimat: 'Halo.', uraian: undefined });
    });
  });

  describe('grafik & lampiran', () => {
    const tabel = () => mesin.jawab.mockResolvedValueOnce({
      maksud: 'desa', kalimat: 'Ada 2 desa', judul: 'Desa',
      kolom: [{ kunci: 'nama', label: 'Nama' }, { kunci: 'jumlah', label: 'Jumlah' }],
      baris: [{ nama: 'A', jumlah: '10' }, { nama: 'B', jumlah: '30' }], total: 2,
    });
    const panggil = (nama, args) => [{ tool_calls: [{ index: 0, id: 'g1', function: { name: nama, arguments: JSON.stringify(args) } }] }];
    const isiPesanTool = (panggilanKe) => JSON.parse(global.fetch.mock.calls[panggilanKe][1].body).messages.at(-1).content;

    test('alat data lalu buat_grafik -> respons punya grafik tanpa field tabel', async () => {
      tabel();
      global.fetch = jest.fn()
        .mockResolvedValueOnce(sse(...panggilan('{}')))
        .mockResolvedValueOnce(sse(...panggil('buat_grafik', { jenis: 'batang', kolom_label: 'nama', kolom_nilai: ['jumlah'], judul: 'Jumlah' })))
        .mockResolvedValueOnce(sse({ content: 'Ini grafiknya.\n---\n**Catatan** panjang' }));

      const r = await llm.jawab('grafik desa', { id: 1 });

      expect(r.grafik).toEqual({ jenis: 'batang', label: 'nama', nilai: ['jumlah'], judul: 'Jumlah' });
      expect(r.kalimat).toBe('Ini grafiknya.');
      expect(r.uraian).toBe('**Catatan** panjang');
      expect(r.berkas).toBeUndefined();
    });

    test('buat_grafik dengan kolom salah -> galat kembali ke model', async () => {
      tabel();
      global.fetch = jest.fn()
        .mockResolvedValueOnce(sse(...panggilan('{}')))
        .mockResolvedValueOnce(sse(...panggil('buat_grafik', { jenis: 'garis', kolom_label: 'nama', kolom_nilai: ['gaib'], judul: 'x' })))
        .mockResolvedValueOnce(sse({ content: 'Maaf.' }));

      const r = await llm.jawab('grafik desa', { id: 1 });

      expect(JSON.parse(isiPesanTool(2))).toEqual({ galat: 'kolom tidak ada', kolom_tersedia: ['nama', 'jumlah'] });
      expect(r.grafik).toBeUndefined();
    });

    test('buat_berkas tanpa tabel -> galat; analisis_tabel memakai angka dari tabel', async () => {
      global.fetch = jest.fn()
        .mockResolvedValueOnce(sse(...panggil('buat_berkas', { format: 'pdf', judul: 'x' })))
        .mockResolvedValueOnce(sse({ content: 'Belum ada.' }));
      await llm.jawab('buat pdf', { id: 1 });
      expect(JSON.parse(isiPesanTool(1)).galat).toMatch(/belum ada tabel/);

      tabel();
      global.fetch = jest.fn()
        .mockResolvedValueOnce(sse(...panggilan('{}')))
        .mockResolvedValueOnce(sse(...panggil('analisis_tabel', { kolom_nilai: 'jumlah', kolom_label: 'nama' })))
        .mockResolvedValueOnce(sse({ content: 'Totalnya 40.' }));
      await llm.jawab('analisis', { id: 1 });
      expect(JSON.parse(isiPesanTool(2)).jumlah).toBe(40);
    });

    test('lampiran muncul di pesan pengguna', async () => {
      global.fetch = jest.fn().mockResolvedValueOnce(sse({ content: 'Oke.' }));
      await llm.jawab('ringkas', { id: 1 }, null, { lampiran: { nama: 'a.txt', jenis: 'teks', isi: 'ISI RAHASIA', terpotong: true } });
      const pesan = JSON.parse(global.fetch.mock.calls[0][1].body).messages.at(-1).content;
      expect(pesan).toContain('Lampiran dari penanya: "a.txt" (dipotong, hanya bagian awal)');
      expect(pesan).toContain('<<<LAMPIRAN\nISI RAHASIA\nLAMPIRAN>>>');
      expect(pesan.endsWith('Pertanyaan: ringkas')).toBe(true);
    });
  });

  describe('mode ketik vs suara', () => {
    const badan = (n = 0) => JSON.parse(global.fetch.mock.calls[n][1].body);

    test('kepala pesan dan temperature mengikuti mode', async () => {
      global.fetch = jest.fn(async () => sse({ content: 'Halo.' }));
      await llm.jawab('hai', { id: 1 }, null, { mode: 'ketik' });
      await llm.jawab('hai', { id: 1 });
      expect(badan(0).messages.at(-1).content).toMatch(/^\[.* · diketik\]/);
      expect(badan(0).temperature).toBe(0.4);
      expect(badan(1).messages.at(-1).content).toMatch(/^\[.* · diucapkan\]/);
      expect(badan(1).temperature).toBe(0.2);
    });

    test('ketik: markdown utuh, kalimat polos, tanpa uraian', async () => {
      const md = '## Saran\n\n- **Pertama** cek data\n- Kedua\n\n```sql\nSELECT 1\n```';
      global.fetch = jest.fn(async () => sse({ content: md }));
      const r = await llm.jawab('diskusi', { id: 1 }, null, { mode: 'ketik' });
      expect(r.markdown).toBe(md);
      expect(r.uraian).toBeUndefined();
      expect(r.kalimat).toBe('Saran Pertama cek data Kedua (kode di layar)');
    });

    test('suara: tetap pisah --- dan tanpa markdown', async () => {
      global.fetch = jest.fn(async () => sse({ content: 'Ringkas.\n---\nUraian' }));
      const r = await llm.jawab('x', { id: 1 });
      expect(r).toMatchObject({ kalimat: 'Ringkas.', uraian: 'Uraian' });
      expect(r.markdown).toBeUndefined();
    });
  });

  describe('polos', () => {
    test('kode, tabel, judul, daftar, tebal', () => {
      expect(llm.polos('# Judul\n1. satu\n* dua\n__tiga__ `x`\n```js\nkode\n```\nakhir')).toBe('Judul satu dua tiga x (kode di layar) akhir');
      expect(llm.polos('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('a b 1 2');
    });

    test('dipotong 600 di batas kalimat, atau keras bila tak ada', () => {
      const kalimat = `${'a'.repeat(98)}. `;
      const r = llm.polos(kalimat.repeat(10));
      expect(r.length).toBeLessThanOrEqual(600);
      expect(r.endsWith('.')).toBe(true);
      const keras = llm.polos('b'.repeat(700));
      expect(keras).toBe(`${'b'.repeat(600)}…`);
    });
  });
});
