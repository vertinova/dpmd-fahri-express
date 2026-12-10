/**
 * Foto presensi pegawai hanya boleh dilihat superadmin (keputusan user 10 Des 2026).
 * Dipasang di rute /admin absensi pegawai: respons untuk admin lain (mis. Sekretariat)
 * dibuang kunci foto_masuk/foto_keluar-nya di semua kedalaman, sehingga endpoint
 * admin mana pun — sekarang atau yang ditambahkan nanti — tidak membocorkan foto.
 */
const KUNCI_FOTO = new Set(['foto_masuk', 'foto_keluar']);

function hapusFoto(v) {
  if (Array.isArray(v)) return v.map(hapusFoto);
  // Hanya objek polos (baris Prisma/JSON); Date, BigInt, Buffer dibiarkan apa adanya.
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (!KUNCI_FOTO.has(k)) o[k] = hapusFoto(x);
    return o;
  }
  return v;
}

// req.user baru diisi middleware auth di rute, jadi peran diperiksa saat res.json dipanggil.
function sembunyikanFotoPresensi(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => json(req.user?.role === 'superadmin' ? body : hapusFoto(body));
  next();
}

module.exports = { sembunyikanFotoPresensi, hapusFoto };
