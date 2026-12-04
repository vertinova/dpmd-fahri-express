/**
 * Kelola akun presensi perangkat desa oleh Bidang Pemerintahan Desa.
 *
 * Akun perangkat (role perangkat_desa) dibuat otomatis saat login NIPD pertama,
 * jadi daftar di sini berangkat dari APARATUR yang berhak login (aktif,
 * terverifikasi, ber-NIPD), bukan dari tabel users: yang belum pernah login
 * pun ikut tampil sebagai "belum aktivasi" agar Pemdes bisa menagih desanya.
 */

const bcrypt = require('bcryptjs');
const prisma = require('../config/prisma');
const logger = require('../utils/logger');
const { SANDI_DEFAULT_PERANGKAT } = require('../config/sandiDefault');
const { invalidateRoleCache } = require('../middlewares/auth');
const duaLangkah = require('../services/duaLangkah.service');
const ActivityLogger = require('../utils/activityLogger');

// Sama dengan syarat loginPerangkatDesa (auth.controller.js).
const SYARAT_LOGIN = {
  status: 'Aktif',
  status_verifikasi: 'terverifikasi',
  AND: [{ nipd: { not: null } }, { nipd: { not: '' } }],
};
const BATAS_HASIL = 1500;
const BAGIAN_RESET = ['sandi', 'hp', '2fa'];

const idBesar = (nilai) => (/^\d+$/.test(String(nilai ?? '')) ? BigInt(String(nilai)) : null);

const statusAkun = (akun, aktif2fa) => {
  if (!akun) return 'belum_aktivasi';
  if (akun.is_active === false) return 'nonaktif';
  return aktif2fa ? 'aktif' : 'belum_2fa';
};

const catat = (req, target, description, newValue) =>
  ActivityLogger.log({
    userId: BigInt(String(req.user.id)),
    userName: req.user.name,
    userRole: req.user.role,
    module: 'akun_perangkat_desa',
    action: 'update',
    entityType: 'users',
    entityId: target.id,
    entityName: target.name,
    description,
    newValue,
    ipAddress: ActivityLogger.getIpFromRequest(req),
    userAgent: ActivityLogger.getUserAgentFromRequest(req),
  }).catch(() => {});

/** Akun sasaran, dan pastikan memang akun perangkat desa. */
const cariAkun = async (userId) => {
  const id = idBesar(userId);
  if (!id) return null;
  const u = await prisma.users.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, is_active: true },
  });
  return u?.role === 'perangkat_desa' ? u : null;
};

module.exports = {
  /**
   * GET /api/pemdes/akun-perangkat?kecamatan_id=&desa_id=&q=
   * Wajib salah satu: desa, kecamatan, atau kata kunci >= 3 huruf (nama/NIPD).
   */
  async daftar(req, res) {
    try {
      const desaId = idBesar(req.query.desa_id);
      const kecamatanId = idBesar(req.query.kecamatan_id);
      const q = String(req.query.q || '').trim();
      if (!desaId && !kecamatanId && q.length < 3) {
        return res.status(400).json({ success: false, message: 'Pilih kecamatan/desa atau ketik minimal 3 huruf nama/NIPD' });
      }

      const where = { ...SYARAT_LOGIN };
      if (desaId) where.desa_id = desaId;
      else if (kecamatanId) where.desas = { kecamatan_id: kecamatanId };
      if (q.length >= 3) where.OR = [{ nama_lengkap: { contains: q } }, { nipd: { startsWith: q.replace(/\D/g, '') || q } }];

      const rows = await prisma.aparatur_desa.findMany({
        where,
        select: {
          id: true, nama_lengkap: true, jabatan: true, nipd: true,
          desas: { select: { id: true, nama: true, kecamatans: { select: { id: true, nama: true } } } },
          users: { select: { id: true, is_active: true, device_id: true, last_active_at: true, created_at: true } },
        },
        orderBy: [{ desa_id: 'asc' }, { nama_lengkap: 'asc' }],
        take: BATAS_HASIL,
      });

      const idAkun = rows.map((r) => r.users?.id).filter(Boolean);
      const totp = idAkun.length
        ? await prisma.user_totp.findMany({ where: { user_id: { in: idAkun }, aktif_at: { not: null } }, select: { user_id: true } })
        : [];
      const ada2fa = new Set(totp.map((t) => String(t.user_id)));

      const ringkasan = { total: 0, belum_aktivasi: 0, belum_2fa: 0, aktif: 0, nonaktif: 0 };
      const data = rows.map((r) => {
        const u = r.users;
        const aktif2fa = u ? ada2fa.has(String(u.id)) : false;
        const status = statusAkun(u, aktif2fa);
        ringkasan.total += 1;
        ringkasan[status] += 1;
        return {
          aparatur_id: r.id,
          nama: r.nama_lengkap,
          jabatan: r.jabatan,
          nipd: r.nipd,
          desa: r.desas ? { id: String(r.desas.id), nama: r.desas.nama } : null,
          kecamatan: r.desas?.kecamatans ? { id: String(r.desas.kecamatans.id), nama: r.desas.kecamatans.nama } : null,
          status,
          akun: u
            ? {
                id: String(u.id),
                is_active: u.is_active !== false,
                hp_terdaftar: Boolean(u.device_id),
                dua_langkah_aktif: aktif2fa,
                terakhir_aktif: u.last_active_at,
                dibuat: u.created_at,
              }
            : null,
        };
      });

      return res.json({ success: true, data, ringkasan, terpotong: rows.length === BATAS_HASIL });
    } catch (error) {
      logger.error('Gagal memuat akun perangkat desa:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat akun perangkat desa' });
    }
  },

  /**
   * POST /api/pemdes/akun-perangkat/:userId/reset  { bagian: ['sandi','hp','2fa'] }
   * sandi -> kembali ke sandi awal (wajib ganti saat login), hp -> lepas HP
   * terdaftar, 2fa -> Google Authenticator dipasang ulang saat login berikutnya.
   */
  async reset(req, res) {
    try {
      const bagian = Array.isArray(req.body?.bagian) ? [...new Set(req.body.bagian)] : [];
      if (!bagian.length || bagian.some((b) => !BAGIAN_RESET.includes(b))) {
        return res.status(400).json({ success: false, message: 'Pilih bagian yang direset: sandi, hp, dan/atau 2fa' });
      }
      const target = await cariAkun(req.params.userId);
      if (!target) return res.status(404).json({ success: false, message: 'Akun perangkat desa tidak ditemukan' });

      const data = { updated_at: new Date() };
      if (bagian.includes('sandi')) data.password = await bcrypt.hash(SANDI_DEFAULT_PERANGKAT, 10);
      if (bagian.includes('hp')) data.device_id = null;
      await prisma.users.update({ where: { id: target.id }, data });
      if (bagian.includes('2fa')) await duaLangkah.reset(target.id);
      invalidateRoleCache(target.id);

      const label = { sandi: 'sandi', hp: 'HP', '2fa': '2FA' };
      const teks = bagian.map((b) => label[b]).join(', ');
      logger.info(`Reset akun perangkat desa ${target.email} (${teks}) oleh user ${req.user.id}`);
      catat(req, target, `${req.user.name} mereset ${teks} akun perangkat desa "${target.name}"`, { bagian });

      return res.json({ success: true, message: `Berhasil mereset ${teks} akun ${target.name}` });
    } catch (error) {
      logger.error('Gagal mereset akun perangkat desa:', error);
      return res.status(500).json({ success: false, message: 'Gagal mereset akun' });
    }
  },

  /** PATCH /api/pemdes/akun-perangkat/:userId/status  { is_active } */
  async ubahStatus(req, res) {
    try {
      if (typeof req.body?.is_active !== 'boolean') {
        return res.status(400).json({ success: false, message: 'is_active wajib true/false' });
      }
      const target = await cariAkun(req.params.userId);
      if (!target) return res.status(404).json({ success: false, message: 'Akun perangkat desa tidak ditemukan' });

      const aktif = req.body.is_active;
      await prisma.users.update({ where: { id: target.id }, data: { is_active: aktif, updated_at: new Date() } });
      // Tanpa ini token lama akun nonaktif masih diterima sampai cache peran kedaluwarsa.
      invalidateRoleCache(target.id);

      logger.info(`${aktif ? 'Aktifkan' : 'Nonaktifkan'} akun perangkat desa ${target.email} oleh user ${req.user.id}`);
      catat(req, target, `${req.user.name} ${aktif ? 'mengaktifkan' : 'menonaktifkan'} akun perangkat desa "${target.name}"`, { is_active: aktif });

      return res.json({ success: true, message: aktif ? 'Akun diaktifkan' : 'Akun dinonaktifkan' });
    } catch (error) {
      logger.error('Gagal mengubah status akun perangkat desa:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengubah status akun' });
    }
  },
};
