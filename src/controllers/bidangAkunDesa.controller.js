/**
 * Pembuatan akun operasional desa oleh staf bidang DPMD.
 *
 * Bedanya dengan desaAdmin.controller.js — yang dipakai Admin Desa — ada dua:
 *
 *   1. Cakupan wilayah TERBUKA. Admin Desa terkunci ke desa_id-nya sendiri;
 *      staf bidang memilih desa mana pun se-kabupaten lewat dropdown.
 *   2. Cakupan fitur TERKUNCI. Admin Desa boleh mencentang seluruh katalog;
 *      staf bidang hanya boleh menyentuh fitur milik bidangnya (lihat
 *      config/bidangDesaPermissions.js).
 *
 * Konsekuensi dari (2): penyimpanan hak akses TIDAK boleh "hapus semua lalu
 * tulis ulang". Satu akun desa bisa memegang fitur lintas bidang, dan staf
 * bidang tidak pernah melihat fitur di luar wewenangnya — menghapusnya berarti
 * mencabut akses yang bahkan tidak muncul di layarnya. Semua penulisan di sini
 * lewat mergePermissions().
 */

const bcrypt = require('bcryptjs');
const prisma = require('../config/prisma');
const logger = require('../utils/logger');
const {
  getAllowedPermissionKeys,
  getCorePermissionKeys,
  getPermissionCatalog,
  mergePermissions,
  resolveModul,
} = require('../config/bidangDesaPermissions');
const { DESA_PERMISSIONS } = require('../config/desaPermissions');
const { normalizePhone } = require('../config/desaProfile');
const { SANDI_DEFAULT } = require('../config/sandiDefault');
const {
  BATAS_OPERATOR_KECAMATAN,
  KECAMATAN_PERMISSION_LINTAS_BIDANG,
  kecamatanKeysUntukModul,
} = require('../config/kecamatanPermissions');
const { invalidateKecamatanAkses } = require('../middlewares/kecamatanPermission');
const { periksaTemplate, susunEmail, TEMPLATE_BAWAAN, TOKEN_TEMPLATE } = require('../config/templateAkunDesa');
const { invalidateDesaPermissions } = require('../middlewares/desaPermission');
const ActivityLogger = require('../utils/activityLogger');
const { invalidateRoleCache } = require('../middlewares/auth');
const duaLangkah = require('../services/duaLangkah.service');

const LOG_MODULE = 'manajemen_akun_desa';

// Akun yang dibuat di sini selalu akun operasional desa — bukan admin_desa.
// Staf bidang membuatkan petugas, bukan menunjuk pengelola akun desa.
const MANAGED_ROLE = 'desa';
const MIN_PASSWORD_LENGTH = 6;

/**
 * Batas aman satu kali pembuatan massal.
 *
 * Kabupaten Bogor punya ~416 desa/kelurahan, jadi satu putaran se-kabupaten
 * masih di bawah batas ini. Batasnya tetap dipasang supaya satu permintaan
 * tidak pernah berubah menjadi ribuan INSERT bila daftar desa bertambah.
 */
const BATAS_GENERATE = 600;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const badRequest = (res, message) => res.status(400).json({ success: false, message });
const notFound = (res, message) => res.status(404).json({ success: false, message });

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  jabatan_desa: true,
  no_hp: true,
  desa_id: true,
  kecamatan_id: true,
  is_active: true,
  last_active_at: true,
  created_at: true,
  updated_at: true,
  desa_user_permissions: { select: { permission_key: true } },
};

/**
 * Ambil identitas desa untuk sekumpulan akun.
 *
 * `users.desa_id` di skema hanya kolom biasa — TIDAK ada relasi Prisma ke
 * `desas` (lihat model users di schema.prisma; yang punya relasi hanya
 * pegawai dan desa_user_permissions). Jadi nama desa tidak bisa ikut lewat
 * `select`, dan harus diambil dalam satu query terpisah lalu disambungkan.
 * Satu query untuk semua akun, bukan per akun, supaya daftar tidak jadi N+1.
 */
const muatPetaDesa = async (users) => {
  const ids = [
    ...new Set(
      users
        .map((u) => u.desa_id)
        .filter((id) => id !== null && id !== undefined)
        .map((id) => String(id)),
    ),
  ];
  if (ids.length === 0) return new Map();

  const desas = await prisma.desas.findMany({
    where: { id: { in: ids.map((id) => BigInt(id)) } },
    select: {
      id: true,
      nama: true,
      status_pemerintahan: true,
      kecamatans: { select: { id: true, nama: true } },
    },
  });

  return new Map(
    desas.map((d) => [
      String(d.id),
      {
        id: String(d.id),
        nama: d.nama,
        status_pemerintahan: d.status_pemerintahan,
        kecamatan: d.kecamatans ? { id: String(d.kecamatans.id), nama: d.kecamatans.nama } : null,
      },
    ]),
  );
};

const logAksi = (req, { action, target, description, oldValue = null, newValue = null }) => {
  ActivityLogger.log({
    userId: BigInt(String(req.user.id)),
    userName: req.user.name,
    userRole: req.user.role,
    module: LOG_MODULE,
    action,
    entityType: 'users',
    entityId: target?.id ?? null,
    entityName: target?.name ?? null,
    description,
    oldValue,
    newValue,
    ipAddress: ActivityLogger.getIpFromRequest(req),
    userAgent: ActivityLogger.getUserAgentFromRequest(req),
  }).catch(() => {});
};

/**
 * Bentuk akun untuk frontend.
 *
 * `permissions` adalah SELURUH hak akses akun itu, termasuk milik bidang lain —
 * staf perlu melihatnya supaya paham akun ini sudah dipakai untuk apa. Sedangkan
 * `permissions_dikelola` adalah bagian yang boleh ia ubah; sisanya dirender
 * sebagai keterangan yang tidak bisa dicentang.
 */
const serializeUser = (user, allowedKeys, petaDesa = new Map()) => {
  const semua = (user.desa_user_permissions || []).map((p) => p.permission_key);
  const desaId = user.desa_id === null || user.desa_id === undefined ? null : String(user.desa_id);
  return {
    id: String(user.id),
    name: user.name,
    email: user.email,
    role: user.role,
    jabatan_desa: user.jabatan_desa || null,
    no_hp: user.no_hp || null,
    desa_id: desaId,
    desa: desaId ? petaDesa.get(desaId) || null : null,
    is_active: user.is_active,
    last_active_at: user.last_active_at || null,
    created_at: user.created_at,
    updated_at: user.updated_at,
    permissions: semua,
    permissions_dikelola: semua.filter((key) => allowedKeys.includes(key)),
    permissions_bidang_lain: semua.filter((key) => !allowedKeys.includes(key)),
  };
};

/** Ambil akun target dan pastikan ia benar-benar akun operasional desa. */
const findAkunDesa = async (id) => {
  let userId;
  try {
    userId = BigInt(String(id));
  } catch {
    return null;
  }
  const user = await prisma.users.findUnique({ where: { id: userId }, select: USER_SELECT });
  if (!user || user.role !== MANAGED_ROLE) return null;
  return user;
};

const ROLE_KECAMATAN = 'kecamatan';

const AKUN_KECAMATAN_SELECT = {
  id: true,
  name: true,
  email: true,
  kecamatan_id: true,
  is_active: true,
  last_active_at: true,
  created_at: true,
  password: true,
};

const serializeAkunKecamatan = (u) => ({
  id: String(u.id),
  name: u.name,
  email: u.email,
  is_active: u.is_active,
  last_active_at: u.last_active_at || null,
});

/** Aktif dulu, lalu yang paling baru dipakai, lalu yang paling lama dibuat. */
const urutAkunKecamatan = (a, b) =>
  Number(b.is_active) - Number(a.is_active) ||
  (b.last_active_at?.getTime?.() || 0) - (a.last_active_at?.getTime?.() || 0) ||
  (a.created_at?.getTime?.() || 0) - (b.created_at?.getTime?.() || 0);

const izinKecamatan = (u) => (u.kecamatan_user_permissions || []).map((p) => p.permission_key);

/**
 * Ambil akun kecamatan beserta hash & plain_password-nya.
 *
 * Akun UTAMA selalu boleh (lihat & reset sandi). OPERATOR hanya bila ia
 * memegang fitur kecamatan milik bidang yang sedang membuka halaman ini —
 * operator Kelembagaan bukan urusan staf Bankeu.
 */
const findAkunKecamatan = async (id, modulSlug = null) => {
  let userId;
  try {
    userId = BigInt(String(id));
  } catch {
    return null;
  }
  const user = await prisma.users.findUnique({
    where: { id: userId },
    select: {
      ...AKUN_KECAMATAN_SELECT,
      plain_password: true,
      role: true,
      operator_kecamatan: true,
      jabatan_desa: true,
      kecamatan_user_permissions: { select: { permission_key: true } },
    },
  });
  if (!user || user.role !== ROLE_KECAMATAN) return null;
  if (!user.operator_kecamatan) return user;
  const fiturBidang = kecamatanKeysUntukModul(modulSlug);
  return izinKecamatan(user).some((k) => fiturBidang.includes(k)) ? user : null;
};

const parseBigId = (nilai) => {
  try {
    const id = BigInt(String(nilai));
    return id > 0n ? id : null;
  } catch {
    return null;
  }
};

/**
 * ── Pembuatan massal akun operator ──────────────────────────────────────────
 *
 * Banyak desa tidak kunjung punya operator untuk satu fitur, dan membuatkannya
 * satu per satu lewat form berarti ratusan kali mengetik nama, email, dan
 * sandi. Yang dibuat di sini sengaja seragam: nama sementara, sandi bawaan,
 * dan email dari satu template — identitas aslinya diisi operatornya sendiri
 * saat login pertama, berbarengan dengan layar wajib ganti sandi.
 *
 * Aturan yang tidak boleh dilanggar: JANGAN PERNAH MENIMPA. Akun yang sudah
 * ada tidak pernah diubah. Desa yang sudah punya operator fitur ini TETAP
 * dibuatkan akun dari template (satu desa boleh punya beberapa operator,
 * mis. operator desa umum + operator khusus BUMDes). Yang dilewati hanya desa
 * yang akun dengan email template itu sudah ada — sehingga Generate aman
 * ditekan berulang tanpa melahirkan akun ganda.
 */

/**
 * Hitung rencana: desa mana yang akan dibuatkan akun, dengan email apa, dan
 * yang mana dilewati beserta alasannya.
 *
 * Pratinjau dan eksekusi memakai fungsi yang SAMA. Kalau keduanya menghitung
 * sendiri-sendiri, daftar yang dilihat staf sebelum menekan tombol bisa
 * berbeda dari yang benar-benar dibuat — dan justru daftar itulah yang ia
 * pakai untuk memutuskan.
 */
const susunRencanaGenerate = async (req) => {
  const modul = resolveModul(req.modulAkunDesa);
  if (!modul) {
    return {
      error:
        'Pembuatan massal hanya tersedia dari halaman fitur, misalnya tab Bantuan Keuangan atau BUMDes.',
    };
  }

  const core = getCorePermissionKeys(req.user, req.modulAkunDesa);
  if (core.length === 0) return { error: 'Bidang Anda tidak memegang fitur ini.' };

  const template = String(req.body.template || '').trim();
  const cekTemplate = periksaTemplate(template);
  if (!cekTemplate.valid) return { error: cekTemplate.message };

  let kecamatanId = null;
  if (req.body.kecamatan_id) {
    kecamatanId = parseBigId(req.body.kecamatan_id);
    if (!kecamatanId) return { error: 'Kecamatan tidak valid' };
  }

  const desas = await prisma.desas.findMany({
    where: kecamatanId ? { kecamatan_id: kecamatanId } : {},
    select: {
      id: true,
      nama: true,
      kode: true,
      status_pemerintahan: true,
      kecamatan_id: true,
      kecamatans: { select: { id: true, nama: true } },
    },
    orderBy: [{ kecamatan_id: 'asc' }, { nama: 'asc' }],
    take: BATAS_GENERATE + 1,
  });

  if (desas.length === 0) return { error: 'Tidak ada desa pada cakupan yang dipilih.' };
  if (desas.length > BATAS_GENERATE) {
    return {
      error: `Cakupan terlalu besar (lebih dari ${BATAS_GENERATE} desa). Jalankan per kecamatan.`,
    };
  }

  const desaIds = desas.map((d) => d.id);

  // Pemegang fitur ini per desa — aktif MAUPUN nonaktif. Keduanya membuat desa
  // itu dilewati; bedanya hanya pada alasan yang ditampilkan ke staf.
  const pemegang = await prisma.users.findMany({
    where: {
      role: MANAGED_ROLE,
      desa_id: { in: desaIds },
      desa_user_permissions: { some: { permission_key: { in: core } } },
    },
    select: { id: true, name: true, email: true, desa_id: true, is_active: true },
  });

  // Pemegang fitur ini yang SUDAH ada hanya menjadi keterangan, tidak lagi
  // membuat desa dilewati: satu desa boleh punya beberapa operator untuk fitur
  // yang sama (mis. operator desa umum + operator khusus BUMDes). Yang mencegah
  // akun ganda adalah email template — lihat status 'sudah_dibuat' di bawah.
  const petaPemegang = new Map();
  pemegang.forEach((u) => {
    const kunci = String(u.desa_id);
    if (!petaPemegang.has(kunci)) petaPemegang.set(kunci, []);
    petaPemegang.get(kunci).push(u);
  });

  const rencana = desas.map((d) => ({
    desa: {
      id: String(d.id),
      nama: d.nama,
      kode: d.kode,
      status_pemerintahan: d.status_pemerintahan,
      kecamatan: d.kecamatans ? { id: String(d.kecamatans.id), nama: d.kecamatans.nama } : null,
    },
    email: susunEmail(template, {
      fitur: modul.slug_fitur,
      kecamatan: d.kecamatans?.nama || '',
      desa: d.nama,
      kode: d.kode,
    }),
  }));

  // Email yang sudah dipakai akun MANA PUN — bukan hanya akun desa. Kolom
  // users.email unik se-tabel, jadi bentrok dengan akun pegawai pun menggagalkan
  // INSERT. Lebih baik ketahuan di pratinjau daripada muncul sebagai kegagalan
  // di tengah putaran.
  const emailUnik = [...new Set(rencana.map((r) => r.email))];
  const terpakai = await prisma.users.findMany({
    where: { email: { in: emailUnik } },
    select: { email: true, name: true, role: true, desa_id: true },
  });
  const petaTerpakai = new Map(terpakai.map((u) => [u.email, u]));

  // Dua desa yang menghasilkan alamat sama — mis. "Suka Maju" dan "Sukamaju"
  // di kecamatan yang sama. Keduanya ditahan, bukan dibiarkan berebut.
  const jumlahEmail = new Map();
  rencana.forEach((r) => jumlahEmail.set(r.email, (jumlahEmail.get(r.email) || 0) + 1));

  const kandidat = rencana.map((r) => {
    const sudah = petaPemegang.get(r.desa.id) || [];
    const operatorLain = sudah.map((u) => ({
      id: String(u.id),
      name: u.name,
      email: u.email,
      is_active: u.is_active,
    }));

    const bentrokAkun = petaTerpakai.get(r.email);
    if (bentrokAkun) {
      // Akun dari template yang sama untuk desa yang sama = hasil generate
      // sebelumnya. Dilewati supaya menekan Generate berulang kali aman.
      const milikDesaIni = bentrokAkun.role === MANAGED_ROLE && String(bentrokAkun.desa_id) === r.desa.id;
      return {
        ...r,
        status: milikDesaIni ? 'sudah_dibuat' : 'email_terpakai',
        alasan: milikDesaIni
          ? 'Akun dengan email ini sudah dibuat sebelumnya.'
          : `Email ini sudah dipakai akun lain (${bentrokAkun.name}).`,
        operator: operatorLain,
      };
    }

    if ((jumlahEmail.get(r.email) || 0) > 1) {
      return {
        ...r,
        status: 'email_bentrok',
        alasan: 'Template menghasilkan email yang sama untuk lebih dari satu desa.',
      };
    }

    return {
      ...r,
      status: 'baru',
      // Keterangan saja: desa ini tetap dibuatkan akun.
      alasan: operatorLain.length > 0 ? `Tambahan — desa ini sudah punya ${operatorLain.length} operator fitur ini.` : null,
      operator: operatorLain,
    };
  });

  const ringkasan = kandidat.reduce(
    (acc, k) => {
      acc[k.status] = (acc[k.status] || 0) + 1;
      acc.total += 1;
      return acc;
    },
    { total: 0 },
  );

  return { modul, core, template, kandidat, ringkasan };
};

class BidangAkunDesaController {
  /** Katalog hak akses + identitas bidang staf yang login. Dipanggil sekali saat halaman dibuka. */
  async getMeta(req, res) {
    try {
      const allowed = getAllowedPermissionKeys(req.user, req.modulAkunDesa);
      const catalog = getPermissionCatalog(req.user, req.modulAkunDesa);

      let bidang = null;
      if (req.user.bidang_id) {
        // bidangs.id bertipe BigInt di skema, jadi jangan dikirim sebagai Number.
        const baris = await prisma.bidangs
          .findUnique({
            where: { id: BigInt(String(req.user.bidang_id)) },
            select: { id: true, nama: true },
          })
          .catch(() => null);
        if (baris) bidang = { id: String(baris.id), nama: baris.nama };
      }

      // Dihitung dari fitur INTI, bukan seluruh yang boleh diberikan: 'pesan'
      // dimiliki hampir semua akun desa dan bukan wewenang bidang mana pun,
      // sehingga menghitungnya membuat angka ini terbaca sebagai "seluruh akun
      // desa se-kabupaten" alih-alih "akun yang saya kelola".
      const core = getCorePermissionKeys(req.user, req.modulAkunDesa);
      const totalDikelola = await prisma.users.count({
        where: {
          role: MANAGED_ROLE,
          desa_user_permissions: { some: { permission_key: { in: core } } },
        },
      });

      const modul = resolveModul(req.modulAkunDesa);

      res.json({
        success: true,
        data: {
          bidang,
          // null bila permintaan tanpa modul (cakupan bidang penuh). Frontend memakainya
          // untuk judul dan untuk nilai bawaan template email massal.
          modul: modul
            ? { slug: modul.slug, label: modul.label, slug_fitur: modul.slug_fitur }
            : null,
          catalog,
          allowed_keys: allowed,
          fitur_inti: core,
          // Dikirim supaya frontend bisa memberi nama pada hak akses bidang lain
          // yang ia tampilkan sebagai keterangan terkunci.
          catalog_lengkap: DESA_PERMISSIONS,
          total_akun_dikelola: totalDikelola,
          // Bahan pop-up template username pada pembuatan massal.
          template_bawaan: modul
            ? TEMPLATE_BAWAAN.replace('{fitur}', modul.slug_fitur)
            : TEMPLATE_BAWAAN,
          token_template: TOKEN_TEMPLATE,
          sandi_default: SANDI_DEFAULT,
        },
      });
    } catch (error) {
      logger.error('Gagal memuat meta akun desa bidang:', error);
      res.status(500).json({ success: false, message: 'Gagal memuat data awal' });
    }
  }

  /**
   * Potret satu desa SEBELUM staf membuat akun — pencegah akun ganda.
   *
   * Admin Desa dan staf bidang membuat akun lewat pintu yang berbeda
   * (/api/desa-admin dan /api/bidang/akun-desa) ke tabel `users` yang sama.
   * Tanpa langkah ini, staf PMD tidak punya cara tahu bahwa desa itu sudah
   * menunjuk operator kelembagaan sendiri, lalu membuat akun kedua untuk
   * pekerjaan yang persis sama.
   *
   * Jawabannya dipecah jadi tiga supaya frontend bisa menawarkan jalan keluar
   * yang benar, bukan sekadar melarang:
   *
   *   sudah_pegang  → sudah ada operatornya. Jangan buat lagi; ubah yang ada.
   *   bisa_diberi   → akun desa lain yang sudah aktif tapi belum punya fitur
   *                   bidang ini. Ini jalan keluar terbaik: cukup TAMBAHKAN
   *                   hak aksesnya, tidak perlu akun (dan sandi) baru.
   *   admin_desa    → siapa yang berwenang di desa itu, supaya staf bisa
   *                   menghubunginya alih-alih mengambil alih pekerjaannya.
   */
  async getRingkasanDesa(req, res) {
    try {
      const allowed = getAllowedPermissionKeys(req.user, req.modulAkunDesa);
      const core = getCorePermissionKeys(req.user, req.modulAkunDesa);

      const desaId = parseBigId(req.params.desaId);
      if (!desaId) return badRequest(res, 'Desa tidak valid');

      const desa = await prisma.desas.findUnique({
        where: { id: desaId },
        select: {
          id: true,
          nama: true,
          status_pemerintahan: true,
          kecamatans: { select: { id: true, nama: true } },
        },
      });
      if (!desa) return notFound(res, 'Desa tidak ditemukan');

      // Satu query untuk seluruh akun desa itu — operasional maupun pengelolanya.
      const semuaAkun = await prisma.users.findMany({
        where: { desa_id: desaId, role: { in: [MANAGED_ROLE, 'admin_desa'] } },
        select: USER_SELECT,
        orderBy: { name: 'asc' },
      });

      const petaDesa = await muatPetaDesa(semuaAkun);

      const adminDesa = semuaAkun
        .filter((u) => u.role === 'admin_desa')
        .map((u) => ({
          id: String(u.id),
          name: u.name,
          email: u.email,
          no_hp: u.no_hp || null,
          is_active: u.is_active,
        }));

      const operator = semuaAkun
        .filter((u) => u.role === MANAGED_ROLE)
        .map((u) => serializeUser(u, allowed, petaDesa));

      // "Sudah pegang" diukur dari fitur INTI bidang, bukan dari siapa yang
      // membuat akunnya — akun bikinan Admin Desa dan bikinan staf bidang sama
      // sahnya, yang penting fiturnya sudah ada yang memegang.
      const sudahPegang = operator.filter((u) => u.permissions.some((k) => core.includes(k)));
      const bisaDiberi = operator.filter((u) => !u.permissions.some((k) => core.includes(k)));

      res.json({
        success: true,
        data: {
          desa: {
            id: String(desa.id),
            nama: desa.nama,
            status_pemerintahan: desa.status_pemerintahan,
            kecamatan: desa.kecamatans
              ? { id: String(desa.kecamatans.id), nama: desa.kecamatans.nama }
              : null,
          },
          fitur_inti: core,
          admin_desa: adminDesa,
          sudah_pegang: sudahPegang,
          bisa_diberi: bisaDiberi,
          // Akun nonaktif tidak dihitung: akses yang dimatikan bukan akses.
          // Kalau semua yang memegang fitur ini nonaktif, staf memang perlu
          // membuat atau mengaktifkan kembali.
          perlu_akun_baru: sudahPegang.filter((u) => u.is_active).length === 0,
        },
      });
    } catch (error) {
      logger.error('Gagal memuat ringkasan desa:', error);
      res.status(500).json({ success: false, message: 'Gagal memuat kondisi akun desa ini' });
    }
  }

  /**
   * Daftar akun operasional desa.
   *
   * Tanpa filter, yang tampil hanya akun yang MEMEGANG fitur bidang ini — kalau
   * tidak, staf PMD disuguhi ribuan akun bankeu yang bukan urusannya. Saat satu
   * desa dipilih, seluruh akun desa itu ditampilkan supaya staf tahu email apa
   * saja yang sudah terpakai sebelum membuat yang baru.
   */
  async getUsers(req, res) {
    try {
      const allowed = getAllowedPermissionKeys(req.user, req.modulAkunDesa);
      const core = getCorePermissionKeys(req.user, req.modulAkunDesa);
      const desaId = req.query.desa_id ? parseBigId(req.query.desa_id) : null;
      const kecamatanId = req.query.kecamatan_id ? parseBigId(req.query.kecamatan_id) : null;
      const q = String(req.query.q || '').trim();

      const where = { role: MANAGED_ROLE };

      // Tanpa relasi Prisma ke `desas`, penyaringan per kecamatan dan pencarian
      // nama desa harus lewat daftar desa_id yang dikumpulkan lebih dulu.
      if (desaId) {
        where.desa_id = desaId;
      } else if (kecamatanId) {
        const desaSeKecamatan = await prisma.desas.findMany({
          where: { kecamatan_id: kecamatanId },
          select: { id: true },
        });
        where.desa_id = { in: desaSeKecamatan.map((d) => d.id) };
      } else if (!q) {
        // Disaring dengan fitur INTI, bukan seluruh yang boleh diberikan.
        // 'pesan' adalah fitur lintas bidang yang dipegang hampir semua akun
        // desa, jadi menyaring dengan daftar yang memuatnya sama saja dengan
        // tidak menyaring: daftar "operator Bantuan Keuangan" akan berisi
        // seluruh akun desa se-kabupaten.
        where.desa_user_permissions = { some: { permission_key: { in: core } } };
      }

      if (q) {
        const desaCocok = await prisma.desas.findMany({
          where: { nama: { contains: q } },
          select: { id: true },
        });
        where.OR = [
          { name: { contains: q } },
          { email: { contains: q } },
          ...(desaCocok.length > 0 ? [{ desa_id: { in: desaCocok.map((d) => d.id) } }] : []),
        ];
      }

      const users = await prisma.users.findMany({
        where,
        select: USER_SELECT,
        orderBy: [{ desa_id: 'asc' }, { name: 'asc' }],
        take: 300,
      });

      const [petaDesa, totp] = await Promise.all([
        muatPetaDesa(users),
        users.length
          ? prisma.user_totp.findMany({ where: { user_id: { in: users.map((u) => u.id) }, aktif_at: { not: null } }, select: { user_id: true } })
          : [],
      ]);
      const ada2fa = new Set(totp.map((t) => String(t.user_id)));
      res.json({
        success: true,
        data: users.map((u) => ({ ...serializeUser(u, allowed, petaDesa), dua_langkah_aktif: ada2fa.has(String(u.id)) })),
      });
    } catch (error) {
      logger.error('Gagal memuat daftar akun desa:', error);
      res.status(500).json({ success: false, message: 'Gagal memuat daftar akun' });
    }
  }

  /**
   * Ekspor seluruh akun operator fitur ini untuk dibagikan ke penanggung jawab
   * di desa. GET /ekspor?modul=&kecamatan_id=
   *
   * SANDI hanya ikut bila akun MASIH memakai sandi default — diuji dengan
   * bcrypt terhadap hash sebenarnya, bukan kolom plain_password (yang bisa
   * basi bila sandi diganti lewat jalur lain). Sandi yang sudah diganti
   * pemiliknya tidak pernah keluar dari sini.
   *
   * Tanpa batas 300 seperti daftar di layar: ekspor harus memuat semua akun.
   */
  async eksporAkun(req, res) {
    try {
      const core = getCorePermissionKeys(req.user, req.modulAkunDesa);
      if (core.length === 0) return badRequest(res, 'Bidang Anda tidak memegang fitur ini.');

      const where = {
        role: MANAGED_ROLE,
        desa_user_permissions: { some: { permission_key: { in: core } } },
      };
      if (req.query.kecamatan_id) {
        const kecamatanId = parseBigId(req.query.kecamatan_id);
        if (!kecamatanId) return badRequest(res, 'Kecamatan tidak valid');
        const desaSeKecamatan = await prisma.desas.findMany({ where: { kecamatan_id: kecamatanId }, select: { id: true } });
        where.desa_id = { in: desaSeKecamatan.map((d) => d.id) };
      }

      const users = await prisma.users.findMany({
        where,
        select: { ...USER_SELECT, password: true },
        orderBy: [{ desa_id: 'asc' }, { name: 'asc' }],
      });
      const petaDesa = await muatPetaDesa(users);

      // Akun hasil generate massal berbagi SATU hash per gelombang, jadi hasil
      // bcrypt di-cache per hash: ratusan akun cukup belasan perbandingan.
      const cache = new Map();
      const masihDefault = async (hash) => {
        const kunci = String(hash || '');
        if (!kunci) return false;
        if (!cache.has(kunci)) cache.set(kunci, bcrypt.compare(SANDI_DEFAULT, kunci).catch(() => false));
        return cache.get(kunci);
      };

      const baris = [];
      for (const u of users) {
        const desa = u.desa_id !== null && u.desa_id !== undefined ? petaDesa.get(String(u.desa_id)) : null;
        const isDefault = await masihDefault(u.password);
        baris.push({
          id: String(u.id),
          kecamatan: desa?.kecamatan?.nama || '',
          desa: desa?.nama || '',
          status_pemerintahan: desa?.status_pemerintahan || null,
          nama: u.name,
          email: u.email,
          jabatan: u.jabatan_desa || '',
          no_hp: u.no_hp || '',
          aktif: u.is_active,
          terakhir_aktif: u.last_active_at || null,
          sandi_default: isDefault,
          sandi: isDefault ? SANDI_DEFAULT : null,
        });
      }

      baris.sort((a, b) =>
        a.kecamatan.localeCompare(b.kecamatan, 'id') || a.desa.localeCompare(b.desa, 'id') || a.nama.localeCompare(b.nama, 'id'));

      const jumlahDefault = baris.filter((b) => b.sandi_default).length;
      logAksi(req, {
        action: 'download',
        target: null,
        description:
          `${req.user.name} mengekspor ${baris.length} akun operator ${req.modulAkunDesa || 'desa'}` +
          ` (${jumlahDefault} masih sandi default ikut beserta sandinya)`,
        newValue: { modul: req.modulAkunDesa, jumlah: baris.length, sandi_default: jumlahDefault },
      });

      res.json({
        success: true,
        data: baris,
        ringkasan: { total: baris.length, sandi_default: jumlahDefault, sudah_diganti: baris.length - jumlahDefault },
      });
    } catch (error) {
      logger.error('Gagal mengekspor akun operator:', error);
      res.status(500).json({ success: false, message: 'Gagal mengekspor akun operator' });
    }
  }

  /** Buat akun operasional desa baru untuk desa pilihan staf. */
  async createUser(req, res) {
    try {
      const allowed = getAllowedPermissionKeys(req.user, req.modulAkunDesa);

      const desaId = parseBigId(req.body.desa_id);
      if (!desaId) return badRequest(res, 'Desa wajib dipilih');

      const desa = await prisma.desas.findUnique({
        where: { id: desaId },
        select: { id: true, nama: true, kecamatan_id: true, kecamatans: { select: { nama: true } } },
      });
      if (!desa) return badRequest(res, 'Desa tidak ditemukan');

      const name = String(req.body.name || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const jabatanDesa = String(req.body.jabatan_desa || '').trim();
      const noHp = normalizePhone(req.body.no_hp);

      if (!name) return badRequest(res, 'Nama wajib diisi');
      if (!email) return badRequest(res, 'Email wajib diisi');
      if (!EMAIL_REGEX.test(email)) return badRequest(res, 'Format email tidak valid');
      if (password.length < MIN_PASSWORD_LENGTH) {
        return badRequest(res, `Password minimal ${MIN_PASSWORD_LENGTH} karakter`);
      }

      // Akun baru belum punya hak akses apa pun, jadi merge di sini setara
      // dengan penyaringan biasa — tetap lewat fungsi yang sama agar aturannya
      // hanya hidup di satu tempat.
      const permissions = mergePermissions([], req.body.permissions, req.user, req.modulAkunDesa);
      if (permissions.length === 0) {
        return badRequest(res, 'Pilih minimal satu hak akses fitur untuk akun ini');
      }

      const existing = await prisma.users.findUnique({ where: { email }, select: { id: true } });
      if (existing) return badRequest(res, 'Email sudah digunakan akun lain');

      /**
       * Penjaga akun ganda.
       *
       * Halaman sudah menampilkan kondisi desa sebelum tombol buat ditekan,
       * tapi peringatan di layar bukan penjaga — permintaan bisa datang dari
       * tab yang dibuka setengah jam lalu, dari dua staf yang bekerja bersamaan,
       * atau langsung ke API. Jadi keadaannya diperiksa ulang di sini, pada saat
       * penulisan, bukan hanya saat halaman dimuat.
       *
       * Ini bukan larangan mati: ada desa yang memang butuh dua petugas untuk
       * satu urusan. Maka jawabannya 409 berisi daftar akun yang sudah ada, dan
       * staf bisa mengulang dengan `tetap_buat: true` setelah melihatnya.
       */
      const core = getCorePermissionKeys(req.user, req.modulAkunDesa);
      const coreDiberikan = permissions.filter((k) => core.includes(k));

      if (coreDiberikan.length > 0 && req.body.tetap_buat !== true) {
        const pemegang = await prisma.users.findMany({
          where: {
            desa_id: desaId,
            role: MANAGED_ROLE,
            is_active: true,
            desa_user_permissions: { some: { permission_key: { in: coreDiberikan } } },
          },
          select: USER_SELECT,
        });

        if (pemegang.length > 0) {
          const petaDesa = await muatPetaDesa(pemegang);
          logger.info(
            `⚠️ ${req.user.email} dicegah membuat akun ganda di desa ${desa.nama} — sudah ada ${pemegang.length} operator`,
          );
          return res.status(409).json({
            success: false,
            code: 'AKUN_FITUR_SUDAH_ADA',
            message: `Desa ${desa.nama} sudah punya operator aktif untuk fitur ini. Tambahkan hak akses ke akun yang ada, atau lanjutkan bila petugasnya memang perlu lebih dari satu.`,
            data: {
              akun_sudah_ada: pemegang.map((u) => serializeUser(u, allowed, petaDesa)),
            },
          });
        }
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      const actorId = BigInt(String(req.user.id));

      const created = await prisma.users.create({
        data: {
          name,
          email,
          password: hashedPassword,
          plain_password: password,
          role: MANAGED_ROLE,
          desa_id: desaId,
          kecamatan_id: desa.kecamatan_id ? Number(desa.kecamatan_id) : null,
          jabatan_desa: jabatanDesa || null,
          no_hp: noHp,
          is_active: req.body.is_active === undefined ? true : Boolean(req.body.is_active),
          created_at: new Date(),
          updated_at: new Date(),
          desa_user_permissions: {
            create: permissions.map((key) => ({ permission_key: key, created_by: actorId })),
          },
        },
        select: USER_SELECT,
      });

      logger.info(
        `✅ ${req.user.email} (bidang ${req.user.bidang_id}) membuat akun desa ${email} untuk ${desa.nama}`,
      );
      logAksi(req, {
        action: 'create',
        target: created,
        description: `${req.user.name} (DPMD) membuat akun desa "${name}" (${email}) untuk Desa ${desa.nama}, Kec. ${desa.kecamatans?.nama || '-'} dengan hak akses: ${permissions.join(', ')}`,
        newValue: {
          name,
          email,
          desa: desa.nama,
          jabatan_desa: jabatanDesa || null,
          no_hp: noHp,
          is_active: created.is_active,
          permissions,
        },
      });

      res.status(201).json({
        success: true,
        message: 'Akun berhasil dibuat',
        data: serializeUser(created, allowed, await muatPetaDesa([created])),
      });
    } catch (error) {
      logger.error('Gagal membuat akun desa dari bidang:', error);
      res.status(500).json({ success: false, message: 'Gagal membuat akun', error: error.message });
    }
  }

  /**
   * Ubah akun. Desa dan role tidak pernah bisa dipindah — memindahkan akun ke
   * desa lain akan membawa serta jejak aktivitasnya, jadi lebih benar
   * menonaktifkan yang lama dan membuat yang baru.
   */
  async updateUser(req, res) {
    try {
      const allowed = getAllowedPermissionKeys(req.user, req.modulAkunDesa);
      const target = await findAkunDesa(req.params.id);
      if (!target) return notFound(res, 'Akun operasional desa tidak ditemukan');

      const data = { updated_at: new Date() };

      if (req.body.name !== undefined) {
        const name = String(req.body.name).trim();
        if (!name) return badRequest(res, 'Nama tidak boleh kosong');
        data.name = name;
      }

      if (req.body.email !== undefined) {
        const email = String(req.body.email).trim().toLowerCase();
        if (!EMAIL_REGEX.test(email)) return badRequest(res, 'Format email tidak valid');
        if (email !== target.email) {
          const existing = await prisma.users.findUnique({ where: { email }, select: { id: true } });
          if (existing) return badRequest(res, 'Email sudah digunakan akun lain');
          data.email = email;
        }
      }

      if (req.body.jabatan_desa !== undefined) {
        data.jabatan_desa = String(req.body.jabatan_desa).trim() || null;
      }

      if (req.body.no_hp !== undefined) {
        const raw = String(req.body.no_hp).trim();
        if (!raw) {
          data.no_hp = null;
        } else {
          const phone = normalizePhone(raw);
          if (!phone) return badRequest(res, 'Nomor HP tidak valid. Contoh: 081234567890');
          data.no_hp = phone;
        }
      }

      if (req.body.is_active !== undefined) data.is_active = Boolean(req.body.is_active);

      if (req.body.password) {
        // Sama dengan reset 2FA: sandi hanya boleh diganti untuk akun yang memegang fitur INTI bidang ini.
        const inti = getCorePermissionKeys(req.user, req.modulAkunDesa);
        if (!(target.desa_user_permissions || []).some((p) => inti.includes(p.permission_key))) {
          return res.status(403).json({ success: false, message: 'Akun ini tidak memegang fitur bidang Anda' });
        }
        const password = String(req.body.password);
        if (password.length < MIN_PASSWORD_LENGTH) {
          return badRequest(res, `Password minimal ${MIN_PASSWORD_LENGTH} karakter`);
        }
        data.password = await bcrypt.hash(password, 10);
        data.plain_password = password;
      }

      const sebelum = (target.desa_user_permissions || []).map((p) => p.permission_key);
      const permissionsGiven = req.body.permissions !== undefined;
      const sesudah = permissionsGiven
        ? mergePermissions(sebelum, req.body.permissions, req.user, req.modulAkunDesa)
        : sebelum;

      const actorId = BigInt(String(req.user.id));

      const updated = await prisma.$transaction(async (tx) => {
        await tx.users.update({ where: { id: target.id }, data });

        if (permissionsGiven) {
          await tx.desa_user_permissions.deleteMany({ where: { user_id: target.id } });
          if (sesudah.length > 0) {
            await tx.desa_user_permissions.createMany({
              data: sesudah.map((key) => ({
                user_id: target.id,
                permission_key: key,
                created_by: actorId,
              })),
            });
          }
        }

        return tx.users.findUnique({ where: { id: target.id }, select: USER_SELECT });
      });

      invalidateDesaPermissions(target.id);

      const perubahan = [];
      if (data.name) perubahan.push('nama');
      if (data.email) perubahan.push('email');
      if (data.jabatan_desa !== undefined) perubahan.push('bagian');
      if (data.no_hp !== undefined) perubahan.push('nomor HP');
      if (data.is_active !== undefined) perubahan.push('status aktif');
      if (data.password) perubahan.push('password');
      if (permissionsGiven) perubahan.push('hak akses');

      logAksi(req, {
        action: 'update',
        target,
        description: `${req.user.name} (DPMD) mengubah akun desa "${target.name}" (${target.email}) — ${perubahan.join(', ') || 'tanpa perubahan'}`,
        // Password tidak pernah masuk log, cukup dicatat bahwa ia diganti.
        oldValue: {
          name: target.name,
          email: target.email,
          jabatan_desa: target.jabatan_desa,
          no_hp: target.no_hp,
          is_active: target.is_active,
          permissions: sebelum,
        },
        newValue: {
          name: updated.name,
          email: updated.email,
          jabatan_desa: updated.jabatan_desa,
          no_hp: updated.no_hp,
          is_active: updated.is_active,
          permissions: sesudah,
          password_changed: Boolean(data.password),
        },
      });

      res.json({
        success: true,
        message: 'Akun berhasil diperbarui',
        data: serializeUser(updated, allowed, await muatPetaDesa([updated])),
      });
    } catch (error) {
      logger.error('Gagal memperbarui akun desa dari bidang:', error);
      res.status(500).json({ success: false, message: 'Gagal memperbarui akun', error: error.message });
    }
  }

  /** Ubah hak akses saja (tombol cepat di kartu akun). */
  async updatePermissions(req, res) {
    try {
      const allowed = getAllowedPermissionKeys(req.user, req.modulAkunDesa);
      const target = await findAkunDesa(req.params.id);
      if (!target) return notFound(res, 'Akun operasional desa tidak ditemukan');

      const sebelum = (target.desa_user_permissions || []).map((p) => p.permission_key);
      const sesudah = mergePermissions(sebelum, req.body.permissions, req.user, req.modulAkunDesa);
      const actorId = BigInt(String(req.user.id));

      await prisma.$transaction(async (tx) => {
        await tx.desa_user_permissions.deleteMany({ where: { user_id: target.id } });
        if (sesudah.length > 0) {
          await tx.desa_user_permissions.createMany({
            data: sesudah.map((key) => ({
              user_id: target.id,
              permission_key: key,
              created_by: actorId,
            })),
          });
        }
      });

      invalidateDesaPermissions(target.id);

      logAksi(req, {
        action: 'update',
        target,
        description: `${req.user.name} (DPMD) mengubah hak akses "${target.name}" (${target.email}) dari [${sebelum.join(', ') || 'kosong'}] menjadi [${sesudah.join(', ') || 'kosong'}]`,
        oldValue: { permissions: sebelum },
        newValue: { permissions: sesudah },
      });

      res.json({
        success: true,
        message: 'Hak akses berhasil diperbarui',
        data: {
          permissions: sesudah,
          permissions_dikelola: sesudah.filter((k) => allowed.includes(k)),
        },
      });
    } catch (error) {
      logger.error('Gagal memperbarui hak akses dari bidang:', error);
      res.status(500).json({ success: false, message: 'Gagal memperbarui hak akses', error: error.message });
    }
  }

  /**
   * Pratinjau pembuatan massal — apa yang akan terjadi bila tombolnya ditekan.
   *
   * Sengaja dipisah dari eksekusi supaya staf melihat email yang akan dipakai
   * dan desa mana saja yang dilewati SEBELUM ratusan akun terbentuk. Template
   * yang salah ketik paling mahal diperbaiki setelah akunnya jadi.
   */
  async pratinjauGenerate(req, res) {
    try {
      const rencana = await susunRencanaGenerate(req);
      if (rencana.error) return badRequest(res, rencana.error);

      res.json({
        success: true,
        data: {
          modul: { slug: rencana.modul.slug, label: rencana.modul.label },
          template: rencana.template,
          fitur_inti: rencana.core,
          sandi_default: SANDI_DEFAULT,
          ringkasan: rencana.ringkasan,
          kandidat: rencana.kandidat,
        },
      });
    } catch (error) {
      logger.error('Gagal menyusun pratinjau akun massal:', error);
      res.status(500).json({ success: false, message: 'Gagal menyusun pratinjau' });
    }
  }

  /**
   * Buat akun untuk desa yang BELUM punya operator fitur ini.
   *
   * Tiga hal yang membentuk cara kerjanya:
   *
   *   1. Sandi di-hash SEKALI, bukan per akun. Semua akun memakai sandi bawaan
   *      yang sama, dan bcrypt cost 10 memakan ~100ms — 400 akun berarti ~40
   *      detik hanya untuk hashing, cukup untuk membuat permintaannya mati di
   *      tengah jalan dan menyisakan pekerjaan setengah jadi.
   *   2. TIDAK dibungkus satu transaksi besar. Satu desa gagal (mis. email
   *      diambil akun lain sedetik sebelumnya) tidak boleh membatalkan 400
   *      yang lain; kegagalannya dicatat per desa dan dilaporkan balik.
   *   3. Rencananya dihitung ulang di sini, tidak menerima daftar kiriman
   *      frontend. Pratinjau bisa saja dibuka setengah jam lalu, dan sejak itu
   *      desa yang sama mungkin sudah dibuatkan operator oleh staf lain.
   */
  async generateAkun(req, res) {
    try {
      const rencana = await susunRencanaGenerate(req);
      if (rencana.error) return badRequest(res, rencana.error);

      const { modul, kandidat, ringkasan, template } = rencana;
      const semuaSasaran = kandidat.filter((k) => k.status === 'baru');

      // Diproses per GELOMBANG. Membuat ~416 akun berurutan dalam satu
      // permintaan melewati batas waktu klien (30 detik) maupun proxy, sehingga
      // se-kabupaten tidak pernah selesai. Frontend mengulang permintaan ini
      // sampai `sisa` 0 — aman diulang karena rencananya dihitung ulang dan desa
      // yang sudah dibuatkan akun otomatis dilewati.
      const ukuranGelombang = Math.min(Math.max(parseInt(req.body.gelombang, 10) || 0, 0), BATAS_GENERATE);
      const sasaran = ukuranGelombang ? semuaSasaran.slice(0, ukuranGelombang) : semuaSasaran;

      if (sasaran.length === 0) {
        return res.status(409).json({
          success: false,
          code: 'TIDAK_ADA_SASARAN',
          message:
            'Tidak ada desa yang perlu dibuatkan akun — akun dari template ini sudah dibuat untuk semua desa, atau emailnya bentrok.',
          data: { ringkasan, kandidat },
        });
      }

      // Hak akses akun baru = fitur inti bidang untuk modul ini + fitur bersama
      // ('pesan'), sama persis dengan centang bawaan pada form manual. Lewat
      // mergePermissions supaya aturannya tetap satu pintu.
      const permissions = mergePermissions(
        [],
        getAllowedPermissionKeys(req.user, req.modulAkunDesa),
        req.user,
        req.modulAkunDesa,
      );

      const hashedPassword = await bcrypt.hash(SANDI_DEFAULT, 10);
      const actorId = BigInt(String(req.user.id));
      const sekarang = new Date();

      const dibuat = [];
      const gagal = [];

      for (const item of sasaran) {
        const sebutan = item.desa.status_pemerintahan === 'kelurahan' ? 'Kelurahan' : 'Desa';
        // Nama sementara, jelas-jelas bukan nama orang: operatornya mengisi
        // identitas aslinya saat login pertama, di layar yang sama dengan
        // wajib ganti sandi.
        const nama = 'Operator ' + modul.label + ' ' + sebutan + ' ' + item.desa.nama;

        try {
          const created = await prisma.users.create({
            data: {
              name: nama.slice(0, 255),
              email: item.email,
              password: hashedPassword,
              plain_password: SANDI_DEFAULT,
              role: MANAGED_ROLE,
              desa_id: BigInt(item.desa.id),
              kecamatan_id: item.desa.kecamatan ? Number(item.desa.kecamatan.id) : null,
              jabatan_desa: ('Operator ' + modul.label).slice(0, 100),
              is_active: true,
              created_at: sekarang,
              updated_at: sekarang,
              desa_user_permissions: {
                create: permissions.map((key) => ({ permission_key: key, created_by: actorId })),
              },
            },
            select: { id: true, name: true, email: true },
          });

          dibuat.push({
            id: String(created.id),
            name: created.name,
            email: created.email,
            desa: item.desa,
          });
        } catch (error) {
          logger.error('Gagal membuat akun massal untuk desa ' + item.desa.nama + ':', error.message);
          gagal.push({
            desa: item.desa,
            email: item.email,
            alasan:
              error.code === 'P2002'
                ? 'Email sudah dipakai akun lain (dibuat bersamaan dengan proses ini).'
                : 'Gagal menyimpan akun.',
          });
        }
      }

      logger.info(
        '✅ ' + req.user.email + ' membuat ' + dibuat.length + ' akun operator ' + modul.slug +
          ' secara massal (template: ' + template + ')',
      );

      // Satu catatan ringkas, bukan satu per akun: 400 baris log untuk satu
      // tindakan membuat riwayat aktivitas tidak terbaca.
      logAksi(req, {
        action: 'create',
        target: null,
        description:
          req.user.name + ' (DPMD) membuat ' + dibuat.length + ' akun operator ' + modul.label +
          ' secara massal dengan template ' + template +
          (gagal.length > 0 ? ', ' + gagal.length + ' gagal' : ''),
        newValue: {
          modul: modul.slug,
          template,
          permissions,
          jumlah_dibuat: dibuat.length,
          jumlah_gagal: gagal.length,
          email: dibuat.map((d) => d.email),
        },
      });

      res.status(201).json({
        success: true,
        message: dibuat.length + ' akun operator ' + modul.label + ' berhasil dibuat',
        data: {
          sandi_default: SANDI_DEFAULT,
          template,
          dibuat,
          gagal,
          dilewati: kandidat.filter((k) => k.status !== 'baru'),
          ringkasan: { ...ringkasan, dibuat: dibuat.length, gagal: gagal.length },
          // Desa yang masih menunggu gelombang berikutnya.
          sisa: semuaSasaran.length - sasaran.length,
        },
      });
    } catch (error) {
      logger.error('Gagal membuat akun massal:', error);
      res.status(500).json({ success: false, message: 'Gagal membuat akun massal', error: error.message });
    }
  }

  /**
   * Aktifkan / nonaktifkan akun.
   *
   * Sengaja tidak ada penghapusan akun di sini. Staf bidang tidak selalu tahu
   * akun itu dibuat siapa dan dipakai untuk apa di luar fitur bidangnya, dan
   * menghapus baris users ikut menghapus jejak aktivitas yang menggantung
   * padanya. Menonaktifkan sudah cukup untuk menutup akses, dan bisa dibatalkan.
   */
  async setStatus(req, res) {
    try {
      const allowed = getAllowedPermissionKeys(req.user, req.modulAkunDesa);
      const target = await findAkunDesa(req.params.id);
      if (!target) return notFound(res, 'Akun operasional desa tidak ditemukan');

      const aktif = Boolean(req.body.is_active);
      const updated = await prisma.users.update({
        where: { id: target.id },
        data: { is_active: aktif, updated_at: new Date() },
        select: USER_SELECT,
      });

      invalidateDesaPermissions(target.id);
      // Tanpa ini token lama akun nonaktif masih diterima sampai cache peran kedaluwarsa.
      invalidateRoleCache(target.id);

      logAksi(req, {
        action: 'update',
        target,
        description: `${req.user.name} (DPMD) ${aktif ? 'mengaktifkan' : 'menonaktifkan'} akun desa "${target.name}" (${target.email})`,
        oldValue: { is_active: target.is_active },
        newValue: { is_active: aktif },
      });

      res.json({
        success: true,
        message: aktif ? 'Akun diaktifkan' : 'Akun dinonaktifkan',
        data: serializeUser(updated, allowed, await muatPetaDesa([updated])),
      });
    } catch (error) {
      logger.error('Gagal mengubah status akun desa:', error);
      res.status(500).json({ success: false, message: 'Gagal mengubah status akun' });
    }
  }

  /**
   * Operator ganti/hilang HP: hapus 2FA-nya agar Google Authenticator dipasang
   * ulang saat login berikutnya. POST /users/:id/reset-2fa
   *
   * Hanya untuk akun yang memegang fitur bidang ini, supaya staf Pemdes tidak
   * bisa membuka 2FA operator yang murni milik bidang lain.
   */
  async resetDuaLangkah(req, res) {
    try {
      // Fitur INTI, bukan seluruh yang boleh diberikan: 'pesan' dipegang hampir semua akun desa.
      const inti = getCorePermissionKeys(req.user, req.modulAkunDesa);
      const target = await findAkunDesa(req.params.id);
      if (!target) return notFound(res, 'Akun operasional desa tidak ditemukan');
      const izin = (target.desa_user_permissions || []).map((p) => p.permission_key);
      if (!izin.some((k) => inti.includes(k))) {
        return res.status(403).json({ success: false, message: 'Akun ini tidak memegang fitur bidang Anda' });
      }

      await duaLangkah.reset(target.id);

      logAksi(req, {
        action: 'update',
        target,
        description: `${req.user.name} (DPMD) mereset 2FA akun desa "${target.name}" (${target.email})`,
      });
      res.json({ success: true, message: '2FA direset. Operator memasang ulang Google Authenticator saat login berikutnya.' });
    } catch (error) {
      logger.error('Gagal mereset 2FA akun desa:', error);
      res.status(500).json({ success: false, message: 'Gagal mereset 2FA' });
    }
  }

  /**
   * ── Akun kecamatan ──────────────────────────────────────────────────────────
   *
   * Akun UTAMA: satu per kecamatan, dibuat superadmin, dipakai bersama seluruh
   * bidang. Staf bidang hanya boleh melihat dan menyetel ulang sandinya — tidak
   * membuat, mengubah, atau menonaktifkannya.
   *
   * Akun OPERATOR kecamatan: dibuat akun utama untuk petugasnya, dan staf bidang
   * pun boleh membuatkannya — tapi hanya dengan fitur kecamatan milik bidangnya
   * (lihat KECAMATAN_KEYS_PER_MODUL). Operator yang sudah ada dan belum memegang
   * fitur bidang ini bisa diberi akses; fitur bidang lain tidak pernah disentuh.
   */

  /** GET /kecamatan — seluruh kecamatan beserta akun utama & operatornya (tanpa sandi). */
  async getAkunKecamatan(req, res) {
    try {
      const fiturBidang = kecamatanKeysUntukModul(req.modulAkunDesa);
      const [kecamatans, akun] = await Promise.all([
        prisma.kecamatans.findMany({ select: { id: true, nama: true }, orderBy: { nama: 'asc' } }),
        prisma.users.findMany({
          where: { role: ROLE_KECAMATAN, kecamatan_id: { not: null } },
          select: {
            ...AKUN_KECAMATAN_SELECT,
            operator_kecamatan: true,
            jabatan_desa: true,
            kecamatan_user_permissions: { select: { permission_key: true } },
          },
        }),
      ]);

      const cache = new Map();
      const masihDefault = (hash) => {
        const kunci = String(hash || '');
        if (!kunci) return Promise.resolve(false);
        if (!cache.has(kunci)) cache.set(kunci, bcrypt.compare(SANDI_DEFAULT, kunci).catch(() => false));
        return cache.get(kunci);
      };

      const utamaPer = new Map();
      const operatorPer = new Map();
      akun.forEach((u) => {
        const peta = u.operator_kecamatan ? operatorPer : utamaPer;
        const kunci = String(u.kecamatan_id);
        if (!peta.has(kunci)) peta.set(kunci, []);
        peta.get(kunci).push(u);
      });

      const data = [];
      for (const k of kecamatans) {
        // Bila ternyata ada lebih dari satu akun utama, yang ditampilkan akun aktif
        // yang paling baru dipakai; sisanya hanya dihitung sebagai peringatan.
        const daftar = (utamaPer.get(String(k.id)) || []).sort(urutAkunKecamatan);
        const utama = daftar[0] || null;

        const operator = [];
        for (const u of (operatorPer.get(String(k.id)) || []).sort(urutAkunKecamatan)) {
          const izin = izinKecamatan(u);
          const pegang = izin.some((key) => fiturBidang.includes(key));
          operator.push({
            ...serializeAkunKecamatan(u),
            jabatan: u.jabatan_desa || null,
            permissions: izin,
            pegang_fitur_bidang: pegang,
            // Status sandi hanya untuk operator urusan bidang ini — yang lain
            // memang tidak bisa dilihat/disetel ulang dari sini.
            sandi_default: pegang ? await masihDefault(u.password) : null,
          });
        }

        data.push({
          kecamatan: { id: String(k.id), nama: k.nama },
          akun: utama
            ? {
                ...serializeAkunKecamatan(utama),
                sandi_default: await masihDefault(utama.password),
              }
            : null,
          akun_lain: daftar.length > 1 ? daftar.length - 1 : 0,
          operator,
          jumlah_operator: operator.length,
        });
      }

      res.json({
        success: true,
        data,
        meta: {
          // Kosong = bidang/modul ini tidak punya fitur di halaman kecamatan.
          fitur_kecamatan: fiturBidang,
          batas_operator: BATAS_OPERATOR_KECAMATAN,
        },
      });
    } catch (error) {
      logger.error('Gagal memuat akun kecamatan:', error);
      res.status(500).json({ success: false, message: 'Gagal memuat akun kecamatan' });
    }
  }

  /**
   * POST /kecamatan/:kecamatanId/operator — staf bidang membuatkan operator
   * kecamatan. Fiturnya DIPAKSA mengikuti modul bidang (+ Pesan); isian
   * permissions dari klien diabaikan sama sekali.
   */
  async createOperatorKecamatan(req, res) {
    try {
      const fiturBidang = kecamatanKeysUntukModul(req.modulAkunDesa);
      if (fiturBidang.length === 0) {
        return badRequest(res, 'Fitur ini tidak ada di halaman kecamatan, jadi tidak perlu operator kecamatan.');
      }

      let kecamatanId;
      try {
        kecamatanId = BigInt(String(req.params.kecamatanId));
      } catch {
        return badRequest(res, 'Kecamatan tidak valid');
      }
      const kecamatan = await prisma.kecamatans.findUnique({ where: { id: kecamatanId }, select: { id: true, nama: true } });
      if (!kecamatan) return notFound(res, 'Kecamatan tidak ditemukan');

      const name = String(req.body.name || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const jabatan = String(req.body.jabatan || '').trim();
      const noHpMentah = String(req.body.no_hp || '').trim();
      const noHp = noHpMentah ? normalizePhone(noHpMentah) : null;

      if (!name) return badRequest(res, 'Nama wajib diisi');
      if (!email) return badRequest(res, 'Email wajib diisi');
      if (!EMAIL_REGEX.test(email)) return badRequest(res, 'Format email tidak valid');
      if (password.length < MIN_PASSWORD_LENGTH) return badRequest(res, `Sandi minimal ${MIN_PASSWORD_LENGTH} karakter`);
      if (noHpMentah && !noHp) return badRequest(res, 'Nomor HP tidak valid. Contoh: 081234567890');

      const idKec = Number(kecamatan.id);
      const jumlah = await prisma.users.count({
        where: { role: ROLE_KECAMATAN, operator_kecamatan: true, kecamatan_id: idKec },
      });
      if (jumlah >= BATAS_OPERATOR_KECAMATAN) {
        return badRequest(res, `Kecamatan ini sudah punya ${BATAS_OPERATOR_KECAMATAN} akun operator. Beri akses ke operator yang ada saja.`);
      }

      const existing = await prisma.users.findUnique({ where: { email }, select: { id: true } });
      if (existing) return badRequest(res, 'Email sudah digunakan akun lain');

      const keys = [...new Set([...fiturBidang, ...KECAMATAN_PERMISSION_LINTAS_BIDANG])];
      const pembuatId = BigInt(String(req.user.id));
      const created = await prisma.users.create({
        data: {
          name,
          email,
          password: await bcrypt.hash(password, 10),
          plain_password: password,
          role: ROLE_KECAMATAN,
          kecamatan_id: idKec,
          operator_kecamatan: true,
          jabatan_desa: jabatan || null,
          no_hp: noHp,
          is_active: true,
          created_at: new Date(),
          updated_at: new Date(),
          kecamatan_user_permissions: {
            create: keys.map((key) => ({ permission_key: key, created_by: pembuatId })),
          },
        },
        select: { id: true, name: true, email: true },
      });

      logAksi(req, {
        action: 'create',
        target: created,
        description: `${req.user.name} (DPMD) membuat akun operator Kec. ${kecamatan.nama} "${name}" (${email}) dengan hak akses: ${keys.join(', ')}`,
        newValue: { kecamatan: kecamatan.nama, name, email, jabatan: jabatan || null, permissions: keys },
      });

      res.status(201).json({
        success: true,
        message: 'Akun operator kecamatan berhasil dibuat',
        data: { id: String(created.id), name: created.name, email: created.email, permissions: keys },
      });
    } catch (error) {
      logger.error('Gagal membuat operator kecamatan oleh bidang:', error);
      res.status(500).json({ success: false, message: 'Gagal membuat akun operator kecamatan' });
    }
  }

  /**
   * POST /kecamatan/operator/:id/beri-akses — tambahkan fitur bidang ini ke
   * operator kecamatan yang sudah ada. Hanya MENAMBAH: fitur lain milik
   * operator itu dibiarkan, karena staf bidang tidak melihatnya.
   */
  async beriAksesOperatorKecamatan(req, res) {
    try {
      const fiturBidang = kecamatanKeysUntukModul(req.modulAkunDesa);
      if (fiturBidang.length === 0) {
        return badRequest(res, 'Fitur ini tidak ada di halaman kecamatan.');
      }

      let userId;
      try {
        userId = BigInt(String(req.params.id));
      } catch {
        return notFound(res, 'Operator kecamatan tidak ditemukan');
      }
      const target = await prisma.users.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          operator_kecamatan: true,
          kecamatan_user_permissions: { select: { permission_key: true } },
        },
      });
      if (!target || target.role !== ROLE_KECAMATAN || !target.operator_kecamatan) {
        return notFound(res, 'Operator kecamatan tidak ditemukan');
      }

      const sebelum = izinKecamatan(target);
      const tambahan = [...fiturBidang, ...KECAMATAN_PERMISSION_LINTAS_BIDANG].filter((k) => !sebelum.includes(k));
      if (tambahan.length > 0) {
        await prisma.kecamatan_user_permissions.createMany({
          data: tambahan.map((key) => ({ user_id: target.id, permission_key: key, created_by: BigInt(String(req.user.id)) })),
          skipDuplicates: true,
        });
        invalidateKecamatanAkses(target.id);
      }

      logAksi(req, {
        action: 'update',
        target,
        description: `${req.user.name} (DPMD) memberi akses [${tambahan.join(', ') || 'tidak ada yang baru'}] ke operator kecamatan "${target.name}" (${target.email})`,
        oldValue: { permissions: sebelum },
        newValue: { permissions: [...sebelum, ...tambahan] },
      });

      res.json({ success: true, message: 'Akses diberikan', data: { permissions: [...sebelum, ...tambahan] } });
    } catch (error) {
      logger.error('Gagal memberi akses operator kecamatan:', error);
      res.status(500).json({ success: false, message: 'Gagal memberi akses' });
    }
  }

  /**
   * GET /kecamatan/:id/sandi — sandi akun kecamatan yang sedang berlaku.
   *
   * Diambil dari plain_password, tapi HANYA bila isinya cocok dengan hash
   * sebenarnya: kolom itu bisa basi kalau sandi pernah diganti lewat jalur yang
   * tidak ikut mengisinya. Lebih baik menjawab "tidak tersimpan" daripada
   * menyerahkan sandi yang salah ke kecamatan. Setiap kali dilihat dicatat.
   */
  async lihatSandiKecamatan(req, res) {
    try {
      const target = await findAkunKecamatan(req.params.id, req.modulAkunDesa);
      if (!target) return notFound(res, 'Akun kecamatan tidak ditemukan');

      const plain = target.plain_password ? String(target.plain_password) : '';
      const cocok = plain ? await bcrypt.compare(plain, target.password).catch(() => false) : false;

      logAksi(req, {
        action: 'view',
        target,
        description: `${req.user.name} (DPMD) melihat sandi akun ${target.operator_kecamatan ? 'operator ' : ''}kecamatan "${target.name}" (${target.email})`,
      });

      res.json({
        success: true,
        data: {
          sandi: cocok ? plain : null,
          sandi_default: cocok && plain === SANDI_DEFAULT,
        },
      });
    } catch (error) {
      logger.error('Gagal melihat sandi akun kecamatan:', error);
      res.status(500).json({ success: false, message: 'Gagal memuat sandi akun kecamatan' });
    }
  }

  /**
   * POST /kecamatan/:id/reset-sandi — kembalikan ke sandi default.
   *
   * Sengaja tidak menerima sandi pilihan staf: sandi default memicu layar wajib
   * ganti sandi saat kecamatan login berikutnya, jadi sandi yang dibacakan
   * lewat telepon hanya berlaku sekali.
   */
  async resetSandiKecamatan(req, res) {
    try {
      const target = await findAkunKecamatan(req.params.id, req.modulAkunDesa);
      if (!target) return notFound(res, 'Akun kecamatan tidak ditemukan');

      await prisma.users.update({
        where: { id: target.id },
        data: {
          password: await bcrypt.hash(SANDI_DEFAULT, 10),
          plain_password: SANDI_DEFAULT,
          updated_at: new Date(),
        },
      });

      logAksi(req, {
        action: 'update',
        target,
        description: `${req.user.name} (DPMD) menyetel ulang sandi akun ${target.operator_kecamatan ? 'operator ' : ''}kecamatan "${target.name}" (${target.email}) ke sandi default`,
        newValue: { password_reset: true },
      });

      res.json({
        success: true,
        message: 'Sandi akun kecamatan dikembalikan ke sandi default',
        data: { sandi: SANDI_DEFAULT },
      });
    } catch (error) {
      logger.error('Gagal menyetel ulang sandi akun kecamatan:', error);
      res.status(500).json({ success: false, message: 'Gagal menyetel ulang sandi akun kecamatan' });
    }
  }
}

module.exports = new BidangAkunDesaController();
