/** Controller SSE Gema: token lalu selesai, dengan req/res tiruan. */

jest.mock('../gemaLLM.service', () => ({
  jawab: jest.fn(async (teks, pelaku, sesi, opsi) => {
    opsi.onToken('Halo');
    return { maksud: 'desa', kalimat: 'Halo', total: 1 };
  }),
  tersedia: () => true,
}));
jest.mock('../gemaBelajar.service', () => ({ catat: jest.fn(async () => null) }));
jest.mock('../gemaKamus.service', () => ({ muatKamus: jest.fn(async () => ({ kecamatan: [], desa: [] })) }));
jest.mock('../gemaAkunPegawai.service', () => ({ jalankanSetelUlangSandi: jest.fn() }));

const { EventEmitter } = require('events');
const { tanyaAlir } = require('../../controllers/gema.controller');

const buatRes = () => {
  const res = new EventEmitter();
  res.out = '';
  res.flushes = 0;
  res.writableEnded = false;
  res.status = () => res;
  res.set = () => res;
  res.flushHeaders = jest.fn();
  res.write = (s) => { res.out += s; };
  res.flush = () => { res.flushes += 1; };
  res.end = () => { res.writableEnded = true; };
  return res;
};

test('tanyaAlir mengirim event token lalu selesai', async () => {
  const res = buatRes();
  await tanyaAlir({ body: { teks: 'halo', sesi: 's1' }, user: { id: 1 } }, res);

  expect(res.flushHeaders).toHaveBeenCalled();
  expect(res.flushes).toBeGreaterThan(0);
  expect(res.out.indexOf('event: token')).toBeGreaterThanOrEqual(0);
  expect(res.out.indexOf('event: selesai')).toBeGreaterThan(res.out.indexOf('event: token'));
  expect(res.writableEnded).toBe(true);
});

test('lampiran tidak valid via tanyaAlir -> event galat spesifik', async () => {
  const res = buatRes();
  await tanyaAlir({ body: { teks: 'ringkas', lampiran: { jenis: 'video', isi: 'x' } }, user: { id: 1 } }, res);

  expect(res.out).toContain('event: galat');
  expect(res.out).toContain('Lampiran tidak valid');
  expect(res.out).not.toContain('event: selesai');
});

test('teks kosong + lampiran diterima dan memakai teks bawaan', async () => {
  const { jawab } = require('../gemaLLM.service');
  const res = buatRes();
  await tanyaAlir({ body: { teks: '', lampiran: { nama: 'a.txt', jenis: 'teks', isi: 'halo' } }, user: { id: 1 } }, res);

  expect(res.out).toContain('event: selesai');
  expect(jawab.mock.calls.at(-1)[0]).toBe('Tolong ringkas isi lampiran ini.');
  expect(jawab.mock.calls.at(-1)[3].lampiran).toMatchObject({ nama: 'a.txt', isi: 'halo' });
});
