/** Foto presensi pegawai di rute admin hanya untuk superadmin. */
const { sembunyikanFotoPresensi } = require('../sembunyikanFotoPresensi');

const kirim = (role, body) => {
  let terkirim;
  const req = { user: role ? { role } : undefined };
  const res = { json: (b) => { terkirim = b; return res; } };
  sembunyikanFotoPresensi(req, res, () => {});
  res.json(body);
  return terkirim;
};

const tanggal = new Date('2026-12-10T00:00:00Z');
const contoh = () => ({
  success: true,
  data: {
    records: [{ id: 5n, tanggal, foto_masuk: 'uploads/absensi/1_masuk_1.jpg', foto_keluar: 'uploads/absensi/1_keluar_2.jpg', jam_masuk: tanggal }],
    grouped: { '2026-12-10': [{ foto_masuk: 'a.jpg', user: { name: 'X', avatar: 'av.jpg' } }] },
  },
});

describe('sembunyikanFotoPresensi', () => {
  test('admin Sekretariat tidak menerima foto di kedalaman mana pun', () => {
    const b = kirim('sekretariat', contoh());
    expect(JSON.stringify(b, (k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toMatch(/foto_(masuk|keluar)/);
    // Data lain tetap utuh, termasuk BigInt, Date, dan avatar pengguna.
    expect(b.data.records[0].id).toBe(5n);
    expect(b.data.records[0].tanggal).toBe(tanggal);
    expect(b.data.grouped['2026-12-10'][0].user.avatar).toBe('av.jpg');
  });

  test('superadmin tetap menerima foto', () => {
    expect(kirim('superadmin', contoh()).data.records[0].foto_masuk).toBe('uploads/absensi/1_masuk_1.jpg');
  });

  test('tanpa req.user (belum login) juga disembunyikan', () => {
    expect(kirim(undefined, contoh()).data.records[0].foto_masuk).toBeUndefined();
  });
});
