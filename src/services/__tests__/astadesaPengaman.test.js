/**
 * Pengaman penyusuran ASTA DESA:
 *  - hasil yang jauh lebih buruk (halaman gagal) tidak menimpa potret lama;
 *  - kegagalan 502 beruntun mengerem, lalu menyerah dan beristirahat.
 */

process.env.ASTADESA_POTRET = '0';
process.env.ASTADESA_TOKEN = 'uji';

jest.mock('axios');
const axios = require('axios');
const asta = require('../astadesa.service');

const halaman = (p, ukuran = 200, last = 3) => ({
  data: {
    data: Array.from({ length: ukuran }, (_, i) => ({ id: (p - 1) * ukuran + i + 1 })),
    meta: { last_page: last, total: last * ukuran }
  }
});
const galat = (status) => Object.assign(new Error(`status ${status}`), { response: { status, headers: {} } });

beforeEach(() => axios.get.mockReset());
afterEach(() => jest.useRealTimers());

test('penyusuran dengan halaman gagal tidak menimpa potret lama yang utuh', async () => {
  axios.get.mockImplementation((url, { params }) => Promise.resolve(halaman(params.page)));
  const utuh = await asta.ambilSemua('/uji-a', {}, { force: true });
  expect(utuh.terbaca).toBe(600);

  // Halaman 2–3 gagal (404: bukan galat sesaat, langsung dihitung gagal).
  axios.get.mockImplementation((url, { params }) =>
    params.page === 1 ? Promise.resolve(halaman(1)) : Promise.reject(galat(404))
  );
  const kedua = await asta.ambilSemua('/uji-a', {}, { force: true });
  expect(kedua.terbaca).toBe(600);
  expect(kedua).toBe(utuh);
});

// Waktu palsu di masa lalu: `remSampai` di service bersifat global, jadi jam
// palsu tidak boleh melampaui jam nyata yang dipakai tes sesudahnya.
const jamPalsu = (iso) => jest.useFakeTimers({ now: new Date(iso) });
const majuSampai = async (selesai, langkahMs = 5000, maks = 2000) => {
  for (let i = 0; i < maks && !selesai(); i += 1) await jest.advanceTimersByTimeAsync(langkahMs);
};

test('502 mundur 1-2-4-8 menit lalu menyerah, dan tidak langsung mulai lagi', async () => {
  jamPalsu('2026-01-01T03:00:00Z');
  axios.get.mockImplementation((url, { params }) =>
    params.page === 1 ? Promise.resolve(halaman(1, 200, 50)) : Promise.reject(galat(502))
  );
  let hasil;
  const p = asta.ambilSemua('/uji-b', {}, { force: true }).then(
    (v) => (hasil = { v }),
    (e) => (hasil = { e })
  );
  await jest.advanceTimersByTimeAsync(59 * 1000);
  // Halaman 1 + satu 502; menunggu menit pertama, tidak menembak lagi.
  expect(axios.get.mock.calls.length).toBe(2);
  await majuSampai(() => hasil);
  await p;
  expect(hasil.e?.tidakSehat).toBe(true);
  // Halaman 1 + percobaan awal + 4 percobaan setelah jeda 1, 2, 4, 8 menit.
  expect(axios.get.mock.calls.length).toBe(6);

  const lagi = await asta.ambilSemua('/uji-b', {}, { latar: true });
  expect(lagi.belum_siap).toBe(true);
  await expect(asta.ambilSemua('/uji-b', {})).rejects.toThrow(/ditunda/);
});

test('dua penyusuran bersamaan tetap satu permintaan dalam satu waktu', async () => {
  jamPalsu('2026-02-01T03:00:00Z');
  let aktif = 0;
  let puncak = 0;
  axios.get.mockImplementation((url, { params }) => {
    aktif += 1;
    puncak = Math.max(puncak, aktif);
    return new Promise((r) =>
      setTimeout(() => {
        aktif -= 1;
        r(halaman(params.page, 200, 4));
      }, 100)
    );
  });
  let n = 0;
  const a = asta.ambilSemua('/uji-c', {}, { force: true }).then(() => (n += 1));
  const b = asta.ambilSemua('/uji-d', {}, { force: true }).then(() => (n += 1));
  await majuSampai(() => n === 2, 50);
  await Promise.all([a, b]);
  expect(axios.get.mock.calls.length).toBe(8);
  expect(puncak).toBe(1);
});

test('/sensuses: penuh hanya 00.00–05.00 WIB, di luar itu hanya baris baru yang disusul', async () => {
  // Data urut terbaru dulu, seperti /admin/sensuses (id desc).
  let ids = Array.from({ length: 400 }, (_, i) => 400 - i);
  axios.get.mockImplementation((url, { params }) => {
    const awal = (params.page - 1) * 200;
    return Promise.resolve({
      data: {
        data: ids.slice(awal, awal + 200).map((id) => ({ id, kecamatan: 'A', desa: 'B' })),
        meta: { last_page: Math.ceil(ids.length / 200), total: ids.length }
      }
    });
  });
  const halamanDiminta = () => axios.get.mock.calls.map(([, { params }]) => params.page);

  // 10.00 WIB, belum ada potret: tidak ada satu pun permintaan sampai 00.00 WIB.
  jamPalsu('2026-03-01T03:00:00Z');
  const awal = await asta.ambilSemua('/sensuses', {}, { latar: true });
  expect(awal.belum_siap).toBe(true);
  await jest.advanceTimersByTimeAsync(13 * 60 * 60 * 1000 + 59 * 60 * 1000); // 23.59 WIB
  expect(axios.get).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(2 * 60 * 1000);
  const penuh = await asta.ambilSemua('/sensuses', {});
  expect(penuh.terbaca).toBe(400);
  expect(halamanDiminta()).toEqual([1, 2]);

  // 50 baris baru masuk; satu jam kemudian (potret basi, belum jatuh tempo
  // penuh): hanya halaman 1 yang diminta.
  ids = [...Array.from({ length: 50 }, (_, i) => 450 - i), ...ids];
  axios.get.mockClear();
  await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
  const susul = await asta.ambilSemua('/sensuses', {}, { force: true });
  expect(halamanDiminta()).toEqual([1]);
  expect(susul.terbaca).toBe(450);
  expect(susul.rows[0].id).toBe(450);
  expect(susul.disusun_pada).toBe(penuh.disusun_pada);

  // 21 jam kemudian (22.00 WIB): penuh jatuh tempo tetapi menunggu jendela;
  // sementara itu hanya kepala yang disusul.
  axios.get.mockClear();
  await jest.advanceTimersByTimeAsync(21 * 60 * 60 * 1000);
  const latar = await asta.ambilSemua('/sensuses', {}, { latar: true });
  expect(latar.basi).toBe(true);
  await jest.advanceTimersByTimeAsync(1000);
  expect(halamanDiminta()).toEqual([1]);
  await jest.advanceTimersByTimeAsync(2 * 60 * 60 * 1000); // lewat 00.00 WIB
  expect(halamanDiminta()).toEqual([1, 1, 2, 3]);
  const baru = await asta.ambilSemua('/sensuses', {});
  expect(baru.terbaca).toBe(450);
  expect(baru.disusun_pada).not.toBe(penuh.disusun_pada);
});
