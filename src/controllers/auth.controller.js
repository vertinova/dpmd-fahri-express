const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { generateToken, invalidateRoleCache, pesanAkunNonaktif } = require('../middlewares/auth');
const prisma = require('../config/prisma');
const logger = require('../utils/logger');
const { validateDesaProfile, mustCompleteDesaProfile } = require('../config/desaProfile');
const { SANDI_DEFAULT, SANDI_DEFAULT_PERANGKAT } = require('../config/sandiDefault');
const { lengkapiIzinTurunan } = require('../config/desaPermissions');
const serverSecurity = require('../services/serverSecurity.service');
const { catatAktivitas } = require('../services/pantauAktivitas');
const duaLangkah = require('../services/duaLangkah.service');

const JWT_SECRET = process.env.JWT_SECRET;

// Password bawaan (seeder). User yang masih memakai ini WAJIB menggantinya dulu.
// Nilainya dipegang bersama dengan Gema, yang bisa menyetel ulang sandi akun
// pegawai ke sandi ini — kalau keduanya berbeda, layar ganti sandi tidak muncul.
const DEFAULT_PASSWORD = SANDI_DEFAULT;

// Apakah hash password ini masih sama dengan password default?
const isUsingDefaultPassword = async (passwordHash, role) => {
  try {
    const sandi = role === 'perangkat_desa' ? SANDI_DEFAULT_PERANGKAT : DEFAULT_PASSWORD;
    return await bcrypt.compare(sandi, passwordHash);
  } catch {
    return false;
  }
};

// Validasi koordinat lokasi yang dikirim klien (lokasi WAJIB saat login).
/**
 * Hak akses fitur halaman desa untuk akun operasional (role `desa`).
 * Role lain tidak memakai mekanisme ini sehingga selalu mengembalikan array kosong.
 */
const loadDesaPermissions = async (userId, role) => {
  if (String(role || '').trim().toLowerCase() !== 'desa') return [];
  try {
    const rows = await prisma.desa_user_permissions.findMany({
      where: { user_id: BigInt(String(userId)) },
      select: { permission_key: true }
    });
    return lengkapiIzinTurunan(rows.map((row) => row.permission_key));
  } catch (error) {
    logger.error(`Gagal memuat hak akses desa untuk user ${userId}:`, error.message);
    return [];
  }
};

/**
 * Status akun kecamatan untuk frontend: akun utama atau operator, dan bila
 * operator, fitur apa saja yang boleh dibukanya. Akun utama (dan role lain)
 * mendapat daftar kosong — frontend membaca `operator_kecamatan` dulu.
 */
const loadKecamatanAkses = async (user) => {
  if (String(user.role || '').trim().toLowerCase() !== 'kecamatan' || !user.operator_kecamatan) {
    return { operator_kecamatan: false, kecamatan_permissions: [] };
  }
  try {
    const rows = await prisma.kecamatan_user_permissions.findMany({
      where: { user_id: BigInt(String(user.id)) },
      select: { permission_key: true }
    });
    return { operator_kecamatan: true, kecamatan_permissions: rows.map((row) => row.permission_key) };
  } catch (error) {
    logger.error(`Gagal memuat hak akses operator kecamatan ${user.id}:`, error.message);
    return { operator_kecamatan: true, kecamatan_permissions: [] };
  }
};

/**
 * Lampirkan identitas dinas (BPKAD, DLH, dst.) ke payload user.
 *
 * Front-end membedakan akun dinas "pelihat" (BPKAD/Inspektorat) dari verifikator
 * teknis lewat `user.dinas.kode_dinas`, jadi data ini harus ikut di login,
 * verifyToken, maupun /auth/profile — sesi aplikasi ini tidak pernah
 * kedaluwarsa, sehingga akun lama hanya menerima info baru lewat profil.
 */
const attachDinasInfo = async (responseData, dinasId) => {
  if (!dinasId) return;
  try {
    const dinas = await prisma.master_dinas.findUnique({
      where: { id: Number(dinasId) },
      select: { id: true, kode_dinas: true, nama_dinas: true, singkatan: true }
    });
    if (dinas) responseData.dinas = dinas;
  } catch (error) {
    logger.warn(`Gagal memuat data dinas ${dinasId}:`, error.message);
  }
};

const parseCoordinate = (value, min, max) => {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
};

// Kolom user yang dimuat untuk login (sandi + relasi pegawai/bidang).
const PILIH_USER_LOGIN = {
  id: true,
  name: true,
  email: true,
  password: true,
  role: true,
  avatar: true,
  desa_id: true,
  jabatan_desa: true,
  no_hp: true,
  kecamatan_id: true,
  operator_kecamatan: true,
  is_active: true,
  bidang_id: true,
  dinas_id: true,
  pegawai_id: true,
  pegawai: {
    select: {
      id_pegawai: true,
      id_bidang: true,
      sub_bidang: true,
      nama_pegawai: true,
      nip: true,
      jabatan: true,
      tanggal_lahir: true,
      status_kepegawaian: true,
      pangkat: true,
      golongan: true,
      bidangs: {
        select: {
          id: true,
          nama: true
        }
      }
    }
  }
};

/**
 * Bagian sukses login: catat riwayat, daftarkan perangkat, susun data user,
 * lalu terbitkan token. Dipakai login biasa dan jalur 2FA (mfa: true).
 */
const selesaikanLogin = async (req, res, user, { latitude = null, longitude = null, mfa = false, tambahan = {} } = {}) => {
  logger.info(`✅ Login successful: ${user.email} (${user.role})`);

  // Role user disimpan di cache middleware selama 60 detik. Bila rolenya baru
  // saja diubah langsung di database (migrasi/SQL manual) cache itu masih
  // memegang role lama, sedangkan token yang dibuat di bawah memakai role baru
  // dari baris ini — perbandingan keduanya gagal dan request pertama setelah
  // login dibalas 401 ROLE_CHANGED. Segarkan cache-nya di sini supaya login
  // yang baru saja berhasil tidak langsung dipentalkan.
  invalidateRoleCache(user.id);

  // Record success login history (fire-and-forget) — sertakan koordinat lokasi.
  recordLoginHistory(req, user.id, 'success', { latitude, longitude });
  catatAktivitas(user, { jenis: 'login', teks: 'Masuk ke aplikasi', ip: req.ip });

  // Auto-register device_id if provided
  // Akun perangkat desa dikecualikan: ikatan HP hanya lewat register-device di halaman presensi.
  const { device_id } = req.body;
  if (device_id && user.role !== 'perangkat_desa') {
    await prisma.users.update({
      where: { id: user.id },
      data: { device_id }
    });
    logger.info(`📱 Device registered for ${user.email}: ${device_id.substring(0, 8)}...`);
  }

  // Helper to convert BigInt to string
  const convertBigInt = (value) => {
    if (value === null || value === undefined) return value;
    return typeof value === 'bigint' ? value.toString() : value;
  };

  // Build complete user response with nested desa and kecamatan (same as verifyToken)
  // Priority: get bidang_id from pegawai.id_bidang, fallback to users.bidang_id
  let finalBidangId = user.bidang_id;
  let bidangName = null;
  
  if (user.pegawai && user.pegawai.bidangs) {
    // Use bidang from pegawai relation (more accurate)
    finalBidangId = Number(user.pegawai.id_bidang);
    bidangName = user.pegawai.bidangs.nama;
    
    // Sync users.bidang_id if it doesn't match
    if (user.bidang_id !== finalBidangId) {
      await prisma.users.update({
        where: { id: user.id },
        data: { bidang_id: finalBidangId }
      });
      logger.info(`🔧 Synced bidang_id for user ${user.email}: ${user.bidang_id} → ${finalBidangId}`);
    }
  }

  // Generate JWT token AFTER finalBidangId is determined
  // Create user object with correct bidang_id for token generation
  const userForToken = {
    ...user,
    bidang_id: finalBidangId
  };
  const token = generateToken({ ...userForToken, mfa });
  
  const responseData = {
    id: convertBigInt(user.id),
    name: user.name,
    email: user.email,
    role: user.role,
    avatar: user.avatar || null,
    desa_id: convertBigInt(user.desa_id),
    kecamatan_id: convertBigInt(user.kecamatan_id),
    bidang_id: finalBidangId,
    bidang_name: bidangName,
    dinas_id: convertBigInt(user.dinas_id),
    pegawai_id: convertBigInt(user.pegawai_id),
    nip: user.pegawai?.nip || null,
    jabatan: user.pegawai?.jabatan || null,
    tanggal_lahir: user.pegawai?.tanggal_lahir || null,
    status_kepegawaian: user.pegawai?.status_kepegawaian?.replace(/_/g, ' ') || null,
    pangkat: user.pegawai?.pangkat || null,
    golongan: user.pegawai?.golongan || null,
    sub_bidang: user.pegawai?.sub_bidang || null,
    // Wajib ganti password bila masih memakai password default 'password'.
    must_change_password: await isUsingDefaultPassword(user.password, user.role),
    // Fitur halaman desa yang boleh dibuka akun ini (diatur Admin Desa).
    desa_permissions: await loadDesaPermissions(user.id, user.role),
    // Akun utama kecamatan atau operator, beserta fitur operatornya.
    ...(await loadKecamatanAkses(user)),
    jabatan_desa: user.jabatan_desa || null,
    no_hp: user.no_hp || null,
    // Admin Desa wajib melengkapi identitas dulu sebelum boleh beraktivitas.
    must_complete_profile: mustCompleteDesaProfile(user)
  };

  // If user has desa_id, fetch related desa and kecamatan
  if (user.desa_id) {
    try {
      const desa = await prisma.desas.findUnique({
        where: { id: user.desa_id },
        select: {
          id: true,
          nama: true,
          kode: true,
          kecamatan_id: true,
          status_pemerintahan: true
        }
      });

      if (desa) {
        responseData.desa = {
          id: convertBigInt(desa.id),
          nama: desa.nama,
          kode: desa.kode,
          kecamatan_id: convertBigInt(desa.kecamatan_id),
          status_pemerintahan: desa.status_pemerintahan
        };

        // Fetch related kecamatan
        const kecamatan = await prisma.kecamatans.findUnique({
          where: { id: desa.kecamatan_id },
          select: {
            id: true,
            nama: true,
            kode: true
          }
        });

        if (kecamatan) {
          responseData.desa.kecamatan = {
            id: convertBigInt(kecamatan.id),
            nama: kecamatan.nama,
            kode: kecamatan.kode
          };
        }
      }
    } catch (error) {
      logger.warn(`Failed to fetch desa/kecamatan for user ${user.email}:`, error);
      // Continue without desa data if fetch fails
    }
  }

  // If user has kecamatan_id (and no desa_id), fetch kecamatan name directly
  if (user.kecamatan_id && !responseData.desa) {
    try {
      const kecamatan = await prisma.kecamatans.findUnique({
        where: { id: user.kecamatan_id },
        select: {
          id: true,
          nama: true,
          kode: true
        }
      });

      if (kecamatan) {
        responseData.kecamatan_name = kecamatan.nama;
        responseData.kecamatan = {
          id: convertBigInt(kecamatan.id),
          nama: kecamatan.nama,
          kode: kecamatan.kode
        };
      }
    } catch (error) {
      logger.warn(`Failed to fetch kecamatan for user ${user.email}:`, error);
    }
  }

  await attachDinasInfo(responseData, user.dinas_id);

  return res.status(200).json({
    success: true,
    message: 'Login successful',
    data: {
      token,
      user: responseData,
      ...tambahan
    }
  });
};

/**
 * Login perangkat desa dengan NIPD. Akun dibuat otomatis pada login pertama
 * (sandi awal 'perangkatdesa') dan diikat ke aparatur_desa.id, bukan ke angka
 * NIPD, karena NIPD bisa dihitung ulang Pemdes. Hanya aparatur Aktif yang
 * sudah terverifikasi (berNIPD) yang boleh masuk.
 */
/** Sandi sudah benar tapi akun wajib 2FA: kirim tiket untuk langkah kode/pemasangan, sesi belum terbit. */
const minta2fa = async (res, user) => {
  const aktif = await duaLangkah.sudahAktif(user.id);
  // Sandi sudah benar: jangan dihitung login gagal oleh loginRateLimiter (IP kantor dipakai bersama).
  res.locals.langkah2fa = true;
  return res.status(403).json({
    success: false,
    code: aktif ? 'PERLU_KODE_2FA' : 'PERLU_PASANG_2FA',
    // Pesan ini dibaca klien lama (aplikasi Flutter/PWA lama) yang belum punya layar 2FA.
    message: (aktif
      ? 'Masukkan kode 6 digit dari aplikasi Google Authenticator.'
      : 'Akun ini wajib memasang verifikasi 2 langkah (Google Authenticator).')
      + ' Bila kolom kode tidak muncul, perbarui aplikasi atau masuk lewat browser.',
    data: { tiket_2fa: duaLangkah.buatTiket(user.id), email: user.email }
  });
};

const loginPerangkatDesa = async (req, res, nipd, password, koordinat) => {
  const gagal = (alasan) => {
    serverSecurity.onLoginFailed({ ip: req.ip, email: nipd, userAgent: req.headers['user-agent'], alasan });
    return res.status(401).json({ success: false, message: 'NIPD atau kata sandi salah' });
  };

  const aparatur = await prisma.aparatur_desa.findFirst({
    where: { nipd, status: 'Aktif', status_verifikasi: 'terverifikasi' },
    select: { id: true, desa_id: true, nama_lengkap: true, jabatan: true }
  });
  if (!aparatur) {
    logger.warn(`Login perangkat desa gagal: NIPD tidak terdaftar - ${nipd}`);
    return gagal('NIPD tidak terdaftar');
  }

  let user = await prisma.users.findUnique({ where: { aparatur_desa_id: aparatur.id }, select: PILIH_USER_LOGIN });

  if (!user) {
    if (password !== SANDI_DEFAULT_PERANGKAT) return gagal('sandi salah');
    const data = {
      name: aparatur.nama_lengkap,
      email: `perangkat-${aparatur.id}@presensi.dpmd.local`,
      password: await bcrypt.hash(SANDI_DEFAULT_PERANGKAT, 10),
      role: 'perangkat_desa',
      desa_id: aparatur.desa_id,
      jabatan_desa: aparatur.jabatan,
      aparatur_desa_id: aparatur.id,
      is_active: true,
      created_at: new Date(),
      updated_at: new Date()
    };
    try {
      user = await prisma.users.create({ data, select: PILIH_USER_LOGIN });
    } catch (error) {
      // Dua login pertama serentak: yang kedua mengambil akun yang baru dibuat.
      if (error.code !== 'P2002') throw error;
      user = await prisma.users.findUnique({ where: { aparatur_desa_id: aparatur.id }, select: PILIH_USER_LOGIN });
      if (!user) throw error;
    }
  } else if (!(await bcrypt.compare(password, user.password))) {
    return gagal('sandi salah');
  }

  if (user.is_active === false) {
    return res.status(403).json({ success: false, code: 'AKUN_NONAKTIF', message: pesanAkunNonaktif(user.role) });
  }

  // Nama/desa/jabatan mengikuti data aparatur terkini.
  const sinkron = {};
  if (user.name !== aparatur.nama_lengkap) sinkron.name = aparatur.nama_lengkap;
  if (String(user.desa_id) !== String(aparatur.desa_id)) sinkron.desa_id = aparatur.desa_id;
  if (user.jabatan_desa !== aparatur.jabatan) sinkron.jabatan_desa = aparatur.jabatan;
  if (Object.keys(sinkron).length) {
    user = await prisma.users.update({ where: { id: user.id }, data: { ...sinkron, updated_at: new Date() }, select: PILIH_USER_LOGIN });
  }

  if (duaLangkah.wajib2fa(user.role)) return minta2fa(res, user);
  return selesaikanLogin(req, res, user, koordinat);
};

/**
 * Login - Validate credentials and return Express JWT token
 */
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required'
      });
    }

    // Lokasi TIDAK lagi diminta di halaman login. Koordinat tetap diterima
    // (opsional) supaya klien lama yang masih mengirimnya — mis. PWA yang
    // belum diperbarui — tercatat di riwayat login; tanpa koordinat login
    // tetap berjalan dan riwayatnya berisi null.
    const latitude = parseCoordinate(req.body.latitude, -90, 90);
    const longitude = parseCoordinate(req.body.longitude, -180, 180);

    // NIPD (20 digit) dikirim di field `email`: jalur login perangkat desa.
    const kandidatNipd = String(email).trim();
    if (/^\d{20}$/.test(kandidatNipd)) {
      return loginPerangkatDesa(req, res, kandidatNipd, password, { latitude, longitude });
    }

    // Query user from database using Prisma
    const user = await prisma.users.findUnique({
      where: { email },
      select: PILIH_USER_LOGIN
    });

    if (!user) {
      logger.warn(`Login failed: User not found - ${email}`);
      serverSecurity.onLoginFailed({ ip: req.ip, email, userAgent: req.headers['user-agent'], alasan: 'email tidak terdaftar' });
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      logger.warn(`Login failed: Invalid password - ${email}`);
      serverSecurity.onLoginFailed({ ip: req.ip, email, userAgent: req.headers['user-agent'], alasan: 'sandi salah' });
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Operator kecamatan yang dinonaktifkan akun utamanya tidak boleh masuk lagi.
    if (user.role === 'kecamatan' && user.operator_kecamatan && user.is_active === false) {
      logger.warn(`Login ditolak: operator kecamatan nonaktif - ${email}`);
      return res.status(403).json({
        success: false,
        code: 'OPERATOR_KECAMATAN_NONAKTIF',
        message: 'Akun operator Anda sudah dinonaktifkan. Hubungi akun utama kecamatan.'
      });
    }

    // Hapus akun di semua jalur diganti menonaktifkan (supaya log aktivitasnya
    // tidak ikut terhapus CASCADE), jadi akun nonaktif apa pun tidak boleh masuk.
    if (user.is_active === false) {
      logger.warn(`Login ditolak: akun nonaktif - ${email} (${user.role})`);
      return res.status(403).json({
        success: false,
        code: 'AKUN_NONAKTIF',
        message: pesanAkunNonaktif(user.role)
      });
    }

    if (duaLangkah.wajib2fa(user.role)) return minta2fa(res, user);
    return selesaikanLogin(req, res, user, { latitude, longitude });
  } catch (error) {
    logger.error('Login error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

/**
 * Parse user-agent string into device info
 */
const parseUserAgent = (ua) => {
  if (!ua) return { device_type: 'unknown', browser: 'unknown', os: 'unknown' };

  // Detect device type
  let device_type = 'desktop';
  if (/mobile|android|iphone|ipod|blackberry|opera mini|iemobile/i.test(ua)) device_type = 'mobile';
  else if (/tablet|ipad|playbook|silk/i.test(ua)) device_type = 'tablet';

  // Detect browser
  let browser = 'unknown';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua) && !/chrome/i.test(ua)) browser = 'Safari';

  // Detect OS
  let os = 'unknown';
  if (/windows/i.test(ua)) os = 'Windows';
  else if (/macintosh|mac os/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua) && !/android/i.test(ua)) os = 'Linux';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';

  return { device_type, browser, os };
};

/**
 * Record login history (fire-and-forget, no await needed)
 */
const recordLoginHistory = (req, userId, status = 'success', location = {}) => {
  try {
    const ip = req.headers['x-forwarded-for']?.split(',')[0].trim()
      || req.headers['x-real-ip']
      || req.connection?.remoteAddress
      || req.socket?.remoteAddress
      || null;
    const ua = req.headers['user-agent'] || null;
    const { device_type, browser, os } = parseUserAgent(ua);

    prisma.login_histories.create({
      data: {
        user_id: BigInt(userId),
        ip_address: ip,
        user_agent: ua ? ua.substring(0, 500) : null,
        device_id: req.body.device_id || null,
        device_type,
        browser,
        os,
        status,
        latitude: location.latitude ?? null,
        longitude: location.longitude ?? null
      }
    }).catch(err => logger.error('Failed to record login history:', err));
  } catch (err) {
    logger.error('recordLoginHistory error:', err);
  }
};

/**
 * Verify Token - Check if Express JWT token is valid and return complete user data
 */
const verifyToken = async (req, res) => {
  try {
    // req.user already populated by auth middleware
    const userId = req.user.id;
    
    // Fetch complete user data with desa and kecamatan relations
    const user = await prisma.users.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        password: true,
        avatar: true,
        desa_id: true,
        jabatan_desa: true,
        no_hp: true,
        kecamatan_id: true,
        operator_kecamatan: true,
        is_active: true,
        bidang_id: true,
        dinas_id: true,
        pegawai_id: true,
        pegawai: {
          select: {
            id_pegawai: true,
            id_bidang: true,
            sub_bidang: true,
            nip: true,
            jabatan: true,
            tanggal_lahir: true,
            status_kepegawaian: true,
            pangkat: true,
            golongan: true,
            bidangs: {
              select: {
                id: true,
                nama: true
              }
            }
          }
        }
      }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Helper to convert BigInt to string
    const convertBigInt = (value) => {
      if (value === null || value === undefined) return value;
      return typeof value === 'bigint' ? value.toString() : value;
    };

    // Prepare response data
    const bidangName = user.pegawai?.bidangs?.nama || null;
    const responseData = {
      id: convertBigInt(user.id),
      name: user.name,
      email: user.email,
      role: user.role,
      avatar: user.avatar || null,
      desa_id: convertBigInt(user.desa_id),
      kecamatan_id: convertBigInt(user.kecamatan_id),
      bidang_id: convertBigInt(user.bidang_id),
      bidang_name: bidangName,
      dinas_id: convertBigInt(user.dinas_id),
      pegawai_id: convertBigInt(user.pegawai_id),
      nip: user.pegawai?.nip || null,
      jabatan: user.pegawai?.jabatan || null,
      tanggal_lahir: user.pegawai?.tanggal_lahir || null,
      status_kepegawaian: user.pegawai?.status_kepegawaian?.replace(/_/g, ' ') || null,
      pangkat: user.pegawai?.pangkat || null,
      golongan: user.pegawai?.golongan || null,
      sub_bidang: user.pegawai?.sub_bidang || null,
      // Wajib ganti password bila masih memakai password default 'password'.
      must_change_password: await isUsingDefaultPassword(user.password, user.role),
      // Fitur halaman desa yang boleh dibuka akun ini (diatur Admin Desa).
      desa_permissions: await loadDesaPermissions(user.id, user.role),
      // Akun utama kecamatan atau operator, beserta fitur operatornya.
      ...(await loadKecamatanAkses(user)),
      jabatan_desa: user.jabatan_desa || null,
      no_hp: user.no_hp || null,
      // Admin Desa wajib melengkapi identitas dulu sebelum boleh beraktivitas.
      must_complete_profile: mustCompleteDesaProfile(user)
    };

    // If user has desa_id, fetch desa data with kecamatan
    if (user.desa_id) {
      const desa = await prisma.desas.findUnique({
        where: { id: user.desa_id },
        select: {
          id: true,
          nama: true,
          kode: true,
          kecamatan_id: true,
          status_pemerintahan: true
        }
      });

      if (desa) {
        responseData.desa = {
          id: convertBigInt(desa.id),
          nama: desa.nama,
          kode: desa.kode,
          kecamatan_id: convertBigInt(desa.kecamatan_id),
          status_pemerintahan: desa.status_pemerintahan
        };

        // Fetch kecamatan data
        const kecamatan = await prisma.kecamatans.findUnique({
          where: { id: desa.kecamatan_id },
          select: {
            id: true,
            nama: true,
            kode: true
          }
        });

        if (kecamatan) {
          responseData.desa.kecamatan = {
            id: convertBigInt(kecamatan.id),
            nama: kecamatan.nama,
            kode: kecamatan.kode
          };
        }
      }
    }

    // If user has kecamatan_id (and no desa), fetch kecamatan name directly
    if (user.kecamatan_id && !responseData.desa) {
      try {
        const kecamatan = await prisma.kecamatans.findUnique({
          where: { id: user.kecamatan_id },
          select: {
            id: true,
            nama: true,
            kode: true
          }
        });

        if (kecamatan) {
          responseData.kecamatan_name = kecamatan.nama;
          responseData.kecamatan = {
            id: convertBigInt(kecamatan.id),
            nama: kecamatan.nama,
            kode: kecamatan.kode
          };
        }
      } catch (error) {
        logger.warn(`Failed to fetch kecamatan for user ${user.email}:`, error);
      }
    }

    await attachDinasInfo(responseData, user.dinas_id);

    return res.status(200).json({
      success: true,
      data: {
        user: responseData
      }
    });
  } catch (error) {
    logger.error('Verify token error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

/**
 * Get Profile - Get current user profile with complete relations
 */
const getProfile = async (req, res) => {
  try {
    const userId = req.user.id;

    // Fetch complete user data
    const user = await prisma.users.findUnique({
      where: { id: BigInt(userId) },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        password: true,
        avatar: true,
        desa_id: true,
        jabatan_desa: true,
        no_hp: true,
        kecamatan_id: true,
        operator_kecamatan: true,
        is_active: true,
        bidang_id: true,
        dinas_id: true,
        pegawai_id: true,
        pegawai: {
          select: {
            id_pegawai: true,
            id_bidang: true,
            sub_bidang: true,
            nip: true,
            jabatan: true,
            tanggal_lahir: true,
            status_kepegawaian: true,
            pangkat: true,
            golongan: true,
            bidangs: {
              select: {
                id: true,
                nama: true
              }
            }
          }
        }
      }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Helper to convert BigInt to string
    const convertBigInt = (value) => {
      if (value === null || value === undefined) return value;
      return typeof value === 'bigint' ? value.toString() : value;
    };

    // Prepare response data
    const bidangName = user.pegawai?.bidangs?.nama || null;
    const responseData = {
      id: convertBigInt(user.id),
      name: user.name,
      email: user.email,
      role: user.role,
      avatar: user.avatar || null,
      desa_id: convertBigInt(user.desa_id),
      kecamatan_id: convertBigInt(user.kecamatan_id),
      bidang_id: convertBigInt(user.bidang_id),
      bidang_name: bidangName,
      dinas_id: convertBigInt(user.dinas_id),
      pegawai_id: convertBigInt(user.pegawai_id),
      nip: user.pegawai?.nip || null,
      jabatan: user.pegawai?.jabatan || null,
      tanggal_lahir: user.pegawai?.tanggal_lahir || null,
      status_kepegawaian: user.pegawai?.status_kepegawaian?.replace(/_/g, ' ') || null,
      pangkat: user.pegawai?.pangkat || null,
      golongan: user.pegawai?.golongan || null,
      sub_bidang: user.pegawai?.sub_bidang || null,
      // Wajib ganti password bila masih memakai password default 'password'.
      must_change_password: await isUsingDefaultPassword(user.password, user.role),
      // Fitur halaman desa yang boleh dibuka akun ini (diatur Admin Desa).
      desa_permissions: await loadDesaPermissions(user.id, user.role),
      // Akun utama kecamatan atau operator, beserta fitur operatornya.
      ...(await loadKecamatanAkses(user)),
      jabatan_desa: user.jabatan_desa || null,
      no_hp: user.no_hp || null,
      // Admin Desa wajib melengkapi identitas dulu sebelum boleh beraktivitas.
      must_complete_profile: mustCompleteDesaProfile(user)
    };

    // If user has desa_id, fetch desa data with kecamatan
    if (user.desa_id) {
      try {
        const desa = await prisma.desas.findUnique({
          where: { id: user.desa_id },
          select: {
            id: true,
            nama: true,
            kode: true,
            kecamatan_id: true,
            status_pemerintahan: true
          }
        });

        if (desa) {
          responseData.desa = {
            id: convertBigInt(desa.id),
            nama: desa.nama,
            kode: desa.kode,
            kecamatan_id: convertBigInt(desa.kecamatan_id),
            status_pemerintahan: desa.status_pemerintahan
          };

          // Fetch kecamatan data
          const kecamatan = await prisma.kecamatans.findUnique({
            where: { id: desa.kecamatan_id },
            select: {
              id: true,
              nama: true,
              kode: true
            }
          });

          if (kecamatan) {
            responseData.desa.kecamatan = {
              id: convertBigInt(kecamatan.id),
              nama: kecamatan.nama,
              kode: kecamatan.kode
            };
          }
        }
      } catch (error) {
        logger.warn(`Failed to fetch desa/kecamatan for user ID ${userId}:`, error);
      }
    }

    // If user has kecamatan_id (and no desa), fetch kecamatan name directly
    if (user.kecamatan_id && !responseData.desa) {
      try {
        const kecamatan = await prisma.kecamatans.findUnique({
          where: { id: user.kecamatan_id },
          select: {
            id: true,
            nama: true,
            kode: true
          }
        });

        if (kecamatan) {
          responseData.kecamatan_name = kecamatan.nama;
          responseData.kecamatan = {
            id: convertBigInt(kecamatan.id),
            nama: kecamatan.nama,
            kode: kecamatan.kode
          };
        }
      } catch (error) {
        logger.warn(`Failed to fetch kecamatan for user ID ${userId}:`, error);
      }
    }

    await attachDinasInfo(responseData, user.dinas_id);

    return res.status(200).json({
      success: true,
      data: responseData
    });
  } catch (error) {
    logger.error('Get profile error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

/**
 * Check VPN Access - Detect if request is from Tailscale VPN
 * SECURITY: Multi-layer VPN detection for production environment
 */
const checkVpnAccess = async (req, res) => {
  try {
    // Get client IP address (handle proxy/forwarded IPs)
    const clientIP = req.headers['x-forwarded-for']?.split(',')[0].trim() || 
                     req.headers['x-real-ip'] || 
                     req.connection.remoteAddress || 
                     req.socket.remoteAddress;

    logger.info(`VPN Check - Client IP: ${clientIP}, Headers: ${JSON.stringify({
      'x-forwarded-for': req.headers['x-forwarded-for'],
      'x-real-ip': req.headers['x-real-ip'],
      'user-agent': req.headers['user-agent']
    })}`);

    // Function to check if IP is in Tailscale range (100.64.0.0/10)
    const isIPInTailscaleRange = (ip) => {
      // Allow localhost for development
      if (ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1') {
        logger.info('✅ VPN Check: Localhost detected (development mode)');
        return true;
      }

      // Remove IPv6 prefix if present
      const cleanIP = ip.replace('::ffff:', '');
      
      // Check Tailscale range: 100.64.0.0 to 100.127.255.255
      const parts = cleanIP.split('.');
      if (parts.length !== 4) return false;
      
      const firstOctet = parseInt(parts[0]);
      const secondOctet = parseInt(parts[1]);
      
      // Tailscale uses 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
      const isInRange = firstOctet === 100 && secondOctet >= 64 && secondOctet <= 127;
      
      if (isInRange) {
        logger.info(`✅ VPN Check: Tailscale IP detected - ${cleanIP}`);
      } else {
        logger.info(`❌ VPN Check: Non-VPN IP - ${cleanIP}`);
      }
      
      return isInRange;
    };

    // SECURITY ENHANCEMENT: Check if request is directly to VPS Tailscale IP
    const requestHost = req.headers.host || req.hostname;
    const isTailscaleDirectAccess = requestHost.startsWith('100.107.112.30'); // VPS Tailscale IP
    
    if (isTailscaleDirectAccess) {
      logger.info(`✅ VPN Check: Direct Tailscale access detected via ${requestHost}`);
      return res.status(200).json({
        success: true,
        data: {
          isVpn: true,
          ip: clientIP,
          accessType: 'direct-tailscale',
          message: 'VPN connection detected (Direct Tailscale Access)'
        }
      });
    }

    // Standard IP range check (for VPN users accessing via public domain)
    const isVpn = isIPInTailscaleRange(clientIP);

    // Additional security: Log VPN access attempts for audit
    if (isVpn) {
      logger.info(`🔐 VPN ACCESS GRANTED: IP=${clientIP}, Host=${requestHost}`);
    } else {
      logger.warn(`⚠️ VPN ACCESS DENIED: IP=${clientIP}, Host=${requestHost}`);
    }

    return res.status(200).json({
      success: true,
      data: {
        isVpn,
        ip: clientIP,
        accessType: isVpn ? 'vpn-range' : 'public',
        message: isVpn ? 'VPN connection detected' : 'Not connected via VPN'
      }
    });
  } catch (error) {
    logger.error('Check VPN error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

/**
 * Check Tailscale VPN - Strict verification for VPN access
 * HYBRID APPROACH: Check both IP range AND secret key
 * - If from Tailscale IP: Auto-grant access
 * - If from public IP but has valid secret: Grant access (for Cloudflare/proxy cases)
 */
const checkTailscaleVpn = async (req, res) => {
  try {
    // Get all possible IP sources
    const forwardedFor = req.headers['x-forwarded-for'];
    const realIP = req.headers['x-real-ip'];
    const cfConnectingIP = req.headers['cf-connecting-ip']; // Cloudflare
    const remoteAddr = req.connection.remoteAddress || req.socket.remoteAddress;
    
    // 🔥 DEBUG: Log ALL IP headers
    logger.info('🌐 IP Detection Debug:', {
      'X-Forwarded-For': forwardedFor,
      'X-Real-IP': realIP,
      'CF-Connecting-IP': cfConnectingIP,
      'Remote Address': remoteAddr,
      'All Headers': JSON.stringify(req.headers, null, 2)
    });
    
    // Get VPN secret key from query or header
    const vpnSecret = req.query.secret || req.headers['x-vpn-secret'];
    const expectedSecret = process.env.VPN_SECRET_KEY || 'DPMD-INTERNAL-2025'; // Set in .env
    
    // Parse forwarded IPs - Try multiple sources in priority order
    let clientIP = remoteAddr;
    
    // Priority 1: Cloudflare connecting IP (most reliable)
    if (cfConnectingIP) {
      clientIP = cfConnectingIP.trim();
      logger.info('🔍 Using CF-Connecting-IP:', clientIP);
    }
    // Priority 2: X-Real-IP (common with Nginx)
    else if (realIP) {
      clientIP = realIP.trim();
      logger.info('🔍 Using X-Real-IP:', clientIP);
    }
    // Priority 3: X-Forwarded-For (take LAST IP = closest to server)
    else if (forwardedFor) {
      const ips = forwardedFor.split(',').map(ip => ip.trim());
      // For Tailscale, the LAST IP is usually the real client IP
      clientIP = ips[ips.length - 1];
      logger.info('🔍 Using X-Forwarded-For (last IP):', clientIP, 'from chain:', ips);
    }
    // Priority 4: Direct connection
    else {
      logger.info('🔍 Using remoteAddress:', clientIP);
    }

    logger.info(`🔐 Tailscale VPN Check:`, {
      ip: clientIP,
      hasSecret: !!vpnSecret,
      secretMatch: vpnSecret === expectedSecret,
      headers: {
        'x-forwarded-for': forwardedFor,
        'x-real-ip': realIP,
        'host': req.headers.host
      }
    });

    // Function to check if IP is in Tailscale range (100.64.0.0/10)
    const isIPInTailscaleRange = (ip) => {
      // Allow localhost for development
      if (ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1') {
        logger.info('✅ Tailscale Check: Localhost detected (development mode)');
        return true;
      }

      // Remove IPv6 prefix if present
      const cleanIP = ip.replace('::ffff:', '');
      
      // Check Tailscale range: 100.64.0.0 to 100.127.255.255
      const parts = cleanIP.split('.');
      if (parts.length !== 4) return false;
      
      const firstOctet = parseInt(parts[0]);
      const secondOctet = parseInt(parts[1]);
      
      // Tailscale uses 100.64.0.0/10
      return firstOctet === 100 && secondOctet >= 64 && secondOctet <= 127;
    };

    const isVpnIP = isIPInTailscaleRange(clientIP);
    const hasValidSecret = vpnSecret && vpnSecret === expectedSecret;

    // ✅ GRANT ACCESS IF: Tailscale IP OR valid secret key
    if (isVpnIP || hasValidSecret) {
      const accessMethod = isVpnIP ? 'tailscale-ip' : 'secret-key';
      logger.info(`✅ VPN ACCESS GRANTED via ${accessMethod}: IP=${clientIP}`);
      
      return res.status(200).json({
        success: true,
        data: {
          isVpn: true,
          ip: clientIP,
          accessMethod,
          message: 'VPN access verified'
        }
      });
    }

    // ❌ DENY ACCESS
    logger.warn(`🚫 VPN ACCESS BLOCKED: IP=${clientIP}, InvalidSecret=${!!vpnSecret && !hasValidSecret}`);
    return res.status(403).json({
      success: false,
      message: 'VPN connection or valid secret key required',
      data: {
        isVpn: false,
        ip: clientIP,
        reason: 'Not connected via Tailscale VPN and no valid secret provided'
      }
    });
  } catch (error) {
    logger.error('Tailscale VPN check error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

/**
 * Force Change Password - khusus user yang MASIH memakai password default.
 * Tidak butuh password lama (user terbukti default & sudah terautentikasi sesi ini).
 *
 * Untuk akun operator desa, layar ini sekaligus meminta IDENTITAS.
 *
 * Alasannya: akun operator kini bisa dibuat massal oleh staf bidang, dan akun
 * hasil pembuatan massal lahir tanpa pemilik — namanya sementara ("Operator
 * Bantuan Keuangan Desa Caringin") dan tidak ada nomor yang bisa dihubungi.
 * Tanpa langkah ini, setiap unggahan desa tercatat atas nama pemegang jabatan
 * yang tidak diketahui siapa orangnya. Satu-satunya saat orang itu pasti ada
 * di depan layar adalah login pertamanya, jadi identitas diminta di sini —
 * di pop-up yang memang tidak bisa dilewati.
 */
const forceChangePassword = async (req, res) => {
  try {
    const userId = req.user.id;
    const { newPassword } = req.body;

    if (!newPassword || typeof newPassword !== 'string') {
      return res.status(400).json({ success: false, message: 'Password baru wajib diisi' });
    }
    if (newPassword.length < 8) {
      return res.status(422).json({ success: false, message: 'Password baru minimal 8 karakter' });
    }
    if (newPassword === DEFAULT_PASSWORD || newPassword === SANDI_DEFAULT_PERANGKAT) {
      return res.status(422).json({ success: false, message: "Password tidak boleh memakai password default '" + newPassword + "'" });
    }

    const user = await prisma.users.findUnique({ where: { id: BigInt(userId) } });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
    }

    // Hanya boleh dipakai bila memang masih memakai password default.
    if (!(await isUsingDefaultPassword(user.password, user.role))) {
      return res.status(409).json({ success: false, message: 'Password Anda sudah bukan default, tidak perlu diganti di sini' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    const dataUpdate = {
      password: hashedPassword,
      plain_password: (user.role === 'superadmin' || user.role === 'perangkat_desa') ? null : newPassword
    };

    // Identitas operator desa. Hanya untuk role 'desa': role lain sudah punya
    // identitas dari data pegawai, dan memaksa mereka mengisinya di sini justru
    // membuat dua sumber yang bisa berbeda.
    if (user.role === 'desa') {
      // Aturannya sama persis dengan identitas Admin Desa — termasuk penolakan
      // nama bawaan sistem seperti "Operator Bantuan Keuangan Desa Caringin".
      const identitas = validateDesaProfile({
        name: req.body.name,
        jabatan_desa: req.body.jabatan_desa,
        no_hp: req.body.no_hp
      });

      if (!identitas.valid) {
        return res.status(422).json({
          success: false,
          code: 'IDENTITAS_BELUM_LENGKAP',
          message: Object.values(identitas.errors)[0],
          errors: identitas.errors
        });
      }

      dataUpdate.name = identitas.value.name.slice(0, 255);
      dataUpdate.jabatan_desa = identitas.value.jabatan_desa.slice(0, 100);
      dataUpdate.no_hp = identitas.value.no_hp;
      dataUpdate.updated_at = new Date();
    }

    await prisma.users.update({
      where: { id: BigInt(userId) },
      data: dataUpdate
    });

    logger.info(`🔑 Default password changed for ${user.email}`);
    return res.json({
      success: true,
      message: 'Password berhasil diganti',
      // Dikembalikan supaya sesi di perangkat langsung memakai identitas baru —
      // sesi aplikasi ini tidak pernah kedaluwarsa, jadi tanpa ini nama lama
      // ("Operator ...") akan menempel sampai user keluar sendiri.
      data: {
        name: dataUpdate.name || user.name,
        jabatan_desa: dataUpdate.jabatan_desa ?? user.jabatan_desa,
        no_hp: dataUpdate.no_hp ?? user.no_hp
      }
    });
  } catch (error) {
    logger.error('forceChangePassword error:', error);
    return res.status(500).json({ success: false, message: 'Gagal mengganti password', error: error.message });
  }
};

/**
 * Tukar token kedaluwarsa dengan token baru, tanpa memaksa user login ulang.
 *
 * Sesi di aplikasi ini memang dirancang permanen — user hanya keluar kalau dia
 * sendiri menekan keluar. Tapi JWT-nya berumur JWT_EXPIRES_IN (7 hari): kalau
 * PWA tidak dibuka selama itu, perpanjangan bergulir lewat header
 * X-Renewed-Token tidak pernah kebagian jalan dan tokennya mati. Tanpa endpoint
 * ini, request pertama setelah user kembali dibalas 401 dan dia terlempar keluar
 * padahal tidak pernah menekan keluar.
 *
 * Sengaja TIDAK memakai middleware `auth` (tokennya memang sudah kedaluwarsa).
 * Yang tetap diperiksa: tanda tangan token harus sah, akunnya harus masih ada
 * dan aktif, dan rolenya harus sama dengan yang tercatat di token. Jadi
 * pemanggilnya tetap wajib memegang token yang pernah kita terbitkan sendiri.
 */
const renewToken = async (req, res) => {
  try {
    const token = String(
      req.body?.token || req.header('Authorization')?.replace('Bearer ', '') || ''
    ).trim();

    if (!token) {
      return res.status(400).json({
        success: false,
        code: 'TOKEN_REQUIRED',
        message: 'Token lama wajib disertakan'
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });
    } catch {
      // Tanda tangan tidak cocok / token bukan terbitan kita.
      return res.status(401).json({
        success: false,
        code: 'SESSION_INVALID',
        message: 'Sesi tidak dikenali. Silakan login kembali.'
      });
    }

    const user = await prisma.users.findUnique({
      where: { id: BigInt(String(decoded.id)) },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        is_active: true,
        desa_id: true,
        kecamatan_id: true,
        bidang_id: true,
        dinas_id: true
      }
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        code: 'SESSION_INVALID',
        message: 'Akun tidak ditemukan. Silakan login kembali.'
      });
    }

    if (!user.is_active) {
      return res.status(401).json({
        success: false,
        code: 'ACCOUNT_INACTIVE',
        message: 'Akun Anda dinonaktifkan. Hubungi admin.'
      });
    }

    if (String(user.role) !== String(decoded.role)) {
      return res.status(401).json({
        success: false,
        code: 'ROLE_CHANGED',
        message: 'Hak akses akun Anda telah diperbarui. Silakan login kembali.'
      });
    }

    // Sesi lama (tanpa tanda 2FA) tidak boleh diperpanjang.
    if (duaLangkah.wajib2fa(user.role) && decoded.mfa !== true) {
      return res.status(401).json({
        success: false,
        code: 'WAJIB_2FA',
        message: 'Semua akun kini wajib verifikasi 2 langkah (Google Authenticator). Silakan login kembali.'
      });
    }

    invalidateRoleCache(user.id);
    logger.info(`♻️  Sesi diperbarui tanpa login ulang: ${user.email} (${user.role})`);

    return res.json({
      success: true,
      message: 'Sesi diperbarui',
      data: { token: generateToken({ ...user, mfa: decoded.mfa === true }) }
    });
  } catch (error) {
    logger.error('renewToken error:', error);
    return res.status(500).json({
      success: false,
      message: 'Gagal memperbarui sesi',
      error: error.message
    });
  }
};

/**
 * Simpan identitas Admin Desa (nama asli, jabatan, nomor HP).
 * Dipakai oleh popup wajib-isi maupun form ubah identitas di halaman Pengaturan.
 */
const saveDesaProfile = async (req, res) => {
  try {
    const allowedRoles = ['admin_desa', 'desa'];
    if (!allowedRoles.includes(String(req.user.role || '').trim().toLowerCase())) {
      return res.status(403).json({
        success: false,
        message: 'Identitas ini hanya berlaku untuk akun desa'
      });
    }

    const { valid, errors, value } = validateDesaProfile(req.body);
    if (!valid) {
      return res.status(422).json({
        success: false,
        message: 'Data belum lengkap atau tidak valid',
        errors
      });
    }

    const userId = BigInt(String(req.user.id));
    const updated = await prisma.users.update({
      where: { id: userId },
      data: {
        name: value.name,
        jabatan_desa: value.jabatan_desa,
        no_hp: value.no_hp,
        updated_at: new Date()
      },
      select: { id: true, name: true, role: true, jabatan_desa: true, no_hp: true }
    });

    logger.info(`👤 Identitas desa disimpan: ${req.user.email} → ${value.name} (${value.jabatan_desa}, ${value.no_hp})`);

    return res.json({
      success: true,
      message: 'Identitas berhasil disimpan',
      data: {
        name: updated.name,
        jabatan_desa: updated.jabatan_desa,
        no_hp: updated.no_hp,
        must_complete_profile: mustCompleteDesaProfile(updated)
      }
    });
  } catch (error) {
    logger.error('saveDesaProfile error:', error);
    return res.status(500).json({ success: false, message: 'Gagal menyimpan identitas', error: error.message });
  }
};

const TIKET_TIDAK_SAH = {
  success: false,
  code: 'TIKET_2FA_TIDAK_SAH',
  message: 'Sesi verifikasi berakhir. Silakan login ulang.'
};

/** Langkah 2 login pegawai: tampilkan QR (rahasia yang belum aktif dipakai ulang). */
const pasang2fa = async (req, res) => {
  try {
    const isi = duaLangkah.bacaTiket(req.body?.tiket_2fa);
    if (!isi) return res.status(401).json(TIKET_TIDAK_SAH);

    const user = await prisma.users.findUnique({
      where: { id: BigInt(String(isi.id)) },
      select: { id: true, email: true, role: true, is_active: true }
    });
    if (!user || user.is_active === false || !duaLangkah.wajib2fa(user.role)) {
      return res.status(401).json(TIKET_TIDAK_SAH);
    }

    const hasil = await duaLangkah.mulaiPemasangan(user.id, user.email);
    if (!hasil) {
      return res.status(409).json({
        success: false,
        code: 'TFA_SUDAH_AKTIF',
        message: '2FA akun ini sudah aktif. Masukkan kode dari aplikasi.'
      });
    }
    return res.status(200).json({ success: true, data: hasil });
  } catch (error) {
    logger.error('pasang2fa error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * Jalur bersama aktifkan2fa & verifikasi2fa: periksa tiket, jalankan `periksaKode`
 * (hasil berisi `tambahan`, atau null bila kode salah), lalu terbitkan sesi ber-mfa.
 */
const lanjutkanDenganKode = async (req, res, periksaKode) => {
  const isi = duaLangkah.bacaTiket(req.body?.tiket_2fa);
  if (!isi) return res.status(401).json(TIKET_TIDAK_SAH);

  // Jatah dipotong SEBELUM await, sinkron dengan bacaTiket: ratusan permintaan
  // serentak dengan tiket yang sama tidak bisa semuanya lolos pemeriksaan batas.
  const sisa = duaLangkah.catatGagal(isi);
  const hasil = await periksaKode(isi.id, req.body?.kode);
  if (!hasil) {
    const target = await prisma.users.findUnique({
      where: { id: BigInt(String(isi.id)) },
      select: { email: true }
    });
    serverSecurity.onLoginFailed({
      ip: req.ip,
      email: target?.email || null,
      userAgent: req.headers['user-agent'],
      alasan: 'kode 2FA salah'
    });
    if (sisa === 0) {
      return res.status(401).json({
        ...TIKET_TIDAK_SAH,
        message: 'Terlalu banyak kode salah. Silakan login ulang.'
      });
    }
    return res.status(401).json({
      success: false,
      code: 'KODE_2FA_SALAH',
      message: `Kode salah. Sisa percobaan ${sisa}.`
    });
  }

  duaLangkah.habiskanTiket(isi);
  const user = await prisma.users.findUnique({
    where: { id: BigInt(String(isi.id)) },
    select: PILIH_USER_LOGIN
  });
  if (!user) return res.status(401).json(TIKET_TIDAK_SAH);
  if (user.is_active === false) {
    return res.status(403).json({
      success: false,
      code: 'AKUN_NONAKTIF',
      message: pesanAkunNonaktif(user.role)
    });
  }

  const latitude = parseCoordinate(req.body.latitude, -90, 90);
  const longitude = parseCoordinate(req.body.longitude, -180, 180);
  return selesaikanLogin(req, res, user, {
    latitude,
    longitude,
    mfa: true,
    tambahan: hasil.tambahan
  });
};

/** Langkah 3a: kode pertama dari aplikasi mengaktifkan 2FA. */
const aktifkan2fa = async (req, res) => {
  try {
    return await lanjutkanDenganKode(req, res, async (id, kode) => {
      return (await duaLangkah.aktifkan(id, kode)) ? { tambahan: {} } : null;
    });
  } catch (error) {
    logger.error('aktifkan2fa error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/** Langkah 3b: kode 6 digit untuk akun yang sudah memasang 2FA. */
const verifikasi2fa = async (req, res) => {
  try {
    return await lanjutkanDenganKode(req, res, async (id, kode) => {
      return (await duaLangkah.verifikasi(id, kode)) ? { tambahan: {} } : null;
    });
  } catch (error) {
    logger.error('verifikasi2fa error:', error);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

module.exports = {
  login,
  verifyToken,
  getProfile,
  forceChangePassword,
  saveDesaProfile,
  renewToken,
  pasang2fa,
  aktifkan2fa,
  verifikasi2fa
};
