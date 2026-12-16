const prisma = require('../config/prisma');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const PushNotificationService = require('../services/pushNotificationService');
const attendanceAwardService = require('../services/attendanceAward.service');
const { getHolidayReason } = require('../services/holidayCache.service');
const bcrypt = require('bcryptjs');
const logger = require('../utils/logger');
const { SANDI_DEFAULT_PERANGKAT } = require('../config/sandiDefault');
const { invalidateRoleCache } = require('../middlewares/auth');
const duaLangkah = require('../services/duaLangkah.service');
const { hitungMenitKerja, ringkasPeriode, awalAmbil, sekarangWIB, perUser, titikMasuk } = require('../services/menitKerja');
const { kueri, jalankan, galatUnik, BatalTrx } = require('../config/sqlMentah');

// Mesin yang sama melayani dua kelompok: 'pegawai' (/api/absensi) dan
// 'perangkat_desa' (/api/absensi-perangkat). Kelompok dipasang oleh routes.
const kelompokDari = (req) => req.kelompokAbsensi || 'pegawai';
const adalahPerangkat = (req) => kelompokDari(req) === 'perangkat_desa';

const AWALAN_PENGATURAN_PD = 'perangkat_desa.';
const AWALAN_PESAN_PD = 'pd_';
const RADIUS_PERANGKAT_DEFAULT = 200;
const awalanPesan = (req) => (adalahPerangkat(req) ? AWALAN_PESAN_PD : '');

// Bentuk user perangkat desa dari DB; dipetakan ke bentuk pegawai oleh petakanUserPD.
const SELECT_USER_PD = {
  id: true, name: true, email: true, avatar: true, device_id: true, desa_id: true, role: true,
  aparatur_desa: { select: { nama_lengkap: true, jabatan: true, nipd: true, file_pas_foto: true } },
};

// Pas foto dari data Aparatur Desa, dipakai sebagai foto akun perangkat desa.
const fotoAparatur = (a) => (a?.file_pas_foto ? `/uploads/aparatur_desa_files/${a.file_pas_foto}` : null);

// Aparatur yang boleh presensi: aktif, terverifikasi, ber-NIPD.
const FILTER_APARATUR_PRESENSI = {
  status: 'Aktif',
  status_verifikasi: 'terverifikasi',
  AND: [{ nipd: { not: null } }, { nipd: { not: '' } }],
};

/**
 * Ubah user perangkat desa ke bentuk user pegawai (supaya frontend rekap bisa
 * dipakai ulang) plus info desa & kecamatan. Satu query desa untuk semua user.
 */
async function petakanUserPD(daftar) {
  const idDesa = [...new Set(daftar.map(u => u?.desa_id).filter(v => v != null).map(String))].map(BigInt);
  const desas = idDesa.length
    ? await prisma.desas.findMany({
        where: { id: { in: idDesa } },
        select: { id: true, nama: true, kecamatans: { select: { id: true, nama: true } } },
      })
    : [];
  const petaDesa = new Map(desas.map(d => [String(d.id), d]));
  return daftar.map(u => {
    if (!u) return u;
    const { aparatur_desa: a, ...sisa } = u;
    const d = petaDesa.get(String(u.desa_id));
    return {
      ...sisa,
      avatar: fotoAparatur(a) || sisa.avatar,
      pegawai: {
        nama_pegawai: a?.nama_lengkap ?? u.name,
        jabatan: a?.jabatan ?? null,
        nip: a?.nipd ?? null,
        status_kepegawaian: null,
      },
      desa: d ? { id: d.id, nama: d.nama, kecamatan: d.kecamatans } : null,
    };
  });
}

async function ambilUserPD(userWhere) {
  const users = await prisma.users.findMany({ where: userWhere, select: SELECT_USER_PD, orderBy: { name: 'asc' } });
  return petakanUserPD(users);
}

/** Baris absensi + daftar user perangkat dalam cakupan, keduanya sudah dipetakan. */
async function ambilDataPD(where, userWhere) {
  const [rows, users] = await Promise.all([
    prisma.absensi_pegawai.findMany({
      where: { ...where, user: userWhere },
      include: { user: { select: SELECT_USER_PD } },
      orderBy: [{ tanggal: 'desc' }, { jam_masuk: 'asc' }],
    }),
    prisma.users.findMany({ where: userWhere, select: SELECT_USER_PD, orderBy: { name: 'asc' } }),
  ]);
  const dipetakan = await petakanUserPD([...users, ...rows.map(r => r.user)]);
  const userPetaan = dipetakan.slice(0, users.length);
  const userBaris = dipetakan.slice(users.length);
  return [rows.map((r, i) => ({ ...r, user: userBaris[i] })), userPetaan];
}

/**
 * Cakupan user untuk endpoint admin. Kelompok pegawai: baris perangkat desa
 * disingkirkan. Kelompok perangkat desa: user perangkat aktif, dipersempit
 * ?desa_id / ?kecamatan_id (wajib salah satu bila wajib=true).
 */
async function filterAdmin(req, { wajib = false } = {}) {
  if (!adalahPerangkat(req)) return { userWhere: { role: { not: 'perangkat_desa' } } };
  // Operator desa selalu terkunci ke desanya sendiri, apa pun query-nya.
  const { desa_id, kecamatan_id } = req.operatorDesa ? { desa_id: String(req.user.desa_id) } : req.query;
  if (wajib && !desa_id && !kecamatan_id) return { error: 'Pilih kecamatan atau desa' };
  if ((desa_id && !/^\d+$/.test(desa_id)) || (kecamatan_id && !/^\d+$/.test(kecamatan_id))) {
    return { error: 'Filter kecamatan/desa tidak valid' };
  }
  const userWhere = { is_active: true, role: 'perangkat_desa' };
  if (desa_id) {
    userWhere.desa_id = BigInt(desa_id);
  } else if (kecamatan_id) {
    const desas = await prisma.desas.findMany({ where: { kecamatan_id: BigInt(kecamatan_id) }, select: { id: true } });
    userWhere.desa_id = { in: desas.map(d => d.id) };
  }
  return { userWhere };
}

/** Apakah user sasaran termasuk kelompok yang sedang dikelola. */
async function sasaranSesuai(req, userId) {
  const u = await prisma.users.findUnique({ where: { id: BigInt(userId) }, select: { role: true, desa_id: true } });
  if (req.operatorDesa && String(u?.desa_id) !== String(req.user.desa_id)) return false;
  return !!u && (u.role === 'perangkat_desa') === adalahPerangkat(req);
}

/**
 * Data presensi satu akun perangkat desa: kelayakan (aparatur aktif, terverifikasi,
 * ber-NIPD), desa, dan titik kantor dari profil_desas.
 */
async function muatPerangkat(userId) {
  const user = await prisma.users.findUnique({
    where: { id: userId },
    select: {
      name: true, device_id: true, desa_id: true,
      aparatur_desa: { select: { nama_lengkap: true, jabatan: true, nipd: true, status: true, status_verifikasi: true, file_pas_foto: true } },
    },
  });
  const a = user?.aparatur_desa;
  let alasan = null;
  if (!a) alasan = 'Akun belum terhubung ke data aparatur desa';
  else if (a.status !== 'Aktif') alasan = 'Data aparatur tidak berstatus Aktif';
  else if (a.status_verifikasi !== 'terverifikasi') alasan = 'Data aparatur belum diverifikasi Bidang Pemerintahan Desa';
  else if (!a.nipd) alasan = 'NIPD belum diterbitkan';

  const desa = user?.desa_id
    ? await prisma.desas.findUnique({
        where: { id: user.desa_id },
        select: {
          id: true, nama: true,
          kecamatans: { select: { id: true, nama: true } },
          profil_desas: { select: { latitude: true, longitude: true } },
        },
      })
    : null;
  const p = desa?.profil_desas;
  const adaKoordinat = p && p.latitude != null && p.longitude != null;
  return {
    user, aparatur: a, desa, alasan, eligible: !alasan,
    kantor: adaKoordinat ? { lat: Number(p.latitude), lng: Number(p.longitude) } : null,
  };
}

/**
 * Pemeriksaan server untuk clock-in/out perangkat desa. Mengembalikan
 * { tolak: {status, body} } atau { kantor } siap untuk resolveTitikAbsen.
 */
async function siapkanPerangkat(userId, radius) {
  const info = await muatPerangkat(userId);
  if (!info.eligible) {
    return { tolak: { status: 403, body: { success: false, code: 'TIDAK_LAYAK', message: info.alasan } } };
  }
  const libur = checkHoliday(new Date());
  if (libur.isHoliday) {
    return { tolak: { status: 400, body: { success: false, code: 'HARI_LIBUR', message: `Hari ini libur (${libur.reason}). Presensi tidak dibuka.` } } };
  }
  if (!info.kantor) {
    return {
      tolak: {
        status: 400,
        body: {
          success: false,
          code: 'KANTOR_TANPA_KOORDINAT',
          message: 'Lokasi kantor desa belum diatur. Minta operator Aparatur Desa di desa Anda mengatur lokasi kantor desa terlebih dahulu.',
        },
      },
    };
  }
  return { kantor: { ...info.kantor, label: `Kantor Desa ${info.desa?.nama || ''}`.trim(), radius, tanpaKhusus: true } };
}

// Koordinat kantor DPMD Bogor
const KANTOR_LAT = -6.47553948391432;
const KANTOR_LNG = 106.8276556221009;
const MAX_DISTANCE_METERS = 500;

// Status kepegawaian yang wajib absen (Prisma enum keys)
const ABSENSI_REQUIRED_STATUS = [
  'PPPK_Paruh_Waktu',
  'Tenaga_Alih_Daya',
  'Tenaga_Keamanan',
  'Tenaga_Kebersihan',
];

// Status kepegawaian yang TIDAK dihitung terlambat
const NO_TELAT_STATUS = ['Tenaga_Keamanan', 'Tenaga_Kebersihan'];

// Status kepegawaian yang TETAP MASUK di hari Sabtu & Minggu (khusus Tenaga Keamanan)
const WEEKEND_WORK_STATUS = ['Tenaga_Keamanan'];

// Jabatan keywords yang dianggap petugas keamanan (case-insensitive)
const SECURITY_JABATAN_KEYWORDS = ['keamanan', 'security', 'satpam'];

// Daftar hari libur nasional/cuti bersama dipindah ke services/holidayCache.service.js
// (sumber: tabel hari_libur, dengan fallback statis SKB 2026). Lihat checkHoliday().

const REKAP_DAY_LABELS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function formatDateKey(date) {
  return date.toISOString().split('T')[0];
}

function buildWeekdayCalendar(startDate, endDate) {
  const days = [];
  const current = new Date(startDate);
  current.setUTCHours(0, 0, 0, 0);

  while (current <= endDate) {
    const dayOfWeek = current.getUTCDay();
    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
      const day = current.getUTCDate();
      days.push({
        date: formatDateKey(current),
        day,
        day_label: REKAP_DAY_LABELS[dayOfWeek],
        label: `${String(day).padStart(2, '0')} ${REKAP_DAY_LABELS[dayOfWeek]}`,
      });
    }
    current.setUTCDate(current.getUTCDate() + 1);
  }

  return days;
}

/**
 * Cek apakah tanggal adalah hari libur (weekend atau tanggal merah)
 * @param {Date} date - Tanggal yang dicek (dalam WIB)
 * @returns {{ isHoliday: boolean, reason: string|null }}
 */
function checkHoliday(date = new Date()) {
  const wib = getWIB(date);
  const dayOfWeek = new Date(Date.UTC(wib.year, wib.month - 1, wib.day)).getUTCDay();
  
  // Cek weekend (0 = Minggu, 6 = Sabtu)
  if (dayOfWeek === 0) {
    return { isHoliday: true, reason: 'Hari Minggu' };
  }
  if (dayOfWeek === 6) {
    return { isHoliday: true, reason: 'Hari Sabtu' };
  }
  
  // Cek tanggal merah nasional / cuti bersama (dari cache tabel hari_libur)
  const mm = String(wib.month).padStart(2, '0');
  const dd = String(wib.day).padStart(2, '0');
  const ymd = `${wib.year}-${mm}-${dd}`;
  const reason = getHolidayReason(ymd, `${mm}-${dd}`);
  if (reason) {
    return { isHoliday: true, reason };
  }

  return { isHoliday: false, reason: null };
}

function isWeekendWorker(user) {
  if (user?.role === 'perangkat_desa') return false;
  const status = user?.pegawai?.status_kepegawaian || '';
  const jabatan = (user?.pegawai?.jabatan || '').toLowerCase();
  return WEEKEND_WORK_STATUS.includes(status) ||
    SECURITY_JABATAN_KEYWORDS.some(keyword => jabatan.includes(keyword));
}

function isExpectedAttendanceDay(user, date) {
  const holidayInfo = checkHoliday(date);
  if (!holidayInfo.isHoliday) return true;

  const isWeekend = holidayInfo.reason === 'Hari Sabtu' || holidayInfo.reason === 'Hari Minggu';
  return isWeekend && isWeekendWorker(user);
}

/**
 * Hitung jarak antara 2 titik koordinat (Haversine formula)
 * @returns jarak dalam meter
 */
function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000; // radius bumi dalam meter
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Ambil titik lokasi khusus milik user yang berlaku pada tanggal tertentu.
 * Titik tanpa berlaku_mulai/berlaku_sampai dianggap berlaku terus.
 */
async function getLokasiKhususAktif(userId, tanggal) {
  return prisma.absensi_lokasi_khusus.findMany({
    where: {
      user_id: userId,
      is_active: true,
      AND: [
        { OR: [{ berlaku_mulai: null }, { berlaku_mulai: { lte: tanggal } }] },
        { OR: [{ berlaku_sampai: null }, { berlaku_sampai: { gte: tanggal } }] }
      ]
    },
    orderBy: { created_at: 'asc' }
  });
}

/** Titik khusus tidak bernama — koordinat inilah identitasnya. */
const formatKoordinat = (lat, lng) => `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`;

/**
 * Tentukan dari titik mana pegawai absen reguler.
 *
 * Kantor DPMD selalu berlaku untuk semua pegawai. Titik khusus hanya MENAMBAH
 * pilihan bagi pegawai yang ditugaskan superadmin — jadi pegawai berlokasi
 * khusus tetap bisa absen saat kebetulan datang ke kantor.
 *
 * @returns {{ diterima: boolean, jarak: number, titikKhusus: string|null, terdekat: {label: string, jarak: number, radius: number} }}
 *          titikKhusus null berarti kantor DPMD (konsisten dengan data lama).
 */
async function resolveTitikAbsen(
  userId, lat, lng, tanggal,
  kantor = { lat: KANTOR_LAT, lng: KANTOR_LNG, label: 'Kantor DPMD', radius: MAX_DISTANCE_METERS }
) {
  const jarakKantor = calculateDistance(lat, lng, kantor.lat, kantor.lng);

  if (jarakKantor <= kantor.radius) {
    return {
      diterima: true,
      jarak: jarakKantor,
      titikKhusus: null,
      terdekat: { label: kantor.label, jarak: jarakKantor, radius: kantor.radius }
    };
  }

  // Perangkat desa hanya boleh dari kantor desanya, tanpa titik khusus.
  const titikKhusus = kantor.tanpaKhusus ? [] : await getLokasiKhususAktif(userId, tanggal);

  // Titik terdekat dipakai untuk pesan error yang berguna, bukan sekadar "terlalu jauh".
  let terdekat = { label: kantor.label, jarak: jarakKantor, radius: kantor.radius };

  for (const titik of titikKhusus) {
    const jarak = calculateDistance(lat, lng, titik.latitude, titik.longitude);
    const koordinat = formatKoordinat(titik.latitude, titik.longitude);

    if (jarak <= titik.radius_meter) {
      return {
        diterima: true,
        jarak,
        titikKhusus: koordinat,
        terdekat: { label: 'titik lokasi khusus Anda', jarak, radius: titik.radius_meter }
      };
    }

    if (jarak < terdekat.jarak) {
      terdekat = { label: 'titik lokasi khusus Anda', jarak, radius: titik.radius_meter };
    }
  }

  return { diterima: false, jarak: jarakKantor, titikKhusus: null, terdekat };
}

/**
 * Pesan penolakan yang menyebut titik terdekat yang diizinkan, supaya pegawai
 * tahu harus mendekat ke mana — bukan selalu "kantor".
 */
function pesanTerlaluJauh(hasil) {
  const { label, jarak, radius } = hasil.terdekat;
  return `Anda berada ${Math.round(jarak)} meter dari ${label}. ` +
    `Absensi reguler hanya bisa dilakukan dalam radius ${radius} meter dari titik tersebut.`;
}

/**
 * Validasi input titik lokasi khusus.
 * Koordinat salah ketik tidak akan pernah ketahuan sampai pegawai gagal absen
 * di lapangan, jadi rentang lat/lng dan radius diperiksa ketat di sini.
 * @param {boolean} opts.wajibLengkap true saat create, false saat update parsial
 */
function validateLokasiKhusus(body, { wajibLengkap }) {
  const data = {};

  if (wajibLengkap && !body.user_id) return { error: 'Pegawai wajib dipilih' };

  const punya = (k) => body[k] !== undefined && body[k] !== null && body[k] !== '';

  for (const [field, min, max] of [['latitude', -90, 90], ['longitude', -180, 180]]) {
    if (wajibLengkap || punya(field)) {
      const nilai = parseFloat(body[field]);
      if (Number.isNaN(nilai)) return { error: `${field} wajib diisi angka` };
      if (nilai < min || nilai > max) return { error: `${field} harus antara ${min} dan ${max}` };
      data[field] = nilai;
    }
  }

  if (punya('radius_meter')) {
    const radius = parseInt(body.radius_meter, 10);
    if (Number.isNaN(radius) || radius < 20 || radius > 10000) {
      return { error: 'Radius harus antara 20 dan 10000 meter' };
    }
    data.radius_meter = radius;
  }

  for (const field of ['berlaku_mulai', 'berlaku_sampai']) {
    if (body[field] !== undefined) {
      if (!body[field]) {
        data[field] = null; // dikosongkan = tanpa batas
      } else {
        const tanggal = new Date(`${body[field]}T00:00:00.000Z`);
        if (Number.isNaN(tanggal.getTime())) return { error: `${field} tidak valid` };
        data[field] = tanggal;
      }
    }
  }

  if (data.berlaku_mulai && data.berlaku_sampai && data.berlaku_mulai > data.berlaku_sampai) {
    return { error: 'Tanggal mulai tidak boleh setelah tanggal selesai' };
  }

  return { data };
}

/**
 * Simpan foto base64 ke file
 */
function saveBase64Photo(base64Data, userId, type) {
  const dir = path.join(__dirname, '../../storage/uploads/absensi');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  // Strip data URL prefix if present
  const base64Clean = base64Data.replace(/^data:image\/\w+;base64,/, '');
  const buffer = Buffer.from(base64Clean, 'base64');

  const timestamp = Date.now();
  const filename = `${userId}_${type}_${timestamp}.jpg`;
  const filepath = path.join(dir, filename);
  fs.writeFileSync(filepath, buffer);

  return `uploads/absensi/${filename}`;
}

// ── Surat izin/sakit perangkat desa ─────────────────────────────────────────
// Aturan Bidang Pemdes: izin/sakit lebih dari 2 hari kerja berturut-turut
// tanpa surat dicatat ALFA mulai hari ke-3. Satu surat di mana pun dalam
// runtun itu menutup seluruh runtun (satu surat dokter untuk beberapa hari).
// Hari yang dialfakan menyimpan status aslinya di `status_pengajuan`, supaya
// pulih saat surat diunggah belakangan.
const STATUS_BUTUH_SURAT = ['izin', 'sakit'];
const BATAS_HARI_TANPA_SURAT = 2;
const RENTANG_RUNTUN_HARI = 31;
const SURAT_MAKS_BYTE = 3 * 1024 * 1024;
const JENIS_SURAT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

class GalatSurat extends Error {}

/** Simpan surat (data URL base64). Isi berkas dicocokkan, tipe dari klien tidak dipercaya. */
function simpanSurat(dataUrl, userId) {
  const cocok = /^data:([\w/+.-]+);base64,([\s\S]+)$/.exec(String(dataUrl || ''));
  const ext = cocok && JENIS_SURAT[cocok[1]];
  if (!ext) throw new GalatSurat('Surat harus berupa foto (JPG/PNG/WEBP) atau PDF.');
  const buffer = Buffer.from(cocok[2], 'base64');
  if (!buffer.length || buffer.length > SURAT_MAKS_BYTE) throw new GalatSurat('Ukuran surat maksimal 3 MB.');
  const tanda = {
    jpg: buffer[0] === 0xff && buffer[1] === 0xd8,
    png: buffer.toString('hex', 0, 4) === '89504e47',
    webp: buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP',
    pdf: buffer.toString('ascii', 0, 5) === '%PDF-',
  }[ext];
  if (!tanda) throw new GalatSurat('Isi berkas surat tidak sesuai jenisnya.');

  const dir = path.join(__dirname, '../../storage/uploads/absensi/surat');
  fs.mkdirSync(dir, { recursive: true });
  // Nama acak: folder uploads tersaji publik dan surat sakit adalah data pribadi.
  const nama = `${userId}_${crypto.randomBytes(16).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, nama), buffer);
  return `uploads/absensi/surat/${nama}`;
}

const kunciTanggal = (d) => d.toISOString().slice(0, 10);

/** Hari kerja sebelum/sesudah `tanggal` (UTC 00:00), melompati Sabtu, Minggu, dan tanggal merah. */
function geserHariKerja(tanggal, arah) {
  const d = new Date(tanggal);
  do { d.setUTCDate(d.getUTCDate() + arah); } while (checkHoliday(d).isHoliday);
  return d;
}

/** Apakah catatan ini bagian runtun izin/sakit (termasuk yang sudah dialfakan aturan surat). */
const bagianRuntun = (r) => !!r && (STATUS_BUTUH_SURAT.includes(r.status) || (r.status === 'alpha' && !!r.status_pengajuan));

/** Catatan perangkat di sekitar `tanggal` sebagai Map tanggal → catatan. */
async function petaCatatanSekitar(userId, tanggal) {
  const dari = new Date(tanggal); dari.setUTCDate(dari.getUTCDate() - RENTANG_RUNTUN_HARI);
  const sampai = new Date(tanggal); sampai.setUTCDate(sampai.getUTCDate() + RENTANG_RUNTUN_HARI);
  const rows = await prisma.absensi_pegawai.findMany({
    where: { user_id: userId, tanggal: { gte: dari, lte: sampai } },
    select: { id: true, tanggal: true, status: true, status_pengajuan: true, surat_izin: true },
  });
  return new Map(rows.map((r) => [kunciTanggal(r.tanggal), r]));
}

/** Runtun izin/sakit pada hari-hari kerja tepat SEBELUM `tanggal`: { hari, adaSurat }. */
function hitungRuntunSebelum(peta, tanggal) {
  let hari = 0;
  let adaSurat = false;
  let d = tanggal;
  while (hari < RENTANG_RUNTUN_HARI) {
    d = geserHariKerja(d, -1);
    const r = peta.get(kunciTanggal(d));
    if (!bagianRuntun(r)) break;
    hari += 1;
    if (r.surat_izin) adaSurat = true;
  }
  return { hari, adaSurat };
}

/** Hari ini harus dialfakan bila sudah >= 2 hari kerja izin/sakit beruntun tanpa satu pun surat. */
const harusAlfa = (runtun) => runtun.hari >= BATAS_HARI_TANPA_SURAT && !runtun.adaSurat;

// ── Pengajuan cuti perangkat desa ───────────────────────────────────────────
// Cuti diajukan sebagai rentang tanggal dan menunggu persetujuan operator desa
// (izin Aparatur Desa). Absensi baru ditulis saat disetujui, jadi selama menunggu
// perangkat tetap wajib presensi.
const CUTI_MAKS_HARI = 92;
const CUTI_MAKS_MAJU_HARI = 365;
const SELECT_CUTI = `SELECT "id", "user_id", TO_CHAR("tanggal_mulai", 'YYYY-MM-DD') AS "tanggal_mulai",
  TO_CHAR("tanggal_selesai", 'YYYY-MM-DD') AS "tanggal_selesai", "alasan", "surat", "status", "alasan_tolak",
  "hari_dicatat", "diputus_at", "created_at" FROM "pengajuan_cuti_perangkat"`;

const tanggalSah = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(+tglUTC(s)) && kunciTanggal(tglUTC(s)) === s;

/** Hari kerja (YYYY-MM-DD) dari mulai sampai selesai, tanpa Sabtu, Minggu, dan tanggal merah. */
function hariKerjaRentang(mulai, selesai) {
  const hasil = [];
  for (const d = tglUTC(mulai); kunciTanggal(d) <= selesai; d.setUTCDate(d.getUTCDate() + 1)) {
    if (!checkHoliday(d).isHoliday) hasil.push(kunciTanggal(d));
  }
  return hasil;
}
const denganHariKerja = (p) => ({ ...p, hari_kerja: hariKerjaRentang(p.tanggal_mulai, p.tanggal_selesai).length });
const rentangTeks = (p) => (p.tanggal_mulai === p.tanggal_selesai ? p.tanggal_mulai : `${p.tanggal_mulai} s.d. ${p.tanggal_selesai}`);

// ── Peringkat presensi perangkat desa ───────────────────────────────────────
// Skor perorangan memakai rumus pegawai (attendanceAward.service) dengan jam masuk
// perangkat. Skor desa = jumlah skor perangkatnya ÷ aparatur yang berhak presensi,
// jadi perangkat yang belum aktivasi atau tidak absen ikut terhitung 0.

/** Cakupan { desaId?, kecId? } memuat desa/kecamatan ini? Tanpa batas = sekabupaten. */
const dalamCakupan = (c, desaId, kecId) =>
  (!c.desaId || String(c.desaId) === String(desaId)) && (!c.kecId || String(c.kecId) === String(kecId));

/**
 * Peringkat antar desa dalam satu cakupan. `desas`: [{ id, nama, kecamatan, berhak, berTitik }],
 * `skorPerDesa`: Map desaId → { skor, hadir, aktif, akun }. Desa tanpa titik kantor belum bisa
 * presensi, jadi tidak diperingkat.
 */
function rankDesa(desas, skorPerDesa, hariKerja, c) {
  const ranking = desas
    .filter((d) => d.berTitik && dalamCakupan(c, d.id, d.kecamatan?.id))
    .map((d) => {
      const s = skorPerDesa.get(String(d.id)) || { skor: 0, hadir: 0, aktif: 0, akun: 0 };
      // Akun aktif bisa melebihi aparatur berhak bila status aparaturnya berubah setelah aktivasi.
      const penyebut = Math.max(d.berhak, s.akun, 1);
      const persen = hariKerja > 0 ? Math.min(100, Math.round((s.hadir / (penyebut * hariKerja)) * 100)) : null;
      return {
        user_id: `desa-${d.id}`,
        desa_id: Number(d.id),
        name: d.nama,
        avatar: null,
        score: Math.round(s.skor / penyebut),
        persen_hadir: persen,
        // Persen hadir ditampilkan terpisah di kolom skor, jadi tidak diulang di sini.
        keterangan: [d.kecamatan?.nama && `Kec. ${d.kecamatan.nama}`, `${s.aktif}/${penyebut} perangkat presensi`].filter(Boolean).join(' • '),
      };
    })
    .sort((a, b) => b.score - a.score || (b.persen_hadir ?? 0) - (a.persen_hadir ?? 0) || String(a.name).localeCompare(String(b.name)))
    .map((r, i) => ({ rank: i + 1, ...r }));
  // Desa berskor 0 tidak naik podium (mis. awal periode, belum ada yang presensi).
  return { key: c.key, label: c.label, winners: ranking.filter((r) => r.score > 0).slice(0, 3), ranking, total: ranking.length };
}

const SELECT_DESA_KEC = { id: true, nama: true, kecamatans: { select: { id: true, nama: true } } };

/**
 * Peringkat perangkat desa untuk rentang [mulai, selesai].
 * Swalayan (akun perangkat): cakupan desa, kecamatan, dan kabupaten dari desa akun itu sendiri.
 * Admin: satu cakupan dari filter wilayah (operator desa dikunci ke desanya oleh filterAdmin).
 */
async function peringkatPerangkat(req, mulai, selesai) {
  const swalayan = req.user.role === 'perangkat_desa';
  let userWhere = { is_active: true, role: 'perangkat_desa' };
  let cakupan;
  let desaSaya = null;
  if (swalayan) {
    const akun = await prisma.users.findUnique({ where: { id: BigInt(req.user.id) }, select: { desa_id: true } });
    desaSaya = akun?.desa_id ? await prisma.desas.findUnique({ where: { id: akun.desa_id }, select: SELECT_DESA_KEC }) : null;
    cakupan = [
      desaSaya && { key: 'desa', label: `Desa ${desaSaya.nama}`, desaId: desaSaya.id },
      desaSaya?.kecamatans && { key: 'kecamatan', label: `Kec. ${desaSaya.kecamatans.nama}`, kecId: desaSaya.kecamatans.id },
      { key: 'kabupaten', label: 'Kabupaten' },
    ].filter(Boolean);
  } else {
    const f = await filterAdmin(req);
    if (f.error) return { error: f.error };
    userWhere = f.userWhere;
    const { desa_id, kecamatan_id } = req.operatorDesa ? { desa_id: String(req.user.desa_id) } : req.query;
    if (desa_id) {
      const d = await prisma.desas.findUnique({ where: { id: BigInt(desa_id) }, select: SELECT_DESA_KEC });
      cakupan = [{ key: 'desa', label: `Desa ${d?.nama || desa_id}`, desaId: desa_id }];
    } else if (kecamatan_id) {
      const k = await prisma.kecamatans.findUnique({ where: { id: BigInt(kecamatan_id) }, select: { nama: true } });
      cakupan = [{ key: 'kecamatan', label: `Kec. ${k?.nama || kecamatan_id}`, kecId: kecamatan_id }];
    } else {
      cakupan = [{ key: 'kabupaten', label: 'Kabupaten' }];
    }
  }

  // Antar desa: semua cakupan selain satu desa. Cakupan terurut sempit → luas.
  const cakupanDesa = cakupan.filter((c) => c.key !== 'desa');
  const bahan = swalayan
    ? await bahanPeringkatSwalayan(mulai, selesai)
    : await hitungBahanPeringkat(userWhere, mulai, selesai, cakupanDesa[cakupanDesa.length - 1]);

  const peringkatOrang = (c) => {
    const hasil = attendanceAwardService.rankCandidates(
      bahan.candidates.filter((k) => dalamCakupan(c, k.user.desa?.id, k.user.desa?.kecamatan?.id)), bahan.lateThreshold, c,
    );
    hasil.ranking.forEach((r) => {
      const d = bahan.desaUser.get(String(r.user_id));
      r.keterangan = [r.jabatan !== '-' && r.jabatan, d && `Desa ${d.nama}`, `${r.attendance_days} hari hadir`, `datang ${r.average_arrival}`]
        .filter(Boolean).join(' • ');
    });
    return hasil;
  };
  // Peringkat sekabupaten akun perangkat sama untuk semua orang: dihitung sekali per isi cache.
  const categories = cakupan.map((c) => (swalayan && c.key === 'kabupaten' ? (bahan.kabupaten ||= peringkatOrang(c)) : peringkatOrang(c)));
  const desaCategories = bahan.daftarDesa ? cakupanDesa.map((c) => rankDesa(bahan.daftarDesa, bahan.skorPerDesa, bahan.hariKerja, c)) : [];

  return {
    categories,
    desa_categories: desaCategories,
    ...(swalayan ? { saya: { user_id: Number(req.user.id), desa_id: desaSaya ? Number(desaSaya.id) : null } } : {}),
  };
}

// Tab Peringkat dibuka ratusan perangkat sekaligus saat jam pulang; menghitung ulang
// sekabupaten tiap permintaan (±175 ms CPU) membuat backend macet 16 Des 2026.
const CACHE_PERINGKAT_MS = 60 * 1000;
const cachePeringkat = new Map(); // 'mulai|selesai' → { sampai, janji }

/** Bahan peringkat akun perangkat (selalu sekabupaten), dipakai bersama selama satu menit. */
function bahanPeringkatSwalayan(mulai, selesai) {
  const kunci = `${formatDateKey(mulai)}|${formatDateKey(selesai)}`;
  const sekarang = Date.now();
  const ada = cachePeringkat.get(kunci);
  if (ada && ada.sampai > sekarang) return ada.janji;
  for (const [k, v] of cachePeringkat) if (v.sampai <= sekarang) cachePeringkat.delete(k);
  // Janji disimpan, bukan hasilnya: permintaan serentak menunggu satu hitungan yang sama.
  const janji = hitungBahanPeringkat({ is_active: true, role: 'perangkat_desa' }, mulai, selesai, { key: 'kabupaten' });
  cachePeringkat.set(kunci, { sampai: sekarang + CACHE_PERINGKAT_MS, janji });
  janji.catch(() => cachePeringkat.delete(kunci));
  return janji;
}

/** Data mentah peringkat: kandidat perorangan + skor per desa untuk cakupan terluas (bila ada). */
async function hitungBahanPeringkat(userWhere, mulai, selesai, terluas) {
  const [users, { jamMasuk }] = await Promise.all([ambilUserPD(userWhere), getAbsensiSettings('perangkat_desa')]);
  const { candidates, lateThreshold } = await attendanceAwardService.gatherCandidates(mulai, selesai, { users, jamMasuk });
  const desaUser = new Map(users.map((u) => [String(u.id), u.desa]));
  const bahan = { candidates, lateThreshold, desaUser, daftarDesa: null, skorPerDesa: null, hariKerja: 0 };

  if (terluas) {
    const desas = await prisma.desas.findMany({
      where: { ...(terluas.kecId ? { kecamatan_id: BigInt(terluas.kecId) } : {}), aparatur_desa: { some: FILTER_APARATUR_PRESENSI } },
      select: {
        ...SELECT_DESA_KEC,
        profil_desas: { select: { latitude: true, longitude: true } },
        _count: { select: { aparatur_desa: { where: FILTER_APARATUR_PRESENSI } } },
      },
    });
    const daftarDesa = desas.map((d) => ({
      id: d.id,
      nama: d.nama,
      kecamatan: d.kecamatans,
      berhak: d._count.aparatur_desa,
      berTitik: d.profil_desas?.latitude != null && d.profil_desas?.longitude != null,
    }));

    const skorPerDesa = new Map();
    const catatan = (desaId) => {
      const k = String(desaId);
      if (!skorPerDesa.has(k)) skorPerDesa.set(k, { skor: 0, hadir: 0, aktif: 0, akun: 0 });
      return skorPerDesa.get(k);
    };
    users.forEach((u) => { if (u.desa) catatan(u.desa.id).akun += 1; });
    attendanceAwardService.rankCandidates(candidates, lateThreshold, { key: 'semua', label: '' }).ranking.forEach((r) => {
      const d = desaUser.get(String(r.user_id));
      if (!d) return;
      const s = catatan(d.id);
      s.skor += r.score;
      s.hadir += r.attendance_days;
      s.aktif += 1;
    });

    // Hari kerja sampai hari ini saja, agar periode berjalan tidak menekan persentase.
    const hariIni = getWIB().dateString;
    const akhir = formatDateKey(selesai) < hariIni ? formatDateKey(selesai) : hariIni;
    bahan.hariKerja = formatDateKey(mulai) <= akhir ? hariKerjaRentang(formatDateKey(mulai), akhir).length : 0;
    bahan.daftarDesa = daftarDesa;
    bahan.skorPerDesa = skorPerDesa;
  }
  return bahan;
}

/** Push + lonceng ke operator desa (izin aparatur-desa) dari desa si perangkat. Galat ditelan pemanggil. */
async function kabariOperatorCuti(userId, pengajuan) {
  const u = await prisma.users.findUnique({ where: { id: BigInt(userId) }, select: SELECT_USER_PD });
  if (!u?.desa_id) return;
  const { getDesaPermissions } = require('../middlewares/desaPermission');
  const operator = await prisma.users.findMany({ where: { role: 'desa', desa_id: u.desa_id, is_active: true }, select: { id: true } });
  const penerima = [];
  for (const o of operator) {
    if ((await getDesaPermissions(o.id)).includes('aparatur-desa')) penerima.push(Number(o.id));
  }
  if (!penerima.length) return;
  const payload = {
    title: 'Pengajuan cuti perangkat desa',
    body: `${u.aparatur_desa?.nama_lengkap || u.name} mengajukan cuti ${rentangTeks(pengajuan)}. Mohon diperiksa.`,
    icon: '/logo-192.png', badge: '/logo-96.png', tag: 'cuti_perangkat',
    data: { type: 'cuti_perangkat', url: '/desa/presensi-perangkat' },
  };
  await PushNotificationService.storeNotifications(penerima, payload);
  await PushNotificationService.sendToMultipleUsers(penerima, payload);
}

/** Push ke perangkat desa saat pengajuannya diputus. Galat ditelan pemanggil. */
async function kabariPerangkatCuti(pengajuan, pesan) {
  const disetujui = pengajuan.status === 'disetujui';
  const payload = {
    title: disetujui ? 'Cuti disetujui' : 'Cuti ditolak',
    body: `Cuti ${rentangTeks(pengajuan)}: ${pesan}`,
    icon: '/logo-192.png', badge: '/logo-96.png', tag: 'cuti_perangkat',
    data: { type: 'cuti_perangkat', url: '/presensi-desa' },
  };
  await PushNotificationService.storeNotifications([pengajuan.user_id], payload);
  await PushNotificationService.sendToUser(Number(pengajuan.user_id), payload);
}

// ── Menit kerja (lihat services/menitKerja.js) ──────────────────────────────
const tglUTC = (ymd) => new Date(`${ymd}T00:00:00.000Z`);
const SELECT_MENIT = { id: true, user_id: true, tanggal: true, jam_masuk: true, jam_keluar: true, keluar_hari_berikutnya: true };

// ── Shift 24 jam petugas keamanan ───────────────────────────────────────────
// Petugas keamanan jaga 24 jam: masuk pagi, pulang besok paginya. Tanpa ini absen
// pulang besok pagi ditolak ("belum absen masuk hari ini") atau malah tercatat
// sebagai absen masuk baru. Catatan masuk sebelum hari ini yang umurnya masih
// <= 30 jam diperlakukan sebagai shift yang sedang berjalan.
const BATAS_SHIFT_KEAMANAN_MENIT = 30 * 60;
async function cariShiftKeamanan(userId, today) {
  const kemarinLusa = new Date(today);
  kemarinLusa.setUTCDate(kemarinLusa.getUTCDate() - 2);
  const r = await prisma.absensi_pegawai.findFirst({
    where: { user_id: userId, tanggal: { gte: kemarinLusa, lt: today }, jam_masuk: { not: null } },
    orderBy: { tanggal: 'desc' },
  });
  // Sudah pulang di hari yang sama = shift biasa yang selesai, bukan lintas hari.
  if (!r || (r.jam_keluar && !r.keluar_hari_berikutnya)) return null;
  return sekarangWIB().menit - titikMasuk(r) <= BATAS_SHIFT_KEAMANAN_MENIT ? r : null;
}
const IZIN_HARIAN = ['izin', 'sakit', 'cuti'];

/**
 * Tempelkan menit_kerja/tanpa_pulang/menit_berjalan ke catatan SATU user dan
 * kembalikan totalnya. Catatan sesudah periode ikut diambil (sampai hari ini)
 * karena lupa absen pulang dihitung sampai absen masuk berikutnya.
 */
async function tempelMenitKerja(userId, records) {
  if (!records.length) return { menit_kerja: 0, menit_tanpa_pulang: 0 };
  const dari = records.reduce((min, r) => (r.tanggal < min ? r.tanggal : min), records[0].tanggal);
  const semua = await prisma.absensi_pegawai.findMany({
    where: { user_id: BigInt(userId), tanggal: { gte: dari, lte: tglUTC(sekarangWIB().hariIni) } },
    select: SELECT_MENIT,
  });
  const peta = hitungMenitKerja(semua);
  let menit = 0;
  let tanpa = 0;
  for (const r of records) {
    const h = peta.get(String(r.id));
    r.menit_kerja = h ? h.menit : null;
    r.tanpa_pulang = !!h?.tanpaPulang;
    r.menit_berjalan = !!h?.berjalan;
    if (h) {
      menit += h.menit;
      if (h.tanpaPulang) tanpa += h.menit;
    }
  }
  return { menit_kerja: menit, menit_tanpa_pulang: tanpa };
}

/**
 * Convert UTC Date to WIB (UTC+7) components
 * VPS runs in UTC, but all absensi times must be in WIB
 */
function getWIB(date = new Date()) {
  const wib = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return {
    hours: wib.getUTCHours(),
    minutes: wib.getUTCMinutes(),
    seconds: wib.getUTCSeconds(),
    year: wib.getUTCFullYear(),
    month: wib.getUTCMonth() + 1,
    day: wib.getUTCDate(),
    timeString: `${String(wib.getUTCHours()).padStart(2, '0')}:${String(wib.getUTCMinutes()).padStart(2, '0')}:${String(wib.getUTCSeconds()).padStart(2, '0')}`,
    dateString: `${wib.getUTCFullYear()}-${String(wib.getUTCMonth() + 1).padStart(2, '0')}-${String(wib.getUTCDate()).padStart(2, '0')}`,
  };
}

/**
 * Fetch absensi settings and return parsed values
 */
async function getAbsensiSettings(kelompok = 'pegawai') {
  const rows = await prisma.absensi_settings.findMany();
  const map = {};
  rows.forEach(s => { map[s.key] = s.value; });
  // Perangkat desa memakai kunci berawalan 'perangkat_desa.'.
  const awalan = kelompok === 'perangkat_desa' ? AWALAN_PENGATURAN_PD : '';
  const baca = (k) => map[awalan + k];
  return {
    jamMasuk: baca('jam_masuk') || '08:00',
    jamPulang: baca('jam_pulang') || '16:00',
    toleransi: parseInt(baca('toleransi_terlambat') || '15', 10),
    jamBukaAbsen: baca('jam_buka_absen') || '06:00',
    jamTutupAbsen: baca('jam_tutup_absen') || '17:00',
    radiusMeter: parseInt(map[AWALAN_PENGATURAN_PD + 'radius_meter'] || String(RADIUS_PERANGKAT_DEFAULT), 10),
  };
}

// Gaya foto presensi (photobox): id template aktif & id pegawai peserta, disimpan
// sebagai larik JSON di absensi_settings. Katalog templatenya ada di frontend.
const KUNCI_GAYA_TEMPLATE = 'gaya_foto.template';
const KUNCI_GAYA_TEMPLATE_PULANG = 'gaya_foto.template_pulang';
const KUNCI_GAYA_PEGAWAI = 'gaya_foto.pegawai';
async function bacaGayaFoto() {
  const rows = await prisma.absensi_settings.findMany({ where: { key: { in: [KUNCI_GAYA_TEMPLATE, KUNCI_GAYA_TEMPLATE_PULANG, KUNCI_GAYA_PEGAWAI] } } });
  const ambil = (k) => {
    try {
      const v = JSON.parse(rows.find((r) => r.key === k)?.value || '[]');
      return Array.isArray(v) ? v.map(String) : [];
    } catch { return []; }
  };
  const template = ambil(KUNCI_GAYA_TEMPLATE);
  // Pulang belum pernah diatur → ikut template masuk (perilaku sebelum masuk/pulang dibedakan).
  const adaPulang = rows.some((r) => r.key === KUNCI_GAYA_TEMPLATE_PULANG);
  return { template, template_pulang: adaPulang ? ambil(KUNCI_GAYA_TEMPLATE_PULANG) : template, pegawai: ambil(KUNCI_GAYA_PEGAWAI) };
}

/**
 * Hitung telat masuk menit untuk sebuah record absensi
 * jam_masuk disimpan sebagai Date('1970-01-01T{WIB}+07:00'), jadi UTC = WIB - 7.
 * Untuk extract WIB kembali, gunakan getWIB() yang menambah 7 jam ke UTC.
 * Telat dihitung dari jam_masuk setting (tanpa toleransi).
 * @param {Date|string|null} jamMasukRecord - jam_masuk dari record
 * @param {string} jamMasukSetting - e.g. "08:00"
 * @returns {number} menit telat (0 jika tidak telat)
 */
function hitungTelatMenit(jamMasukRecord, jamMasukSetting) {
  if (!jamMasukRecord) return 0;
  const masuk = new Date(jamMasukRecord);
  // Extract WIB time from stored +07:00 date
  const wibMasuk = getWIB(masuk);
  const masukMinutes = wibMasuk.hours * 60 + wibMasuk.minutes;
  const [jmH, jmM] = jamMasukSetting.split(':').map(Number);
  const batasMinutes = jmH * 60 + jmM;
  return Math.max(0, masukMinutes - batasMinutes);
}

/**
 * Enrich records array with telat_masuk_menit field
 * Only records with jam_masuk get telat calculation
 * Tenaga_Keamanan & Tenaga_Kebersihan tidak dihitung terlambat
 */
function enrichRecordsWithTelat(records, jamMasukSetting) {
  return records.map(r => {
    const rec = typeof r.toJSON === 'function' ? r.toJSON() : { ...r };
    const statusKepegawaian = rec.user?.pegawai?.status_kepegawaian || null;
    if (statusKepegawaian && NO_TELAT_STATUS.includes(statusKepegawaian)) {
      rec.telat_masuk_menit = 0;
    } else {
      rec.telat_masuk_menit = rec.jam_masuk ? hitungTelatMenit(rec.jam_masuk, jamMasukSetting) : 0;
    }
    return rec;
  });
}

/**
 * Cek apakah semua Tenaga Keamanan sudah absen hari ini, jika ya kirim push notification
 * Weekday (Sen-Jum): 3 orang, Weekend (Sab-Min): 2 orang
 */
async function checkAndNotifySecurityGuards(today, wib) {
  // Cek hari (0=Minggu, 6=Sabtu)
  const dayOfWeek = new Date(Date.UTC(wib.year, wib.month - 1, wib.day)).getUTCDay();
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const requiredCount = isWeekend ? 2 : 3;

  // Hitung petugas keamanan yang sudah absen masuk hari ini
  const securityRecords = await prisma.absensi_pegawai.findMany({
    where: {
      tanggal: today,
      jam_masuk: { not: null },
      user: {
        pegawai: { status_kepegawaian: 'Tenaga_Keamanan' }
      }
    },
    include: {
      user: {
        select: { name: true, pegawai: { select: { nama_pegawai: true } } }
      }
    }
  });

  if (securityRecords.length < requiredCount) return;

  // Cek apakah notifikasi sudah pernah dikirim hari ini (cegah duplikat)
  const todayStr = wib.dateString;
  const existingLog = await prisma.notification_logs.findFirst({
    where: {
      target_type: 'security_guard_duty',
      created_at: { gte: new Date(`${todayStr}T00:00:00.000Z`) }
    }
  });
  if (existingLog) return;

  // Ambil nama-nama petugas yang bertugas
  const guardNames = securityRecords
    .slice(0, requiredCount)
    .map(r => r.user?.pegawai?.nama_pegawai || r.user?.name || 'Unknown');

  const hariLabel = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][dayOfWeek];
  const tanggalLabel = `${wib.day}/${wib.month}/${wib.year}`;

  const payload = {
    title: '🔒 Petugas Keamanan Hari Ini',
    body: `${hariLabel}, ${tanggalLabel} — Yang bertugas jaga: ${guardNames.join(', ')}`,
    icon: '/logo-192.png',
    badge: '/logo-96.png',
    tag: 'security_guard_duty',
    data: {
      type: 'security_guard_duty',
      date: todayStr,
      guards: guardNames,
    }
  };

  // Kirim ke semua user aktif kecuali akun perangkat desa (bukan sendToAll:
  // broadcast itu ikut menjangkau langganan push perangkat desa).
  const allUsers = await prisma.users.findMany({
    where: { is_active: true, role: { not: 'perangkat_desa' } },
    select: { id: true }
  });
  const penerimaIds = allUsers.map(u => Number(u.id));
  const result = await PushNotificationService.sendToMultipleUsers(penerimaIds, payload);

  // Simpan log
  await PushNotificationService.storeNotifications(
    penerimaIds,
    payload,
    null
  );

  // Simpan ke notification_logs
  await prisma.notification_logs.create({
    data: {
      title: payload.title,
      body: payload.body,
      target_type: 'security_guard_duty',
      target_value: todayStr,
      sent_count: result.sent || 0,
      failed_count: result.failed || 0,
      sender_id: null,
      created_at: new Date(),
    }
  });

  console.log(`[Absensi] Security guard notification sent: ${guardNames.join(', ')}`);
}

const absensiController = {
  /**
   * Clock in - Absen masuk
   * POST /api/absensi/clock-in
   * Body: { latitude, longitude, foto (base64), device_id, mode?, tujuan_dinas? }
   * mode: 'hadir' (default) | 'dinas_luar' | 'wfh' | 'wfa'
   */
  async clockIn(req, res) {
    try {
      const userId = BigInt(req.user.id);
      const { latitude, longitude, foto, device_id, mode, tujuan_dinas } = req.body;
      const absensiMode = mode || 'hadir';

      // Validasi mode
      if (!['hadir', 'dinas_luar', 'wfh', 'wfa'].includes(absensiMode)) {
        return res.status(400).json({ success: false, message: 'Mode absensi tidak valid' });
      }

      // Perangkat desa hanya boleh hadir di kantor desanya.
      if (adalahPerangkat(req) && absensiMode !== 'hadir') {
        return res.status(400).json({
          success: false,
          code: 'MODE_TIDAK_DIIZINKAN',
          message: 'Perangkat desa hanya dapat presensi dengan mode Hadir di kantor desa.'
        });
      }

      // Validasi: harus ada foto
      if (!foto) {
        return res.status(400).json({ success: false, message: 'Foto selfie wajib diambil' });
      }

      // Validasi: harus ada koordinat
      if (latitude == null || longitude == null) {
        return res.status(400).json({ success: false, message: 'Lokasi GPS wajib diaktifkan' });
      }

      // Validasi dinas luar: harus ada tujuan
      if (absensiMode === 'dinas_luar' && !tujuan_dinas) {
        return res.status(400).json({ success: false, message: 'Tujuan dinas luar wajib diisi' });
      }

      // Validasi: device_id harus cocok dengan yang terdaftar
      const user = await prisma.users.findUnique({
        where: { id: userId },
        select: { device_id: true, pegawai: { select: { status_kepegawaian: true, jabatan: true } } }
      });

      if (!user.device_id) {
        return res.status(403).json({
          success: false,
          message: 'Device belum terdaftar. Hubungi admin untuk mendaftarkan perangkat Anda.'
        });
      }

      if (user.device_id !== device_id) {
        return res.status(403).json({
          success: false,
          code: 'DEVICE_MISMATCH',
          message: 'Absensi hanya bisa dilakukan dari perangkat yang terdaftar.'
        });
      }

      // Gunakan WIB (UTC+7) untuk tanggal dan waktu
      const now = new Date();
      const wib = getWIB(now);
      const todayStr = wib.dateString;
      const today = new Date(`${todayStr}T00:00:00.000Z`);

      // Petugas keamanan yang shift-nya sejak kemarin belum ditutup sedang PULANG, bukan masuk.
      if (!adalahPerangkat(req) && isWeekendWorker(user)) {
        const shift = await cariShiftKeamanan(userId, today);
        if (shift && !shift.jam_keluar) {
          return res.status(400).json({
            success: false,
            code: 'SHIFT_BELUM_DITUTUP',
            message: 'Shift Anda sejak kemarin belum ditutup. Silakan absen pulang terlebih dahulu.'
          });
        }
      }

      const absensiSettings = await getAbsensiSettings(kelompokDari(req));
      let kantorPD;
      if (adalahPerangkat(req)) {
        const siap = await siapkanPerangkat(userId, absensiSettings.radiusMeter);
        if (siap.tolak) return res.status(siap.tolak.status).json(siap.tolak.body);
        kantorPD = siap.kantor;
      }

      // Cek lokasi hanya untuk mode 'hadir' (WFH/WFA/dinas luar bebas lokasi).
      // Titik absen bisa kantor DPMD atau titik khusus yang ditetapkan superadmin
      // untuk pegawai ini — tanggal dipakai untuk mengecek masa berlaku titik.
      let jarak;
      let titikAbsenKhusus = null;

      if (absensiMode === 'hadir') {
        const titik = await resolveTitikAbsen(userId, parseFloat(latitude), parseFloat(longitude), today, kantorPD);

        if (!titik.diterima) {
          res.locals.absenDitolak = { jarak: titik.terdekat?.jarak, radius: titik.terdekat?.radius, titik: titik.terdekat?.label };
          return res.status(400).json({ success: false, message: pesanTerlaluJauh(titik) });
        }

        jarak = titik.jarak;
        titikAbsenKhusus = titik.titikKhusus;
      } else {
        jarak = calculateDistance(parseFloat(latitude), parseFloat(longitude), KANTOR_LAT, KANTOR_LNG);
      }

      // Cek jam buka/tutup absensi dari settings sekretariat (perangkat desa: pengaturan berawalan)
      const currentMinutes = wib.hours * 60 + wib.minutes;
      const [bukaH, bukaM] = absensiSettings.jamBukaAbsen.split(':').map(Number);
      const [tutupH, tutupM] = absensiSettings.jamTutupAbsen.split(':').map(Number);
      const bukaMinutes = bukaH * 60 + bukaM;
      const tutupMinutes = tutupH * 60 + tutupM;

      if (currentMinutes < bukaMinutes) {
        return res.status(400).json({
          success: false,
          message: `Absensi belum dibuka. Jam buka absensi: ${absensiSettings.jamBukaAbsen} WIB`
        });
      }

      if (currentMinutes > tutupMinutes) {
        return res.status(400).json({
          success: false,
          message: `Absensi sudah ditutup. Jam tutup absensi: ${absensiSettings.jamTutupAbsen} WIB`
        });
      }

      // Check if already clocked in
      const existing = await prisma.absensi_pegawai.findUnique({
        where: { user_id_tanggal: { user_id: userId, tanggal: today } }
      });

      if (existing?.jam_masuk) {
        return res.status(400).json({
          success: false,
          message: 'Anda sudah melakukan absen masuk hari ini'
        });
      }

      // Cek jika sudah submit izin/sakit/cuti hari ini
      if (existing && ['izin', 'sakit', 'cuti'].includes(existing.status)) {
        const statusLabel = { izin: 'Izin', sakit: 'Sakit', cuti: 'Cuti' };
        return res.status(400).json({
          success: false,
          message: `Anda sudah submit ${statusLabel[existing.status]} hari ini. Hanya bisa 1x absensi per hari.`
        });
      }

      // Simpan foto
      const fotoPath = saveBase64Photo(foto, userId.toString(), 'masuk');

      // jam_masuk: pakai WIB time string dengan explicit +07:00 timezone
      const jamMasuk = new Date(`1970-01-01T${wib.timeString}+07:00`);

      const data = {
        jam_masuk: jamMasuk,
        status: absensiMode,
        foto_masuk: fotoPath,
        latitude_masuk: parseFloat(latitude),
        longitude_masuk: parseFloat(longitude),
        jarak_masuk: Math.round(jarak),
        lokasi_masuk: `${latitude},${longitude}`,
        titik_absen_khusus: titikAbsenKhusus, // null = kantor DPMD
        device_id: device_id,
        tujuan_dinas: absensiMode === 'dinas_luar' ? tujuan_dinas : null,
        updated_at: new Date(),
      };

      let result;
      if (existing) {
        result = await prisma.absensi_pegawai.update({
          where: { id: existing.id },
          data
        });
      } else {
        result = await prisma.absensi_pegawai.create({
          data: {
            user_id: userId,
            tanggal: today,
            ...data,
            created_at: new Date(),
          }
        });
      }

      const modeLabel = { hadir: 'Hadir', dinas_luar: 'Dinas Luar', wfh: 'WFH', wfa: 'WFA' };

      // Calculate late info (semua dalam WIB) — telat dihitung dari jam_masuk tanpa toleransi
      // Tenaga_Keamanan & Tenaga_Kebersihan tidak dihitung terlambat
      // Juga cek jabatan yang mengandung keyword keamanan
      const userStatusKepegawaian = user.pegawai?.status_kepegawaian;
      const userJabatanLower = (user.pegawai?.jabatan || '').toLowerCase();
      const isSecurityByJabatan = SECURITY_JABATAN_KEYWORDS.some(kw => userJabatanLower.includes(kw));
      const isNoTelat = NO_TELAT_STATUS.includes(userStatusKepegawaian) || isSecurityByJabatan;
      const jamMasukSetting = absensiSettings.jamMasuk;
      let telatMenit = 0;

      if (!isNoTelat) {
        const [jmH, jmM] = jamMasukSetting.split(':').map(Number);
        const batasMinutes = jmH * 60 + jmM;
        const masukMinutes = wib.hours * 60 + wib.minutes;
        telatMenit = Math.max(0, masukMinutes - batasMinutes);
      }

      let message = `Absen masuk ${modeLabel[absensiMode]} berhasil (jarak: ${Math.round(jarak)}m)`;
      if (process.env.ABSENSI_SHOW_LATE_MESSAGE === 'true' && telatMenit > 0) {
        const jam = Math.floor(telatMenit / 60);
        const menit = telatMenit % 60;
        const telatStr = jam > 0 ? `${jam} jam ${menit} menit` : `${menit} menit`;
        message += ` — Telat ${telatStr} (batas masuk: ${jamMasukSetting} WIB)`;
      }

      // Push notification: jika petugas keamanan, cek apakah sudah cukup yang absen hari ini
      if (userStatusKepegawaian === 'Tenaga_Keamanan' || isSecurityByJabatan) {
        checkAndNotifySecurityGuards(today, wib).catch(err => {
          console.error('[Absensi] Error sending security guard notification:', err);
        });
      }

      return res.status(201).json({
        success: true,
        message,
        data: result,
        telat_masuk_menit: telatMenit,
      });
    } catch (error) {
      console.error('[Absensi] Clock-in error:', error);
      return res.status(500).json({
        success: false,
        message: 'Gagal absen masuk',
        error: error.message,
        error_stack: error.stack?.split('\n').slice(0, 5),
        error_code: error.code || null,
        error_meta: error.meta || null,
      });
    }
  },

  /**
   * Clock out - Absen keluar
   * POST /api/absensi/clock-out
   * Body: { latitude, longitude, foto (base64), device_id }
   */
  async clockOut(req, res) {
    try {
      const userId = BigInt(req.user.id);
      const { latitude, longitude, foto, device_id } = req.body;

      if (!foto) {
        return res.status(400).json({ success: false, message: 'Foto selfie wajib diambil' });
      }

      if (latitude == null || longitude == null) {
        return res.status(400).json({ success: false, message: 'Lokasi GPS wajib diaktifkan' });
      }

      // Validasi device
      const user = await prisma.users.findUnique({
        where: { id: userId },
        select: { device_id: true, pegawai: { select: { status_kepegawaian: true, jabatan: true } } }
      });

      if (!user.device_id || user.device_id !== device_id) {
        return res.status(403).json({
          success: false,
          code: 'DEVICE_MISMATCH',
          message: 'Absensi hanya bisa dilakukan dari perangkat yang terdaftar.'
        });
      }

      // Gunakan WIB date yang sama dengan clockIn untuk konsistensi
      const now = new Date();
      const wib = getWIB(now);
      const today = new Date(`${wib.dateString}T00:00:00.000Z`);

      let kantorPD;
      if (adalahPerangkat(req)) {
        const { radiusMeter } = await getAbsensiSettings('perangkat_desa');
        const siap = await siapkanPerangkat(userId, radiusMeter);
        if (siap.tolak) return res.status(siap.tolak.status).json(siap.tolak.body);
        kantorPD = siap.kantor;
      }

      let existing = await prisma.absensi_pegawai.findUnique({
        where: { user_id_tanggal: { user_id: userId, tanggal: today } }
      });

      // Petugas keamanan pulang besok pagi: tutup catatan shift kemarin.
      let lintasHari = false;
      if (!existing?.jam_masuk && !adalahPerangkat(req) && isWeekendWorker(user)) {
        const shift = await cariShiftKeamanan(userId, today);
        if (shift) { existing = shift; lintasHari = true; }
      }

      if (!existing || !existing.jam_masuk) {
        return res.status(400).json({ success: false, message: 'Anda belum melakukan absen masuk hari ini' });
      }

      if (existing.jam_keluar) {
        return res.status(400).json({ success: false, message: 'Anda sudah melakukan absen keluar hari ini' });
      }

      // Cek lokasi hanya jika clock-in mode adalah 'hadir'.
      // Titik khusus juga berlaku saat absen pulang — kalau tidak, pegawai bisa
      // absen masuk dari lokasi tugasnya tapi gagal absen pulang di tempat sama.
      let jarak;

      if (existing.status === 'hadir') {
        // Tanggal catatan (bukan hari ini) supaya titik khusus shift lintas hari tetap berlaku.
        const titik = await resolveTitikAbsen(userId, parseFloat(latitude), parseFloat(longitude), existing.tanggal, kantorPD);

        if (!titik.diterima) {
          res.locals.absenDitolak = { jarak: titik.terdekat?.jarak, radius: titik.terdekat?.radius, titik: titik.terdekat?.label };
          return res.status(400).json({ success: false, message: pesanTerlaluJauh(titik) });
        }

        jarak = titik.jarak;
      } else {
        jarak = calculateDistance(parseFloat(latitude), parseFloat(longitude), KANTOR_LAT, KANTOR_LNG);
      }

      const fotoPath = saveBase64Photo(foto, userId.toString(), 'keluar');

      const jamKeluar = new Date(`1970-01-01T${wib.timeString}+07:00`);

      const result = await prisma.absensi_pegawai.update({
        where: { id: existing.id },
        data: {
          jam_keluar: jamKeluar,
          foto_keluar: fotoPath,
          latitude_keluar: parseFloat(latitude),
          longitude_keluar: parseFloat(longitude),
          jarak_keluar: Math.round(jarak),
          lokasi_keluar: `${latitude},${longitude}`,
          keluar_hari_berikutnya: lintasHari,
          updated_at: new Date(),
        }
      });

      return res.json({
        success: true,
        message: `Absen keluar berhasil (jarak: ${Math.round(jarak)}m)`,
        data: result
      });
    } catch (error) {
      console.error('[Absensi] Clock-out error:', error);
      return res.status(500).json({ success: false, message: 'Gagal absen keluar', error: error.message });
    }
  },

  /**
   * Get today's absensi
   * GET /api/absensi/today
   */
  async getToday(req, res) {
    try {
      const userId = BigInt(req.user.id);
      // Gunakan WIB date untuk konsistensi dengan clockIn/clockOut
      const now = new Date();
      const wib = getWIB(now);
      const today = new Date(`${wib.dateString}T00:00:00.000Z`);

      let absensi = await prisma.absensi_pegawai.findUnique({
        where: { user_id_tanggal: { user_id: userId, tanggal: today } }
      });

      // Fetch user status_kepegawaian for telat check
      const userInfo = await prisma.users.findUnique({
        where: { id: userId },
        select: { role: true, pegawai: { select: { status_kepegawaian: true, jabatan: true } } }
      });

      // Petugas keamanan yang belum absen masuk hari ini: shift sejak kemarin (masih berjalan,
      // atau baru ditutup pagi ini) tampil sebagai "hari ini" agar tombolnya Absen Pulang /
      // sudah pulang, bukan Absen Masuk baru.
      if (!adalahPerangkat(req) && !absensi?.jam_masuk && !IZIN_HARIAN.includes(absensi?.status) && isWeekendWorker(userInfo)) {
        const shift = await cariShiftKeamanan(userId, today);
        if (shift) absensi = { ...shift, shift_kemarin: true };
      }
      const isNoTelat = NO_TELAT_STATUS.includes(userInfo?.pegawai?.status_kepegawaian);

      // Fetch settings for late calculation
      const pengaturan = await getAbsensiSettings(kelompokDari(req));
      const jamMasukSetting = pengaturan.jamMasuk;
      const jamPulangSetting = pengaturan.jamPulang;
      const toleransi = pengaturan.toleransi;
      const jamBukaAbsen = pengaturan.jamBukaAbsen;
      const jamTutupAbsen = pengaturan.jamTutupAbsen;

      let telat_masuk_menit = 0;
      let telat_pulang_menit = 0;
      let pulang_lebih_awal_menit = 0;

      if (absensi?.jam_masuk && !isNoTelat) {
        telat_masuk_menit = hitungTelatMenit(absensi.jam_masuk, jamMasukSetting);
      }

      if (absensi?.jam_keluar && !absensi.keluar_hari_berikutnya) {
        const keluar = new Date(absensi.jam_keluar);
        const wibKeluar = getWIB(keluar);
        const keluarMinutes = wibKeluar.hours * 60 + wibKeluar.minutes;
        const [jpH, jpM] = jamPulangSetting.split(':').map(Number);
        const pulangMinutes = jpH * 60 + jpM;
        const diffPulang = pulangMinutes - keluarMinutes;
        if (diffPulang > 0) pulang_lebih_awal_menit = diffPulang;
      }

      return res.json({
        success: true,
        data: absensi || null,
        settings: {
          jam_masuk: jamMasukSetting,
          jam_pulang: jamPulangSetting,
          toleransi_terlambat: toleransi,
          jam_buka_absen: jamBukaAbsen,
          jam_tutup_absen: jamTutupAbsen,
        },
        telat_masuk_menit,
        pulang_lebih_awal_menit,
      });
    } catch (error) {
      console.error('[Absensi] Get today error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil data absensi', error: error.message });
    }
  },

  /**
   * Get history
   * GET /api/absensi/history?bulan=4&tahun=2026
   */
  async getHistory(req, res) {
    try {
      const userId = BigInt(req.user.id);
      const { bulan, tahun } = req.query;

      const now = new Date();
      const month = bulan ? parseInt(bulan) : now.getMonth() + 1;
      const year = tahun ? parseInt(tahun) : now.getFullYear();

      const startDate = new Date(year, month - 1, 1);
      const endDate = new Date(year, month, 0);

      const records = await prisma.absensi_pegawai.findMany({
        where: { user_id: userId, tanggal: { gte: startDate, lte: endDate } },
        orderBy: { tanggal: 'desc' }
      });

      const summary = {
        hadir: records.filter(r => r.status === 'hadir').length,
        izin: records.filter(r => r.status === 'izin').length,
        sakit: records.filter(r => r.status === 'sakit').length,
        alpha: records.filter(r => r.status === 'alpha').length,
        cuti: records.filter(r => r.status === 'cuti').length,
        dinas_luar: records.filter(r => r.status === 'dinas_luar').length,
        wfh: records.filter(r => r.status === 'wfh').length,
        wfa: records.filter(r => r.status === 'wfa').length,
        total: records.length,
      };
      Object.assign(summary, await tempelMenitKerja(userId, records));

      return res.json({ success: true, data: { records, summary, bulan: month, tahun: year } });
    } catch (error) {
      console.error('[Absensi] Get history error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil riwayat absensi', error: error.message });
    }
  },

  /**
   * Submit izin/sakit/cuti
   * POST /api/absensi/izin
   */
  async submitIzin(req, res) {
    try {
      const userId = BigInt(req.user.id);
      const { tanggal, status, keterangan } = req.body;

      if (!tanggal || !status) {
        return res.status(400).json({ success: false, message: 'Tanggal dan status wajib diisi' });
      }

      if (!['izin', 'sakit', 'cuti', 'wfh', 'wfa'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Status tidak valid' });
      }

      const pd = adalahPerangkat(req);
      if (pd && !['izin', 'sakit', 'cuti'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Perangkat desa tidak memiliki WFH/WFA. Pilih Izin, Sakit, atau Cuti.' });
      }
      // Cuti perangkat lewat pengajuan berentang (POST /cuti) yang disetujui operator desa.
      if (pd && status === 'cuti') {
        return res.status(400).json({ success: false, message: 'Cuti kini diajukan dengan rentang tanggal dan perlu persetujuan operator desa. Muat ulang aplikasi, lalu pilih Cuti lagi.' });
      }

      // Fix timezone: gunakan UTC date untuk konsistensi
      const t = new Date(tanggal);
      const y = t.getUTCFullYear();
      const m = String(t.getUTCMonth() + 1).padStart(2, '0');
      const d = String(t.getUTCDate()).padStart(2, '0');
      const targetDate = new Date(`${y}-${m}-${d}T00:00:00.000Z`);

      // Perangkat hanya untuk hari ini: mengisi mundur/maju akan mengacak urutan
      // runtun izin dan bisa dipakai menghindari aturan surat.
      if (pd && `${y}-${m}-${d}` !== getWIB().dateString) {
        return res.status(400).json({ success: false, message: 'Izin/sakit hanya bisa diajukan untuk hari ini.' });
      }

      const existing = await prisma.absensi_pegawai.findUnique({
        where: { user_id_tanggal: { user_id: userId, tanggal: targetDate } }
      });

      if (existing) {
        // Jika sudah clock-in (hadir/dinas_luar/wfh/wfa), tolak
        if (existing.jam_masuk) {
          return res.status(400).json({
            success: false,
            message: 'Anda sudah melakukan absen masuk hari ini. Tidak bisa mengubah status.'
          });
        }
        // Jika sudah submit sebelumnya, tolak
        if (['izin', 'sakit', 'cuti', 'wfh', 'wfa'].includes(existing.status) || existing.status_pengajuan) {
          return res.status(400).json({
            success: false,
            message: `Anda sudah submit ${(existing.status_pengajuan || existing.status).toUpperCase()} hari ini. Hanya bisa 1x absensi per hari.`
          });
        }
      }

      let data = { status, keterangan: keterangan || null };
      let pesan = `${status} berhasil disubmit`;
      if (pd) {
        let suratPath = null;
        if (req.body.surat) {
          try {
            suratPath = simpanSurat(req.body.surat, userId.toString());
          } catch (err) {
            if (err instanceof GalatSurat) return res.status(400).json({ success: false, message: err.message });
            throw err;
          }
        }
        data.surat_izin = suratPath;
        if (STATUS_BUTUH_SURAT.includes(status) && !suratPath) {
          const runtun = hitungRuntunSebelum(await petaCatatanSekitar(userId, targetDate), targetDate);
          if (harusAlfa(runtun)) {
            data = { ...data, status: 'alpha', status_pengajuan: status };
            pesan = `Tercatat ALFA: ${status} lebih dari ${BATAS_HARI_TANPA_SURAT} hari kerja berturut-turut tanpa surat. Unggah surat di riwayat untuk memulihkannya.`;
          }
        }
      }

      if (existing) {
        const updated = await prisma.absensi_pegawai.update({
          where: { id: existing.id },
          data: { ...data, updated_at: new Date() }
        });
        return res.json({ success: true, message: pesan, data: updated });
      }

      const absensi = await prisma.absensi_pegawai.create({
        data: {
          user_id: userId,
          tanggal: targetDate,
          ...data,
          created_at: new Date(),
          updated_at: new Date(),
        }
      });

      return res.status(201).json({ success: true, message: pesan, data: absensi });
    } catch (error) {
      console.error('[Absensi] Submit izin error:', error);
      return res.status(500).json({ success: false, message: 'Gagal submit izin', error: error.message });
    }
  },

  /**
   * Perangkat desa: pengajuan cuti miliknya, terbaru dulu.
   * GET /api/absensi-perangkat/cuti
   */
  async daftarCutiSaya(req, res) {
    try {
      const rows = await kueri(`${SELECT_CUTI} WHERE "user_id" = ? ORDER BY "id" DESC LIMIT 20`, [String(req.user.id)]);
      return res.json({ success: true, data: rows.map(denganHariKerja) });
    } catch (error) {
      logger.error('[Absensi] Daftar cuti error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat pengajuan cuti' });
    }
  },

  /**
   * Perangkat desa: ajukan cuti untuk rentang tanggal; menunggu persetujuan operator desa.
   * POST /api/absensi-perangkat/cuti  Body: { tanggal_mulai, tanggal_selesai, alasan, surat? }
   */
  async ajukanCuti(req, res) {
    try {
      const userId = String(req.user.id);
      const { tanggal_mulai: mulai, tanggal_selesai: selesai } = req.body;
      const alasan = String(req.body.alasan || '').trim();
      const tolak = (message) => res.status(400).json({ success: false, message });

      if (!tanggalSah(mulai) || !tanggalSah(selesai)) return tolak('Tanggal mulai dan tanggal selesai wajib diisi dengan benar.');
      if (!alasan) return tolak('Alasan cuti wajib diisi.');
      if (alasan.length > 500) return tolak('Alasan cuti maksimal 500 karakter.');
      const hariIni = getWIB().dateString;
      if (mulai < hariIni) return tolak('Cuti tidak bisa diajukan untuk tanggal yang sudah lewat.');
      if (selesai < mulai) return tolak('Tanggal selesai tidak boleh sebelum tanggal mulai.');
      const sehari = 24 * 60 * 60 * 1000;
      if ((tglUTC(selesai) - tglUTC(mulai)) / sehari + 1 > CUTI_MAKS_HARI) return tolak(`Rentang cuti maksimal ${CUTI_MAKS_HARI} hari.`);
      if ((tglUTC(mulai) - tglUTC(hariIni)) / sehari > CUTI_MAKS_MAJU_HARI) return tolak('Cuti paling jauh diajukan setahun ke depan.');
      if (!hariKerjaRentang(mulai, selesai).length) return tolak('Rentang itu tidak berisi hari kerja (hanya Sabtu, Minggu, atau tanggal merah).');

      const [tumpang] = await kueri(
        `${SELECT_CUTI} WHERE "user_id" = ? AND "status" IN ('menunggu', 'disetujui') AND "tanggal_mulai" <= ? AND "tanggal_selesai" >= ? LIMIT 1`,
        [userId, selesai, mulai],
      );
      if (tumpang) {
        return tolak(`Rentang ini bertumpuk dengan pengajuan cuti ${rentangTeks(tumpang)} yang ${tumpang.status === 'menunggu' ? 'masih menunggu persetujuan' : 'sudah disetujui'}.`);
      }

      let surat = null;
      if (req.body.surat) {
        try {
          surat = simpanSurat(req.body.surat, userId);
        } catch (err) {
          if (err instanceof GalatSurat) return tolak(err.message);
          throw err;
        }
      }

      const [baru] = await kueri(
        `INSERT INTO "pengajuan_cuti_perangkat" ("user_id", "tanggal_mulai", "tanggal_selesai", "alasan", "surat") VALUES (?, ?, ?, ?, ?) RETURNING "id"`,
        [userId, mulai, selesai, alasan, surat],
      );
      const [data] = await kueri(`${SELECT_CUTI} WHERE "id" = ?`, [baru.id]);
      kabariOperatorCuti(userId, data).catch((e) => logger.warn('[Absensi] Notifikasi cuti ke operator gagal:', e));

      return res.status(201).json({
        success: true,
        message: 'Pengajuan cuti terkirim dan menunggu persetujuan operator desa. Sampai disetujui, tetap lakukan presensi seperti biasa.',
        data: denganHariKerja(data),
      });
    } catch (error) {
      logger.error('[Absensi] Ajukan cuti error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengajukan cuti' });
    }
  },

  /**
   * Admin/operator desa: pengajuan cuti perangkat dalam cakupannya, yang menunggu di atas.
   * GET /api/absensi-perangkat/admin/cuti?status=menunggu|semua
   */
  async daftarCutiAdmin(req, res) {
    try {
      const { userWhere, error } = await filterAdmin(req);
      if (error) return res.status(400).json({ success: false, message: error });
      const users = await prisma.users.findMany({ where: userWhere, select: { id: true } });
      if (!users.length) return res.json({ success: true, data: [], meta: { menunggu: 0 } });

      const ids = users.map((u) => String(u.id));
      const tanda = ids.map(() => '?').join(', ');
      const saringStatus = req.query.status === 'menunggu' ? ` AND "status" = 'menunggu'` : '';
      const [rows, [{ jumlah }]] = await Promise.all([
        kueri(`${SELECT_CUTI} WHERE "user_id" IN (${tanda})${saringStatus} ORDER BY ("status" = 'menunggu') DESC, "id" DESC LIMIT 100`, ids),
        kueri(`SELECT COUNT(*) AS "jumlah" FROM "pengajuan_cuti_perangkat" WHERE "status" = 'menunggu' AND "user_id" IN (${tanda})`, ids),
      ]);

      const idPemilik = [...new Set(rows.map((r) => String(r.user_id)))].map(BigInt);
      const pemilik = idPemilik.length ? await ambilUserPD({ id: { in: idPemilik } }) : [];
      const petaUser = new Map(pemilik.map((u) => [String(u.id), { id: u.id, name: u.name, avatar: u.avatar, pegawai: u.pegawai, desa: u.desa }]));
      return res.json({
        success: true,
        data: rows.map((r) => ({ ...denganHariKerja(r), user: petaUser.get(String(r.user_id)) || null })),
        meta: { menunggu: Number(jumlah) },
      });
    } catch (error) {
      logger.error('[Absensi] Daftar cuti admin error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat pengajuan cuti' });
    }
  },

  /**
   * Admin/operator desa: percobaan absen yang ditolak sistem pada satu tanggal, beserta hasil akhir hari itu.
   * GET /api/absensi(-perangkat)/admin/ditolak?tanggal=YYYY-MM-DD
   */
  async daftarDitolakAdmin(req, res) {
    try {
      const tanggal = req.query.tanggal || getWIB().dateString;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return res.status(400).json({ success: false, message: 'Format tanggal tidak valid' });
      const { userWhere, error } = await filterAdmin(req);
      if (error) return res.status(400).json({ success: false, message: error });

      // Saring desa/kecamatan di SQL, bukan sesudah LIMIT, agar baris desa yang dipilih tidak terpotong.
      let saringUser = '';
      const param = [tanggal, kelompokDari(req)];
      if (userWhere.desa_id !== undefined) {
        const ids = (await prisma.users.findMany({ where: userWhere, select: { id: true } })).map((u) => String(u.id));
        if (!ids.length) return res.json({ success: true, data: [], meta: { tanggal, total: 0 } });
        saringUser = ` AND "user_id" IN (${ids.map(() => '?').join(', ')})`;
        param.push(...ids);
      }
      // Urut terawal: percobaan pagi (bukti keluhan telat) yang paling penting tidak boleh terpotong.
      const rows = await kueri(
        `SELECT "id","user_id","jenis",to_char("waktu" AT TIME ZONE 'Asia/Jakarta','HH24:MI:SS') AS "jam","status_http","kode","alasan","latitude","longitude","akurasi","jarak","radius","titik" FROM "absensi_ditolak" WHERE "tanggal" = ? AND "kelompok" = ?${saringUser} ORDER BY "waktu" ASC LIMIT 1000`,
        param,
      );
      const idUnik = [...new Set(rows.map((r) => String(r.user_id)))].map(BigInt);
      // Pemilik di luar cakupan (userWhere) dibuang: operator desa hanya melihat desanya.
      const pemilik = idUnik.length ? await ambilUserPD({ ...userWhere, id: { in: idUnik } }) : [];
      const petaUser = new Map(pemilik.map((u) => [String(u.id), { id: u.id, name: u.name, avatar: u.avatar, pegawai: u.pegawai, desa: u.desa }]));
      const terlihat = rows.filter((r) => petaUser.has(String(r.user_id)));

      const jamWib = (d) => (d ? new Date(d).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour12: false }) : null);
      const hasil = terlihat.length
        ? await prisma.absensi_pegawai.findMany({
          where: { tanggal: new Date(`${tanggal}T00:00:00.000Z`), user_id: { in: [...petaUser.keys()].map(BigInt) } },
          select: { user_id: true, status: true, jam_masuk: true, jam_keluar: true },
        })
        : [];
      const petaHasil = new Map(hasil.map((a) => [String(a.user_id), { status: a.status, jam_masuk: jamWib(a.jam_masuk), jam_keluar: jamWib(a.jam_keluar) }]));

      return res.json({
        success: true,
        data: terlihat.map((r) => ({
          ...r,
          id: String(r.id),
          user_id: String(r.user_id),
          user: petaUser.get(String(r.user_id)),
          hasil: petaHasil.get(String(r.user_id)) || null,
        })),
        meta: { tanggal, total: terlihat.length },
      });
    } catch (error) {
      logger.error('[Absensi] Daftar ditolak admin error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat absen ditolak' });
    }
  },

  /**
   * Admin/operator desa: setujui atau tolak pengajuan cuti. Disetujui = setiap hari kerja
   * di rentang itu ditulis 'cuti'; hari yang sudah ada absen masuknya tidak ditimpa.
   * POST /api/absensi-perangkat/admin/cuti/:id/putuskan  Body: { keputusan: 'setujui'|'tolak', alasan_tolak? }
   */
  async putuskanCuti(req, res) {
    try {
      const id = String(req.params.id || '');
      const { keputusan } = req.body;
      const alasanTolak = String(req.body.alasan_tolak || '').trim();
      if (!/^\d+$/.test(id)) return res.status(400).json({ success: false, message: 'ID pengajuan tidak valid' });
      if (!['setujui', 'tolak'].includes(keputusan)) return res.status(400).json({ success: false, message: 'Keputusan harus setujui atau tolak' });
      if (keputusan === 'tolak' && !alasanTolak) return res.status(400).json({ success: false, message: 'Alasan penolakan wajib diisi' });
      if (alasanTolak.length > 500) return res.status(400).json({ success: false, message: 'Alasan penolakan maksimal 500 karakter' });

      const [p] = await kueri(`${SELECT_CUTI} WHERE "id" = ?`, [id]);
      if (!p || !(await sasaranSesuai(req, p.user_id))) {
        return res.status(404).json({ success: false, message: 'Pengajuan cuti tidak ditemukan' });
      }
      const sudahDiputus = { success: false, message: 'Pengajuan ini sudah diputus. Muat ulang daftar.' };
      if (p.status !== 'menunggu') return res.status(409).json(sudahDiputus);
      const oleh = String(req.user.id);

      let pesan;
      if (keputusan === 'tolak') {
        const n = await jalankan(
          `UPDATE "pengajuan_cuti_perangkat" SET "status" = 'ditolak', "alasan_tolak" = ?, "diputus_oleh" = ?, "diputus_at" = CURRENT_TIMESTAMP(0), "updated_at" = CURRENT_TIMESTAMP(0) WHERE "id" = ? AND "status" = 'menunggu'`,
          [alasanTolak, oleh, id],
        );
        if (!n) return res.status(409).json(sudahDiputus);
        pesan = `Ditolak: ${alasanTolak}`;
      } else {
        const hari = hariKerjaRentang(p.tanggal_mulai, p.tanggal_selesai);
        const userId = BigInt(p.user_id);
        const dicatat = await prisma.$transaction(async (tx) => {
          // Klaim atomik: dua operator yang menekan bersamaan tidak menulis dua kali.
          const klaim = await jalankan(
            `UPDATE "pengajuan_cuti_perangkat" SET "status" = 'disetujui', "diputus_oleh" = ?, "diputus_at" = CURRENT_TIMESTAMP(0), "updated_at" = CURRENT_TIMESTAMP(0) WHERE "id" = ? AND "status" = 'menunggu'`,
            [oleh, id], tx,
          );
          if (!klaim) throw new BatalTrx(409, sudahDiputus);
          let n = 0;
          for (const ymd of hari) {
            const tanggal = tglUTC(ymd);
            const ada = await tx.absensi_pegawai.findUnique({ where: { user_id_tanggal: { user_id: userId, tanggal } } });
            if (ada?.jam_masuk) continue;
            const data = { status: 'cuti', keterangan: p.alasan, surat_izin: p.surat || ada?.surat_izin || null, status_pengajuan: null, updated_at: new Date() };
            if (ada) await tx.absensi_pegawai.update({ where: { id: ada.id }, data });
            else await tx.absensi_pegawai.create({ data: { user_id: userId, tanggal, ...data, created_at: new Date() } });
            n += 1;
          }
          await jalankan('UPDATE "pengajuan_cuti_perangkat" SET "hari_dicatat" = ? WHERE "id" = ?', [n, id], tx);
          return n;
        }, { timeout: 30000 });
        const dilewati = hari.length - dicatat;
        pesan = `${dicatat} hari kerja dicatat Cuti.${dilewati ? ` ${dilewati} hari dilewati karena sudah ada absen masuk.` : ''}`;
      }

      const [data] = await kueri(`${SELECT_CUTI} WHERE "id" = ?`, [id]);
      kabariPerangkatCuti(data, pesan).catch((e) => logger.warn('[Absensi] Notifikasi cuti ke perangkat gagal:', e));
      return res.json({
        success: true,
        message: keputusan === 'tolak' ? 'Pengajuan cuti ditolak.' : `Cuti disetujui. ${pesan}`,
        data: denganHariKerja(data),
      });
    } catch (error) {
      if (error instanceof BatalTrx) return res.status(error.status).json(error.body);
      // Absen masuk yang masuk bersamaan membuat baris yang sama; ulangi akan melewatinya.
      if (galatUnik(error)) return res.status(409).json({ success: false, message: 'Ada presensi yang tercatat bersamaan. Coba setujui sekali lagi.' });
      logger.error('[Absensi] Putuskan cuti error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memutus pengajuan cuti' });
    }
  },

  /**
   * Perangkat desa: unggah surat izin/sakit untuk hari yang sudah diajukan.
   * Seluruh runtun izin/sakit di sekitar hari itu ikut tertutup surat, jadi
   * hari yang sudah dialfakan aturan surat dipulihkan ke status aslinya.
   * POST /api/absensi-perangkat/surat  Body: { tanggal: 'YYYY-MM-DD', surat: dataURL }
   */
  async unggahSurat(req, res) {
    try {
      const userId = BigInt(req.user.id);
      const { tanggal, surat } = req.body;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(tanggal || '')) || !surat) {
        return res.status(400).json({ success: false, message: 'Tanggal dan berkas surat wajib diisi' });
      }
      const targetDate = new Date(`${tanggal}T00:00:00.000Z`);
      const peta = await petaCatatanSekitar(userId, targetDate);
      const sasaran = peta.get(tanggal);
      if (!bagianRuntun(sasaran)) {
        return res.status(400).json({ success: false, message: 'Surat hanya bisa diunggah untuk hari izin atau sakit.' });
      }
      if (sasaran.surat_izin) {
        return res.status(400).json({ success: false, message: 'Surat untuk hari ini sudah diunggah.' });
      }

      let suratPath;
      try {
        suratPath = simpanSurat(surat, userId.toString());
      } catch (err) {
        if (err instanceof GalatSurat) return res.status(400).json({ success: false, message: err.message });
        throw err;
      }

      // Kumpulkan runtun ke dua arah, lalu pulihkan hari yang dialfakan aturan surat.
      const runtun = [sasaran];
      for (const arah of [-1, 1]) {
        let d = targetDate;
        for (let i = 0; i < RENTANG_RUNTUN_HARI; i += 1) {
          d = geserHariKerja(d, arah);
          const r = peta.get(kunciTanggal(d));
          if (!bagianRuntun(r)) break;
          runtun.push(r);
        }
      }
      const dipulihkan = runtun.filter((r) => r.status === 'alpha' && r.status_pengajuan);

      await prisma.$transaction([
        prisma.absensi_pegawai.update({
          where: { id: sasaran.id },
          data: { surat_izin: suratPath, updated_at: new Date() },
        }),
        ...dipulihkan.map((r) => prisma.absensi_pegawai.update({
          where: { id: r.id },
          data: { status: r.status_pengajuan, updated_at: new Date() },
        })),
      ]);

      return res.json({
        success: true,
        message: dipulihkan.length
          ? `Surat tersimpan. ${dipulihkan.length} hari ALFA dipulihkan ke izin/sakit.`
          : 'Surat tersimpan.',
        data: { surat_izin: suratPath, dipulihkan: dipulihkan.length },
      });
    } catch (error) {
      console.error('[Absensi] Unggah surat error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengunggah surat', error: error.message });
    }
  },

  /**
   * Total menit kerja diri sendiri: hari ini, minggu ini, bulan ini, tahun ini.
   * GET {base}/menit-kerja
   */
  async getMenitKerja(req, res) {
    try {
      const { hariIni } = sekarangWIB();
      const rows = await prisma.absensi_pegawai.findMany({
        where: { user_id: BigInt(req.user.id), tanggal: { gte: tglUTC(awalAmbil(hariIni)), lte: tglUTC(hariIni) } },
        select: SELECT_MENIT,
      });
      return res.json({ success: true, data: ringkasPeriode(hitungMenitKerja(rows), hariIni) });
    } catch (error) {
      console.error('[Absensi] Menit kerja error:', error);
      return res.status(500).json({ success: false, message: 'Gagal menghitung menit kerja' });
    }
  },

  /**
   * Admin/operator: total menit kerja per user (hari/minggu/bulan/tahun) relatif ke ?tanggal.
   * GET {base}/admin/menit-kerja?tanggal=YYYY-MM-DD (+ desa_id/kecamatan_id untuk perangkat)
   */
  async getAdminMenitKerja(req, res) {
    try {
      const f = await filterAdmin(req, { wajib: true });
      if (f.error) return res.status(400).json({ success: false, message: f.error });
      const { hariIni } = sekarangWIB();
      const q = String(req.query.tanggal || '');
      const acuan = /^\d{4}-\d{2}-\d{2}$/.test(q) && q <= hariIni ? q : hariIni;
      const rows = await prisma.absensi_pegawai.findMany({
        where: { user: f.userWhere, tanggal: { gte: tglUTC(awalAmbil(acuan)), lte: tglUTC(hariIni) } },
        select: SELECT_MENIT,
      });
      const perUserData = [...perUser(rows)].map(([user_id, rs]) => ({ user_id, ...ringkasPeriode(hitungMenitKerja(rs), acuan) }));
      return res.json({ success: true, data: { acuan, per_user: perUserData } });
    } catch (error) {
      console.error('[Absensi] Admin menit kerja error:', error);
      return res.status(500).json({ success: false, message: 'Gagal menghitung menit kerja' });
    }
  },

  /**
   * Admin: Rekap absensi
   * GET /api/absensi/admin/rekap
   */
  async getRekapAdmin(req, res) {
    try {
      const f = await filterAdmin(req, { wajib: true });
      if (f.error) return res.status(400).json({ success: false, message: f.error });
      const pd = adalahPerangkat(req);
      const { tanggal, bulan, tahun } = req.query;
      let where = {};
      let startDate;
      let endDate;

      if (tanggal) {
         // Fix timezone: gunakan UTC date untuk query tanggal
        const t = new Date(tanggal);
        const y = t.getUTCFullYear();
        const m = String(t.getUTCMonth() + 1).padStart(2, '0');
        const d = String(t.getUTCDate()).padStart(2, '0');
        startDate = new Date(`${y}-${m}-${d}T00:00:00.000Z`);
        endDate = new Date(startDate);
        where.tanggal = startDate;
      } else if (bulan && tahun) {
        startDate = new Date(Date.UTC(parseInt(tahun), parseInt(bulan) - 1, 1));
        endDate = new Date(Date.UTC(parseInt(tahun), parseInt(bulan), 0));
        where.tanggal = { gte: startDate, lte: endDate };
      } else {
        const wibNow = getWIB();
        startDate = new Date(`${wibNow.dateString}T00:00:00.000Z`);
        endDate = new Date(startDate);
        where.tanggal = startDate;
      }

      const settings = await getAbsensiSettings(kelompokDari(req));
      const [rawRecords, eligibleUsers] = pd ? await ambilDataPD(where, f.userWhere) : await Promise.all([
        prisma.absensi_pegawai.findMany({
          where: { ...where, user: f.userWhere },
          include: {
            user: {
              select: {
                id: true, name: true, email: true, avatar: true,
                pegawai: {
                  select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true, nip: true }
                }
              }
            }
          },
          orderBy: [{ tanggal: 'desc' }, { jam_masuk: 'asc' }]
        }),
        prisma.users.findMany({
          where: {
            is_active: true,
            pegawai: { status_kepegawaian: { in: ABSENSI_REQUIRED_STATUS } },
          },
          select: {
            id: true, name: true, email: true, avatar: true,
            pegawai: {
              select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true, nip: true },
            },
          },
          orderBy: { name: 'asc' },
        }),
      ]);

      const records = enrichRecordsWithTelat(rawRecords, settings.jamMasuk);
      const existingKeys = new Set(
        records.map(record => `${record.user_id.toString()}-${formatDateKey(new Date(record.tanggal))}`)
      );
      const today = new Date(`${getWIB().dateString}T00:00:00.000Z`);
      const lastDate = endDate < today ? endDate : today;
      const missingRecords = [];

      if (startDate <= lastDate) {
        const current = new Date(startDate);
        current.setUTCHours(0, 0, 0, 0);

        while (current <= lastDate) {
          const dateKey = formatDateKey(current);
          for (const user of eligibleUsers) {
            const recordKey = `${user.id.toString()}-${dateKey}`;
            if (!existingKeys.has(recordKey) && isExpectedAttendanceDay(user, current)) {
              missingRecords.push({
                id: `missing-${user.id.toString()}-${dateKey}`,
                user_id: user.id,
                tanggal: new Date(current),
                status: 'alpha',
                jam_masuk: null,
                jam_keluar: null,
                keterangan: 'Belum mengisi presensi',
                tujuan_dinas: null,
                jarak_masuk: null,
                telat_masuk_menit: 0,
                is_missing: true,
                user,
              });
            }
          }
          current.setUTCDate(current.getUTCDate() + 1);
        }
      }

      const combinedRecords = [...records, ...missingRecords].sort((a, b) => {
        const dateDiff = new Date(b.tanggal) - new Date(a.tanggal);
        if (dateDiff !== 0) return dateDiff;
        return (a.user?.name || '').localeCompare(b.user?.name || '');
      });

      return res.json({
        success: true,
        data: combinedRecords,
        settings: { jam_masuk: settings.jamMasuk, toleransi_terlambat: settings.toleransi },
      });
    } catch (error) {
      console.error('[Absensi] Admin rekap error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil rekap absensi', error: error.message });
    }
  },

  /**
   * Admin: Daftar pegawai wajib absensi
   * GET /api/absensi/admin/pegawai-absensi
   */
  async getPegawaiAbsensi(req, res) {
    try {
      if (adalahPerangkat(req)) {
        const f = await filterAdmin(req);
        if (f.error) return res.status(400).json({ success: false, message: f.error });
        return res.json({ success: true, data: await ambilUserPD(f.userWhere) });
      }
      const users = await prisma.users.findMany({
        where: {
          is_active: true,
          pegawai: { status_kepegawaian: { in: ABSENSI_REQUIRED_STATUS } }
        },
        select: {
          id: true, name: true, email: true, avatar: true, device_id: true,
          pegawai: {
            select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true }
          }
        },
        orderBy: { name: 'asc' }
      });

      return res.json({ success: true, data: users });
    } catch (error) {
      console.error('[Absensi] Get pegawai absensi error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil data pegawai', error: error.message });
    }
  },

  /**
   * Admin: Get employees without attendance on a selected date
   * GET /api/absensi/admin/presensi-kosong?tanggal=YYYY-MM-DD
   */
  async getMissingAttendance(req, res) {
    try {
      const { tanggal } = req.query;
      if (!tanggal || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
        return res.status(400).json({ success: false, message: 'Tanggal wajib diisi' });
      }

      const attendanceDate = new Date(`${tanggal}T00:00:00.000Z`);

      if (adalahPerangkat(req)) {
        const f = await filterAdmin(req);
        if (f.error) return res.status(400).json({ success: false, message: f.error });
        const belum = await ambilUserPD({ ...f.userWhere, absensi_pegawai: { none: { tanggal: attendanceDate } } });
        return res.json({ success: true, data: belum.filter(u => isExpectedAttendanceDay(u, attendanceDate)) });
      }

      const users = await prisma.users.findMany({
        where: {
          is_active: true,
          pegawai: { status_kepegawaian: { in: ABSENSI_REQUIRED_STATUS } },
          absensi_pegawai: {
            none: { tanggal: attendanceDate },
          },
        },
        select: {
          id: true,
          name: true,
          avatar: true,
          pegawai: {
            select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true },
          },
        },
        orderBy: { name: 'asc' },
      });

      const expectedUsers = users.filter(user => isExpectedAttendanceDay(user, attendanceDate));
      return res.json({ success: true, data: expectedUsers });
    } catch (error) {
      console.error('[Absensi] Get missing attendance error:', error);
      return res.status(500).json({
        success: false,
        message: 'Gagal mengambil daftar presensi kosong',
        error: error.message,
      });
    }
  },

  /**
   * Check eligibility
   * GET /api/absensi/check-eligible
   */
  async checkEligible(req, res) {
    try {
      const userId = BigInt(req.user.id);

      if (adalahPerangkat(req)) {
        const info = await muatPerangkat(userId);
        const { radiusMeter } = await getAbsensiSettings('perangkat_desa');
        const libur = checkHoliday(new Date());
        const labelKantor = `Kantor Desa ${info.desa?.nama || ''}`.trim();
        const hariIni = new Date(`${getWIB().dateString}T00:00:00.000Z`);
        const runtun = hitungRuntunSebelum(await petaCatatanSekitar(userId, hariIni), hariIni);
        return res.json({
          success: true,
          data: {
            eligible: info.eligible,
            alasan: info.alasan,
            status_kepegawaian: null,
            nama: info.aparatur?.nama_lengkap || info.user?.name,
            jabatan: info.aparatur?.jabatan || null,
            nipd: info.aparatur?.nipd || null,
            foto: fotoAparatur(info.aparatur),
            desa: info.desa ? { id: info.desa.id, nama: info.desa.nama, kecamatan: info.desa.kecamatans } : null,
            device_registered: !!info.user?.device_id,
            is_holiday: libur.isHoliday,
            holiday_reason: libur.isHoliday ? libur.reason : null,
            kantor_berkoordinat: !!info.kantor,
            // true = izin/sakit hari ini tanpa surat akan tercatat ALFA
            izin_tanpa_surat_jadi_alfa: harusAlfa(runtun),
            radius_meter: radiusMeter,
            lokasi_absen: info.kantor
              ? [{ label: labelKantor, latitude: info.kantor.lat, longitude: info.kantor.lng, radius_meter: radiusMeter, khusus: false }]
              : [],
          }
        });
      }

      const user = await prisma.users.findUnique({
        where: { id: userId },
        include: {
          pegawai: {
            select: { status_kepegawaian: true, nama_pegawai: true, jabatan: true }
          }
        }
      });

      const statusKepegawaian = user?.pegawai?.status_kepegawaian;
      const isEligible = statusKepegawaian && ABSENSI_REQUIRED_STATUS.includes(statusKepegawaian);
      
      // Cek hari libur
      const holidayInfo = checkHoliday(new Date());

      // Tenaga Keamanan tetap masuk di weekend (Sabtu/Minggu)
      // Cek berdasarkan status_kepegawaian ATAU jabatan yang mengandung keyword keamanan
      const isWeekendOnly = holidayInfo.isHoliday && (holidayInfo.reason === 'Hari Sabtu' || holidayInfo.reason === 'Hari Minggu');
      const jabatanLower = (user?.pegawai?.jabatan || '').toLowerCase();
      const isWeekendWorker = WEEKEND_WORK_STATUS.includes(statusKepegawaian) ||
        SECURITY_JABATAN_KEYWORDS.some(kw => jabatanLower.includes(kw));
      const effectiveHoliday = isWeekendWorker && isWeekendOnly ? false : holidayInfo.isHoliday;
      const effectiveReason = effectiveHoliday ? holidayInfo.reason : null;

      // Titik khusus yang berlaku hari ini, supaya pegawai tahu di mana saja ia
      // boleh absen reguler — tidak perlu mencoba dulu baru ditolak.
      const wibToday = getWIB(new Date());
      const lokasiKhusus = await getLokasiKhususAktif(
        userId,
        new Date(`${wibToday.dateString}T00:00:00.000Z`)
      );
      const gaya = await bacaGayaFoto();

      return res.json({
        success: true,
        data: {
          eligible: !!isEligible,
          status_kepegawaian: statusKepegawaian || null,
          nama: user?.pegawai?.nama_pegawai || user?.name,
          jabatan: user?.pegawai?.jabatan || null,
          device_registered: !!user?.device_id,
          is_holiday: effectiveHoliday,
          holiday_reason: effectiveReason,
          // null = foto biasa; larik = wajib bergaya sesuai salah satu template ini.
          // Absen masuk selalu foto biasa (permintaan user 15 Des); gaya hanya untuk pulang.
          gaya_foto: null,
          gaya_foto_pulang: gaya.template_pulang.length && gaya.pegawai.includes(String(userId)) ? gaya.template_pulang : null,
          lokasi_absen: [
            { label: 'Kantor DPMD', latitude: KANTOR_LAT, longitude: KANTOR_LNG, radius_meter: MAX_DISTANCE_METERS, khusus: false },
            ...lokasiKhusus.map((l) => ({
              label: formatKoordinat(l.latitude, l.longitude),
              latitude: l.latitude,
              longitude: l.longitude,
              radius_meter: l.radius_meter,
              khusus: true
            }))
          ]
        }
      });
    } catch (error) {
      console.error('[Absensi] Check eligible error:', error);
      return res.status(500).json({ success: false, message: 'Gagal cek eligibility', error: error.message });
    }
  },

  /**
   * Register device ID for current user
   * POST /api/absensi/register-device
   * Body: { device_id }
   */
  async registerDevice(req, res) {
    try {
      const userId = BigInt(req.user.id);
      const { device_id } = req.body;

      if (!device_id) {
        return res.status(400).json({ success: false, message: 'Device ID wajib diisi' });
      }

      // Perangkat desa: HP baru langsung menggantikan HP lama (keputusan user 4 Des 2026,
      // supaya tidak bingung dengan popup "perangkat berbeda"). Login tetap butuh sandi + 2FA.
      if (adalahPerangkat(req)) {
        const lama = await prisma.users.findUnique({ where: { id: userId }, select: { device_id: true } });
        if (lama?.device_id && lama.device_id !== device_id) {
          logger.info(`[Absensi] Perangkat desa user ${userId} pindah HP`);
        }
      }

      await prisma.users.update({
        where: { id: userId },
        data: { device_id }
      });

      return res.json({ success: true, message: 'Device berhasil didaftarkan' });
    } catch (error) {
      console.error('[Absensi] Register device error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mendaftarkan device', error: error.message });
    }
  },

  /**
   * Remove own device registration (self-service)
   * DELETE /api/absensi/remove-device
   */
  async removeDevice(req, res) {
    try {
      const userId = BigInt(req.user.id);

      await prisma.users.update({
        where: { id: userId },
        data: { device_id: null }
      });

      return res.json({ success: true, message: 'Perangkat berhasil dihapus. Silakan refresh halaman untuk mendaftarkan perangkat baru.' });
    } catch (error) {
      console.error('[Absensi] Remove device error:', error);
      return res.status(500).json({ success: false, message: 'Gagal menghapus device', error: error.message });
    }
  },

  /**
   * Admin: Set device ID for a user
   * PUT /api/absensi/admin/set-device/:userId
   * Body: { device_id }
   */
  async adminSetDevice(req, res) {
    try {
      const targetUserId = BigInt(req.params.userId);
      const { device_id } = req.body;

      if (!(await sasaranSesuai(req, targetUserId))) {
        return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
      }

      await prisma.users.update({
        where: { id: targetUserId },
        data: { device_id: device_id || null }
      });

      return res.json({
        success: true,
        message: device_id ? 'Device berhasil didaftarkan' : 'Device berhasil dihapus'
      });
    } catch (error) {
      console.error('[Absensi] Admin set device error:', error);
      return res.status(500).json({ success: false, message: 'Gagal set device', error: error.message });
    }
  },

  /**
   * Superadmin: Daftar titik lokasi khusus absensi reguler
   * GET /api/absensi/admin/lokasi-khusus?user_id=&q=
   */
  /**
   * Superadmin: template gaya foto aktif & pegawai pesertanya
   * GET/PUT /api/absensi/admin/gaya-foto  Body PUT: { template: string[], template_pulang?: string[], pegawai: string[] }
   */
  async getGayaFoto(req, res) {
    try {
      return res.json({ success: true, data: await bacaGayaFoto() });
    } catch (error) {
      console.error('[Absensi] Get gaya foto error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil pengaturan gaya foto' });
    }
  },

  async setGayaFoto(req, res) {
    try {
      const { template, template_pulang, pegawai } = req.body || {};
      const daftar = (v, pola, maks) => (Array.isArray(v) && v.length <= maks && v.every((x) => pola.test(String(x)))
        ? [...new Set(v.map(String))] : null);
      const t = daftar(template, /^[a-z0-9_]{1,40}$/, 100);
      const p = daftar(pegawai, /^\d{1,20}$/, 2000);
      const tp = template_pulang === undefined ? undefined : daftar(template_pulang, /^[a-z0-9_]{1,40}$/, 100);
      if (!t || !p || tp === null) return res.status(400).json({ success: false, message: 'Data template/pegawai tidak valid' });

      const userId = BigInt(req.user.id);
      for (const [key, value, description] of [
        [KUNCI_GAYA_TEMPLATE, t, 'Template gaya foto presensi yang aktif'],
        [KUNCI_GAYA_PEGAWAI, p, 'Pegawai yang wajib foto presensi bergaya'],
        ...(tp ? [[KUNCI_GAYA_TEMPLATE_PULANG, tp, 'Template gaya foto absen pulang yang aktif']] : []),
      ]) {
        await prisma.absensi_settings.upsert({
          where: { key },
          update: { value: JSON.stringify(value), updated_by: userId, updated_at: new Date() },
          create: { key, value: JSON.stringify(value), description, updated_by: userId },
        });
      }
      return res.json({ success: true, data: await bacaGayaFoto() });
    } catch (error) {
      console.error('[Absensi] Set gaya foto error:', error);
      return res.status(500).json({ success: false, message: 'Gagal menyimpan pengaturan gaya foto' });
    }
  },

  async getLokasiKhusus(req, res) {
    try {
      const { user_id, q } = req.query;
      const where = {};

      if (user_id) where.user_id = BigInt(user_id);
      // Titik tidak bernama, jadi pencarian hanya masuk akal lewat nama pegawai.
      if (q && q.trim()) {
        where.users_absensi_lokasi_khusus_user_idTousers = { name: { contains: q.trim() } };
      }

      const rows = await prisma.absensi_lokasi_khusus.findMany({
        where,
        orderBy: [{ is_active: 'desc' }, { created_at: 'desc' }],
        include: {
          users_absensi_lokasi_khusus_user_idTousers: {
            select: { id: true, name: true, email: true, pegawai: { select: { jabatan: true } } }
          }
        }
      });

      const todayStr = getWIB(new Date()).dateString;

      const data = rows.map((r) => {
        // Titik bisa aktif tapi belum/sudah lewat masa berlakunya — bedakan agar
        // admin tidak bingung kenapa pegawai masih ditolak.
        const mulai = r.berlaku_mulai ? r.berlaku_mulai.toISOString().substring(0, 10) : null;
        const sampai = r.berlaku_sampai ? r.berlaku_sampai.toISOString().substring(0, 10) : null;
        const belumMulai = mulai && todayStr < mulai;
        const sudahLewat = sampai && todayStr > sampai;

        return {
          id: r.id.toString(),
          user_id: r.user_id.toString(),
          pegawai: {
            id: r.users_absensi_lokasi_khusus_user_idTousers.id.toString(),
            nama: r.users_absensi_lokasi_khusus_user_idTousers.name,
            email: r.users_absensi_lokasi_khusus_user_idTousers.email,
            jabatan: r.users_absensi_lokasi_khusus_user_idTousers.pegawai?.jabatan || null
          },
          latitude: r.latitude,
          longitude: r.longitude,
          koordinat: formatKoordinat(r.latitude, r.longitude),
          radius_meter: r.radius_meter,
          berlaku_mulai: mulai,
          berlaku_sampai: sampai,
          is_active: r.is_active,
          berlaku_hari_ini: r.is_active && !belumMulai && !sudahLewat,
          status_berlaku: !r.is_active ? 'nonaktif' : belumMulai ? 'belum_mulai' : sudahLewat ? 'kedaluwarsa' : 'berlaku',
          created_at: r.created_at
        };
      });

      return res.json({ success: true, data });
    } catch (error) {
      console.error('[Absensi] Get lokasi khusus error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil lokasi khusus', error: error.message });
    }
  },

  /**
   * Superadmin: Tambah titik lokasi khusus
   * POST /api/absensi/admin/lokasi-khusus
   */
  async createLokasiKhusus(req, res) {
    try {
      const validasi = validateLokasiKhusus(req.body, { wajibLengkap: true });
      if (validasi.error) {
        return res.status(400).json({ success: false, message: validasi.error });
      }

      const targetUser = await prisma.users.findUnique({
        where: { id: BigInt(req.body.user_id) },
        select: { id: true, name: true }
      });
      if (!targetUser) {
        return res.status(404).json({ success: false, message: 'Pegawai tidak ditemukan' });
      }

      const dibuat = await prisma.absensi_lokasi_khusus.create({
        data: {
          user_id: targetUser.id,
          ...validasi.data,
          created_by: BigInt(req.user.id)
        }
      });

      return res.status(201).json({
        success: true,
        message: `Titik absen ${formatKoordinat(dibuat.latitude, dibuat.longitude)} ditambahkan untuk ${targetUser.name}`,
        data: { id: dibuat.id.toString() }
      });
    } catch (error) {
      console.error('[Absensi] Create lokasi khusus error:', error);
      return res.status(500).json({ success: false, message: 'Gagal menambah lokasi khusus', error: error.message });
    }
  },

  /**
   * Superadmin: Ubah titik lokasi khusus
   * PUT /api/absensi/admin/lokasi-khusus/:id
   */
  async updateLokasiKhusus(req, res) {
    try {
      const id = BigInt(req.params.id);
      const ada = await prisma.absensi_lokasi_khusus.findUnique({ where: { id } });
      if (!ada) {
        return res.status(404).json({ success: false, message: 'Lokasi khusus tidak ditemukan' });
      }

      const validasi = validateLokasiKhusus(req.body, { wajibLengkap: false });
      if (validasi.error) {
        return res.status(400).json({ success: false, message: validasi.error });
      }

      // updated_at diisi manual: kolom ini tidak punya ON UPDATE saat tabel
      // dibuat lewat `prisma db push` (Prisma tidak memodelkan ON UPDATE).
      const data = { ...validasi.data, updated_at: new Date() };
      if (req.body.is_active !== undefined) {
        data.is_active = req.body.is_active === true || req.body.is_active === 'true';
      }

      await prisma.absensi_lokasi_khusus.update({ where: { id }, data });

      return res.json({ success: true, message: 'Lokasi khusus diperbarui' });
    } catch (error) {
      console.error('[Absensi] Update lokasi khusus error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memperbarui lokasi khusus', error: error.message });
    }
  },

  /**
   * Superadmin: Hapus titik lokasi khusus
   * DELETE /api/absensi/admin/lokasi-khusus/:id
   */
  async deleteLokasiKhusus(req, res) {
    try {
      const id = BigInt(req.params.id);
      const ada = await prisma.absensi_lokasi_khusus.findUnique({ where: { id } });
      if (!ada) {
        return res.status(404).json({ success: false, message: 'Lokasi khusus tidak ditemukan' });
      }

      await prisma.absensi_lokasi_khusus.delete({ where: { id } });

      // Riwayat absensi tetap utuh: nama lokasi disimpan sebagai snapshot di
      // absensi_pegawai.titik_absen_khusus, bukan foreign key ke tabel ini.
      return res.json({ success: true, message: 'Lokasi khusus dihapus' });
    } catch (error) {
      console.error('[Absensi] Delete lokasi khusus error:', error);
      return res.status(500).json({ success: false, message: 'Gagal menghapus lokasi khusus', error: error.message });
    }
  },

  /**
   * Admin: Get absensi settings
   * GET /api/absensi/admin/settings
   */
  async getSettings(req, res) {
    try {
      const settings = await prisma.absensi_settings.findMany();
      const result = {};
      const pd = adalahPerangkat(req);
      settings.forEach(s => {
        const berawalan = s.key.startsWith(AWALAN_PENGATURAN_PD);
        if (pd && berawalan) result[s.key.slice(AWALAN_PENGATURAN_PD.length)] = s.value;
        else if (!pd && !berawalan) result[s.key] = s.value;
      });
      if (pd && !result.radius_meter) result.radius_meter = String(RADIUS_PERANGKAT_DEFAULT);

      // Defaults
      if (!result.jam_masuk) result.jam_masuk = '08:00';
      if (!result.jam_pulang) result.jam_pulang = '16:00';
      if (!result.toleransi_terlambat) result.toleransi_terlambat = '15';
      if (!result.jam_buka_absen) result.jam_buka_absen = '06:00';
      if (!result.jam_tutup_absen) result.jam_tutup_absen = '17:00';

      return res.json({ success: true, data: result });
    } catch (error) {
      console.error('[Absensi] Get settings error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil settings', error: error.message });
    }
  },

  /**
   * Admin: Update absensi settings
   * PUT /api/absensi/admin/settings
   * Body: { jam_masuk, jam_pulang, toleransi_terlambat }
   */
  async updateSettings(req, res) {
    try {
      const { jam_masuk, jam_pulang, toleransi_terlambat, jam_buka_absen, jam_tutup_absen, radius_meter } = req.body;
      const userId = BigInt(req.user.id);
      const awalan = adalahPerangkat(req) ? AWALAN_PENGATURAN_PD : '';

      const settingsToUpdate = [];
      if (jam_masuk !== undefined) settingsToUpdate.push({ key: 'jam_masuk', value: jam_masuk, description: 'Jam masuk kantor' });
      if (jam_pulang !== undefined) settingsToUpdate.push({ key: 'jam_pulang', value: jam_pulang, description: 'Jam pulang kantor' });
      if (toleransi_terlambat !== undefined) settingsToUpdate.push({ key: 'toleransi_terlambat', value: String(toleransi_terlambat), description: 'Toleransi terlambat (menit)' });
      if (jam_buka_absen !== undefined) settingsToUpdate.push({ key: 'jam_buka_absen', value: jam_buka_absen, description: 'Jam buka absensi' });
      if (jam_tutup_absen !== undefined) settingsToUpdate.push({ key: 'jam_tutup_absen', value: jam_tutup_absen, description: 'Jam tutup absensi' });
      if (awalan && radius_meter !== undefined) {
        const radius = parseInt(radius_meter, 10);
        if (Number.isNaN(radius) || radius < 20 || radius > 10000) {
          return res.status(400).json({ success: false, message: 'Radius harus antara 20 dan 10000 meter' });
        }
        settingsToUpdate.push({ key: 'radius_meter', value: String(radius), description: 'Radius absen dari kantor desa (meter)' });
      }

      for (const setting of settingsToUpdate) {
        const kunci = awalan + setting.key;
        await prisma.absensi_settings.upsert({
          where: { key: kunci },
          update: { value: setting.value, updated_by: userId, updated_at: new Date() },
          create: { key: kunci, value: setting.value, description: setting.description, updated_by: userId },
        });
      }

      return res.json({ success: true, message: 'Settings berhasil diupdate' });
    } catch (error) {
      console.error('[Absensi] Update settings error:', error);
      return res.status(500).json({ success: false, message: 'Gagal update settings', error: error.message });
    }
  },

  /**
   * Admin: Create missing attendance record manually
   * POST /api/absensi/admin/manual
   */
  async adminCreateAbsensi(req, res) {
    try {
      const {
        user_id,
        tanggal,
        status,
        jam_masuk,
        jam_keluar,
        keterangan,
        tujuan_dinas,
      } = req.body;
      const allowedStatuses = ['hadir', 'izin', 'sakit', 'alpha', 'cuti', 'dinas_luar', 'wfh', 'wfa'];
      const presentStatuses = ['hadir', 'dinas_luar', 'wfh', 'wfa'];
      const isValidTime = (value) => {
        if (!/^\d{2}:\d{2}$/.test(value)) return false;
        const [hours, minutes] = value.split(':').map(Number);
        return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
      };

      if (!user_id || !tanggal || !status) {
        return res.status(400).json({
          success: false,
          message: 'Pegawai, tanggal, dan status wajib diisi',
        });
      }
      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({ success: false, message: 'Status absensi tidak valid' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
        return res.status(400).json({ success: false, message: 'Format tanggal tidak valid' });
      }
      if (presentStatuses.includes(status) && !jam_masuk) {
        return res.status(400).json({
          success: false,
          message: 'Jam masuk wajib diisi untuk status kehadiran',
        });
      }
      if (jam_masuk && !isValidTime(jam_masuk)) {
        return res.status(400).json({ success: false, message: 'Format jam masuk tidak valid' });
      }
      if (jam_keluar && !isValidTime(jam_keluar)) {
        return res.status(400).json({ success: false, message: 'Format jam keluar tidak valid' });
      }
      if (status === 'dinas_luar' && !String(tujuan_dinas || '').trim()) {
        return res.status(400).json({ success: false, message: 'Tujuan dinas luar wajib diisi' });
      }

      const attendanceDate = new Date(`${tanggal}T00:00:00.000Z`);
      if (Number.isNaN(attendanceDate.getTime())) {
        return res.status(400).json({ success: false, message: 'Tanggal tidak valid' });
      }
      if (tanggal > getWIB().dateString) {
        return res.status(400).json({
          success: false,
          message: 'Presensi manual tidak dapat diisi untuk tanggal yang akan datang',
        });
      }

      const user = await prisma.users.findFirst({
        where: adalahPerangkat(req)
          ? { id: BigInt(user_id), is_active: true, role: 'perangkat_desa' }
          : {
              id: BigInt(user_id),
              is_active: true,
              pegawai: { status_kepegawaian: { in: ABSENSI_REQUIRED_STATUS } },
            },
        select: {
          id: true,
          name: true,
          pegawai: { select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true } },
        },
      });
      if (!user) {
        return res.status(404).json({
          success: false,
          message: 'Pegawai tidak ditemukan atau tidak termasuk pegawai wajib absensi',
        });
      }

      const existing = await prisma.absensi_pegawai.findUnique({
        where: {
          user_id_tanggal: {
            user_id: BigInt(user_id),
            tanggal: attendanceDate,
          },
        },
      });
      if (existing) {
        return res.status(409).json({
          success: false,
          message: 'Pegawai sudah memiliki data presensi pada tanggal tersebut',
        });
      }

      const result = await prisma.absensi_pegawai.create({
        data: {
          user_id: BigInt(user_id),
          tanggal: attendanceDate,
          status,
          jam_masuk: jam_masuk ? new Date(`1970-01-01T${jam_masuk}:00+07:00`) : null,
          jam_keluar: jam_keluar ? new Date(`1970-01-01T${jam_keluar}:00+07:00`) : null,
          keterangan: String(keterangan || '').trim() || null,
          tujuan_dinas: status === 'dinas_luar' ? String(tujuan_dinas).trim() : null,
          lokasi_masuk: 'Diinput manual oleh admin',
          created_at: new Date(),
          updated_at: new Date(),
        },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              pegawai: { select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true } },
            },
          },
        },
      });

      return res.status(201).json({
        success: true,
        message: 'Presensi pegawai berhasil diisi',
        data: result,
      });
    } catch (error) {
      if (error.code === 'P2002') {
        return res.status(409).json({
          success: false,
          message: 'Pegawai sudah memiliki data presensi pada tanggal tersebut',
        });
      }
      console.error('[Absensi] Admin create manual error:', error);
      return res.status(500).json({
        success: false,
        message: 'Gagal mengisi presensi pegawai',
        error: error.message,
      });
    }
  },

  /**
   * Admin: Update an absensi record (CRUD edit)
   * PUT /api/absensi/admin/:id
   */
  async adminUpdateAbsensi(req, res) {
    try {
      const absensiId = BigInt(req.params.id);
      const { status, keterangan, jam_masuk, jam_keluar, tujuan_dinas } = req.body;

      const existing = await prisma.absensi_pegawai.findUnique({ where: { id: absensiId } });
      if (!existing || !(await sasaranSesuai(req, existing.user_id))) {
        return res.status(404).json({ success: false, message: 'Data absensi tidak ditemukan' });
      }

      const JAM = /^([01]\d|2[0-3]):[0-5]\d$/;
      if ([jam_masuk, jam_keluar].some((j) => j && !JAM.test(j))) {
        return res.status(400).json({ success: false, message: 'Format jam harus JJ:MM, misalnya 07:30' });
      }
      if (req.hanyaJam) {
        // Bidang Pemdes: hanya mengoreksi jam presensi yang sudah diisi perangkat desa.
        if ([status, keterangan, tujuan_dinas].some((v) => v !== undefined)) {
          return res.status(403).json({ success: false, message: 'Bidang Pemdes hanya dapat mengubah jam masuk dan jam pulang' });
        }
        if (!existing.jam_masuk) {
          return res.status(400).json({ success: false, message: 'Presensi ini belum punya jam masuk (izin, sakit, cuti, atau alfa)' });
        }
        if (jam_masuk !== undefined && !jam_masuk) {
          return res.status(400).json({ success: false, message: 'Jam masuk tidak boleh dikosongkan' });
        }
      }

      const updateData = { updated_at: new Date() };
      if (status !== undefined) updateData.status = status;
      if (keterangan !== undefined) updateData.keterangan = keterangan || null;
      if (tujuan_dinas !== undefined) updateData.tujuan_dinas = tujuan_dinas || null;
      if (jam_masuk !== undefined) {
        // Frontend kirim waktu WIB (e.g., "07:30"), harus di-parse sebagai WIB (+07:00) agar konsisten dengan clock-in
        updateData.jam_masuk = jam_masuk ? new Date(`1970-01-01T${jam_masuk}:00+07:00`) : null;
      }
      if (jam_keluar !== undefined) {
        updateData.jam_keluar = jam_keluar ? new Date(`1970-01-01T${jam_keluar}:00+07:00`) : null;
      }
      const masuk = updateData.jam_masuk !== undefined ? updateData.jam_masuk : existing.jam_masuk;
      const keluar = updateData.jam_keluar !== undefined ? updateData.jam_keluar : existing.jam_keluar;
      // kolom Time: bandingkan menit-dalam-hari WIB, bukan Date (jam < 07.00 WIB jatuh ke hari UTC sebelumnya).
      // Shift keamanan pulang keesokan pagi, jadi jam pulangnya memang lebih kecil.
      const menitWib = (d) => (new Date(d).getUTCHours() * 60 + new Date(d).getUTCMinutes() + 420) % 1440;
      if (masuk && keluar && !existing.keluar_hari_berikutnya && menitWib(keluar) <= menitWib(masuk)) {
        return res.status(400).json({ success: false, message: 'Jam pulang harus setelah jam masuk' });
      }

      const result = await prisma.absensi_pegawai.update({
        where: { id: absensiId },
        data: updateData,
        include: {
          user: {
            select: { id: true, name: true, pegawai: { select: { nama_pegawai: true } } }
          }
        }
      });

      const jamWib = (d) => (d ? new Date(d).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' }) : null);
      const nama = result.user?.pegawai?.nama_pegawai || result.user?.name || '-';
      const tanggal = new Date(existing.tanggal).toISOString().slice(0, 10);
      const ActivityLogger = require('../utils/activityLogger');
      ActivityLogger.log({
        userId: BigInt(String(req.user.id)),
        userName: req.user.name,
        userRole: req.user.role,
        module: adalahPerangkat(req) ? 'absensi_perangkat' : 'absensi',
        action: 'update',
        entityType: 'absensi_pegawai',
        entityId: existing.id,
        entityName: `${nama} ${tanggal}`,
        description: `${req.user.name} mengubah presensi ${nama} tanggal ${tanggal}: masuk ${jamWib(existing.jam_masuk) || '-'} → ${jamWib(result.jam_masuk) || '-'}, pulang ${jamWib(existing.jam_keluar) || '-'} → ${jamWib(result.jam_keluar) || '-'}`,
        oldValue: { status: existing.status, jam_masuk: jamWib(existing.jam_masuk), jam_keluar: jamWib(existing.jam_keluar) },
        newValue: { status: result.status, jam_masuk: jamWib(result.jam_masuk), jam_keluar: jamWib(result.jam_keluar) },
        ipAddress: ActivityLogger.getIpFromRequest(req),
        userAgent: ActivityLogger.getUserAgentFromRequest(req),
      }).catch(() => {});

      return res.json({ success: true, message: 'Data absensi berhasil diupdate', data: result });
    } catch (error) {
      console.error('[Absensi] Admin update error:', error);
      return res.status(500).json({ success: false, message: 'Gagal update data absensi', error: error.message });
    }
  },

  /**
   * Admin: Delete an absensi record
   * DELETE /api/absensi/admin/:id
   */
  async adminDeleteAbsensi(req, res) {
    try {
      const absensiId = BigInt(req.params.id);

      const existing = await prisma.absensi_pegawai.findUnique({ where: { id: absensiId } });
      if (!existing || !(await sasaranSesuai(req, existing.user_id))) {
        return res.status(404).json({ success: false, message: 'Data absensi tidak ditemukan' });
      }

      await prisma.absensi_pegawai.delete({ where: { id: absensiId } });

      return res.json({ success: true, message: 'Data absensi berhasil dihapus' });
    } catch (error) {
      console.error('[Absensi] Admin delete error:', error);
      return res.status(500).json({ success: false, message: 'Gagal hapus data absensi', error: error.message });
    }
  },

  /**
   * Admin perangkat desa: desa yang punya perangkat layak presensi tetapi
   * titik kantornya (profil_desas) belum diisi.
   * GET /api/absensi-perangkat/admin/desa-tanpa-koordinat?kecamatan_id=
   */
  async getDesaTanpaKoordinat(req, res) {
    try {
      const { kecamatan_id } = req.query;
      if (kecamatan_id && !/^\d+$/.test(kecamatan_id)) {
        return res.status(400).json({ success: false, message: 'kecamatan_id tidak valid' });
      }

      const desas = await prisma.desas.findMany({
        where: {
          ...(kecamatan_id ? { kecamatan_id: BigInt(kecamatan_id) } : {}),
          aparatur_desa: { some: FILTER_APARATUR_PRESENSI },
          OR: [
            { profil_desas: { is: null } },
            { profil_desas: { is: { OR: [{ latitude: null }, { longitude: null }] } } },
          ],
        },
        select: {
          id: true,
          nama: true,
          kecamatans: { select: { id: true, nama: true } },
          _count: { select: { aparatur_desa: { where: FILTER_APARATUR_PRESENSI } } },
        },
      });

      const data = desas
        .map(d => ({
          desa_id: d.id,
          nama: d.nama,
          kecamatan: d.kecamatans,
          jumlah_perangkat: d._count.aparatur_desa,
        }))
        .sort((a, b) => String(a.kecamatan?.nama).localeCompare(String(b.kecamatan?.nama)) || String(a.nama).localeCompare(String(b.nama)));

      return res.json({ success: true, data });
    } catch (error) {
      console.error('[Absensi] Desa tanpa koordinat error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil daftar desa', error: error.message });
    }
  },

  /**
   * Admin perangkat desa: semua desa di satu kecamatan beserta titik kantornya.
   * GET /api/absensi-perangkat/admin/lokasi-desa?kecamatan_id=
   */
  async getLokasiDesa(req, res) {
    try {
      const { kecamatan_id } = req.query;
      if (!kecamatan_id || !/^\d+$/.test(String(kecamatan_id))) {
        return res.status(400).json({ success: false, message: 'kecamatan_id wajib' });
      }

      const desas = await prisma.desas.findMany({
        where: { kecamatan_id: BigInt(kecamatan_id) },
        select: {
          id: true,
          nama: true,
          status_pemerintahan: true,
          profil_desas: { select: { latitude: true, longitude: true, updated_at: true } },
          _count: { select: { aparatur_desa: { where: FILTER_APARATUR_PRESENSI } } },
        },
        orderBy: { nama: 'asc' },
      });

      const angka = v => (v === null || v === undefined ? null : Number(v));
      const data = desas.map(d => ({
        desa_id: d.id,
        nama: d.nama,
        status_pemerintahan: d.status_pemerintahan,
        latitude: angka(d.profil_desas?.latitude),
        longitude: angka(d.profil_desas?.longitude),
        diperbarui: d.profil_desas?.updated_at ?? null,
        jumlah_perangkat: d._count.aparatur_desa,
      }));

      return res.json({ success: true, data });
    } catch (error) {
      console.error('[Absensi] Lokasi desa error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil lokasi desa', error: error.message });
    }
  },

  /**
   * Admin perangkat desa: atur titik kantor desa (profil_desas).
   * PUT /api/absensi-perangkat/admin/lokasi-desa/:desaId  body {latitude, longitude}
   */
  async setLokasiDesa(req, res) {
    try {
      const { desaId } = req.params;
      if (!/^\d+$/.test(String(desaId))) {
        return res.status(400).json({ success: false, message: 'desaId tidak valid' });
      }
      const lat = Number(req.body?.latitude);
      const lng = Number(req.body?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return res.status(400).json({ success: false, message: 'Koordinat tidak valid' });
      }
      // Kewarasan: titik harus di sekitar Kabupaten Bogor
      if (lat < -7.0 || lat > -6.0 || lng < 106.3 || lng > 107.3) {
        return res.status(400).json({ success: false, message: 'Titik di luar wilayah Kabupaten Bogor' });
      }

      const id = BigInt(desaId);
      const desa = await prisma.desas.findUnique({ where: { id }, select: { id: true, nama: true } });
      if (!desa) {
        return res.status(404).json({ success: false, message: 'Desa tidak ditemukan' });
      }

      const latitude = Number(lat.toFixed(7));
      const longitude = Number(lng.toFixed(7));
      const lama = await prisma.profil_desas.findUnique({
        where: { desa_id: id },
        select: { latitude: true, longitude: true },
      });
      await prisma.profil_desas.upsert({
        where: { desa_id: id },
        update: { latitude, longitude, updated_at: new Date() },
        create: { desa_id: id, latitude, longitude, created_at: new Date(), updated_at: new Date() },
      });

      const ActivityLogger = require('../utils/activityLogger');
      ActivityLogger.log({
        userId: BigInt(String(req.user.id)),
        userName: req.user.name,
        userRole: req.user.role,
        module: 'absensi_perangkat',
        action: 'update',
        entityType: 'profil_desas',
        entityId: desa.id,
        entityName: desa.nama,
        description: `${req.user.name} mengatur titik kantor desa ${desa.nama}`,
        oldValue: lama ? { latitude: lama.latitude === null ? null : Number(lama.latitude), longitude: lama.longitude === null ? null : Number(lama.longitude) } : null,
        newValue: { latitude, longitude },
        ipAddress: ActivityLogger.getIpFromRequest(req),
        userAgent: ActivityLogger.getUserAgentFromRequest(req),
      }).catch(() => {});

      return res.json({
        success: true,
        message: 'Titik kantor desa disimpan',
        data: { desa_id: desa.id, latitude, longitude },
      });
    } catch (error) {
      console.error('[Absensi] Set lokasi desa error:', error);
      return res.status(500).json({ success: false, message: 'Gagal menyimpan titik kantor desa', error: error.message });
    }
  },

  /**
   * Admin perangkat desa: kembalikan sandi ke default dan lepas ikatan HP.
   * POST /api/absensi-perangkat/admin/reset-akun/:userId
   */
  async resetAkunPerangkat(req, res) {
    try {
      const { userId } = req.params;
      const target = /^\d+$/.test(userId)
        ? await prisma.users.findUnique({ where: { id: BigInt(userId) }, select: { id: true, role: true, email: true } })
        : null;
      if (!target || target.role !== 'perangkat_desa') {
        return res.status(404).json({ success: false, message: 'Akun perangkat desa tidak ditemukan' });
      }

      await prisma.users.update({
        where: { id: target.id },
        data: {
          password: await bcrypt.hash(SANDI_DEFAULT_PERANGKAT, 10),
          device_id: null,
          updated_at: new Date(),
        },
      });
      // HP hilang/ganti = authenticator ikut hilang; tanpa ini perangkat menunggu superadmin.
      await duaLangkah.reset(target.id);
      invalidateRoleCache(target.id);
      logger.info(`Reset akun perangkat desa ${target.email} (sandi, HP, 2FA) oleh user ${req.user.id}`);

      return res.json({ success: true, message: 'Sandi dikembalikan ke default, HP dilepas, dan 2FA direset' });
    } catch (error) {
      console.error('[Absensi] Reset akun perangkat error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mereset akun', error: error.message });
    }
  },

  // ═══════════════════════════════════════════════════════════
  // ─── Dashboard & Rekap Per Pegawai ────────────────────────
  // ═══════════════════════════════════════════════════════════

  /**
   * Admin: Dashboard hari ini — siapa saja per status
   * GET /api/absensi/admin/dashboard-hari-ini?periode=hari|minggu|bulan|tahun
   * Default: hari ini
   */
  async getDashboardHariIni(req, res) {
    try {
      const f = await filterAdmin(req);
      if (f.error) return res.status(400).json({ success: false, message: f.error });
      const pd = adalahPerangkat(req);
      const { periode = 'hari', tanggal, bulan, tahun } = req.query;
      const wibNow = getWIB();
      let where = {};

      if (periode === 'minggu') {
        // Minggu ini (Senin - Minggu)
        const refDate = tanggal ? new Date(tanggal) : new Date(`${wibNow.dateString}T00:00:00.000Z`);
        const day = refDate.getUTCDay(); // 0=Sun, 1=Mon
        const mondayOffset = day === 0 ? -6 : 1 - day;
        const monday = new Date(refDate);
        monday.setUTCDate(refDate.getUTCDate() + mondayOffset);
        monday.setUTCHours(0, 0, 0, 0);
        const sunday = new Date(monday);
        sunday.setUTCDate(monday.getUTCDate() + 6);
        where.tanggal = { gte: monday, lte: sunday };
      } else if (periode === 'bulan') {
        const m = bulan ? parseInt(bulan) : wibNow.month;
        const y = tahun ? parseInt(tahun) : wibNow.year;
        where.tanggal = { gte: new Date(Date.UTC(y, m - 1, 1)), lte: new Date(Date.UTC(y, m, 0)) };
      } else if (periode === 'tahun') {
        const y = tahun ? parseInt(tahun) : wibNow.year;
        where.tanggal = { gte: new Date(Date.UTC(y, 0, 1)), lte: new Date(Date.UTC(y, 11, 31)) };
      } else {
        // Default: hari ini
        const todayStr = tanggal || wibNow.dateString;
        where.tanggal = new Date(`${todayStr}T00:00:00.000Z`);
      }

      const settings = await getAbsensiSettings(kelompokDari(req));
      const [rawRecords, usersPD] = pd ? await ambilDataPD(where, f.userWhere) : [await prisma.absensi_pegawai.findMany({
        where: { ...where, user: f.userWhere },
        include: {
          user: {
            select: {
              id: true, name: true, avatar: true,
              pegawai: { select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true } }
            }
          }
        },
        orderBy: [{ tanggal: 'desc' }, { jam_masuk: 'asc' }]
      }), null];

      const records = enrichRecordsWithTelat(rawRecords, settings.jamMasuk);

      // Group by status
      const grouped = {};
      const allStatuses = ['hadir', 'izin', 'sakit', 'alpha', 'cuti', 'dinas_luar', 'wfh', 'wfa'];
      allStatuses.forEach(s => { grouped[s] = []; });
      records.forEach(r => {
        if (grouped[r.status]) grouped[r.status].push(r);
      });

      // Summary counts
      const summary = {};
      allStatuses.forEach(s => { summary[s] = grouped[s].length; });
      summary.total = records.length;
      summary.telat = records.filter(r => r.telat_masuk_menit > 0).length;

      // If hari ini, also show belum absen (eligible users without record today)
      let belumAbsen = [];
      if (periode === 'hari') {
        const allEligible = pd ? usersPD : await prisma.users.findMany({
          where: {
            is_active: true,
            pegawai: { status_kepegawaian: { in: ABSENSI_REQUIRED_STATUS } }
          },
          select: {
            id: true, name: true, avatar: true,
            pegawai: { select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true } }
          }
        });
        const recordedUserIds = new Set(records.map(r => r.user_id.toString()));
        belumAbsen = allEligible.filter(u => !recordedUserIds.has(u.id.toString()));
      }

      return res.json({
        success: true,
        data: { grouped, summary, belum_absen: belumAbsen, total_records: records.length, periode, settings: { jam_masuk: settings.jamMasuk, toleransi_terlambat: settings.toleransi, jam_buka_absen: settings.jamBukaAbsen, jam_tutup_absen: settings.jamTutupAbsen } }
      });
    } catch (error) {
      console.error('[Absensi] Dashboard error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat dashboard', error: error.message });
    }
  },

  /**
   * Admin: Rekap per pegawai — semua user dengan ringkasan presensi
   * GET /api/absensi/admin/rekap-pegawai?periode=minggu|bulan|tahun&bulan=4&tahun=2026&tanggal=2026-04-07
   */
  async getRekapPegawai(req, res) {
    try {
      const f = await filterAdmin(req, { wajib: true });
      if (f.error) return res.status(400).json({ success: false, message: f.error });
      const pd = adalahPerangkat(req);
      const { periode = 'bulan', bulan, tahun, tanggal } = req.query;
      const wibNow = getWIB();
      let where = {};
      let periodeLabel = '';
      let startDate = null;
      let endDate = null;
      let calendarDays = [];

      if (periode === 'minggu') {
        const refDate = tanggal ? new Date(tanggal) : new Date(`${wibNow.dateString}T00:00:00.000Z`);
        const day = refDate.getUTCDay();
        const mondayOffset = day === 0 ? -6 : 1 - day;
        const monday = new Date(refDate);
        monday.setUTCDate(refDate.getUTCDate() + mondayOffset);
        monday.setUTCHours(0, 0, 0, 0);
        const sunday = new Date(monday);
        sunday.setUTCDate(monday.getUTCDate() + 6);
        startDate = monday;
        endDate = sunday;
        where.tanggal = { gte: startDate, lte: endDate };
        periodeLabel = `${monday.toISOString().split('T')[0]} s/d ${sunday.toISOString().split('T')[0]}`;
        calendarDays = buildWeekdayCalendar(startDate, endDate);
      } else if (periode === 'tahun') {
        const y = tahun ? parseInt(tahun) : wibNow.year;
        startDate = new Date(Date.UTC(y, 0, 1));
        endDate = new Date(Date.UTC(y, 11, 31));
        where.tanggal = { gte: startDate, lte: endDate };
        periodeLabel = `Tahun ${y}`;
      } else {
        // Default: bulan
        const m = bulan ? parseInt(bulan) : wibNow.month;
        const y = tahun ? parseInt(tahun) : wibNow.year;
        startDate = new Date(Date.UTC(y, m - 1, 1));
        endDate = new Date(Date.UTC(y, m, 0));
        where.tanggal = { gte: startDate, lte: endDate };
        const monthNames = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        periodeLabel = `${monthNames[m - 1]} ${y}`;
        calendarDays = buildWeekdayCalendar(startDate, endDate);
      }

      // Get all eligible users
      const allUsers = pd ? await ambilUserPD(f.userWhere) : await prisma.users.findMany({
        where: {
          is_active: true,
          pegawai: { status_kepegawaian: { in: ABSENSI_REQUIRED_STATUS } }
        },
        select: {
          id: true, name: true, avatar: true,
          pegawai: { select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true, nip: true } }
        },
        orderBy: { name: 'asc' }
      });

      // Get all records for the period
      const settings = await getAbsensiSettings(kelompokDari(req));
      const rawRecords = await prisma.absensi_pegawai.findMany({
        where: { ...where, user: f.userWhere },
        select: {
          id: true,
          user_id: true,
          status: true,
          tanggal: true,
          jam_masuk: true,
          jam_keluar: true,
          keterangan: true,
          tujuan_dinas: true,
        },
        orderBy: [{ tanggal: 'asc' }, { jam_masuk: 'asc' }]
      });

      const records = enrichRecordsWithTelat(rawRecords, settings.jamMasuk);

      // Group records by user
      const userRecordMap = {};
      records.forEach(r => {
        const uid = r.user_id.toString();
        if (!userRecordMap[uid]) userRecordMap[uid] = [];
        userRecordMap[uid].push(r);
      });

      const allStatuses = ['hadir', 'izin', 'sakit', 'alpha', 'cuti', 'dinas_luar', 'wfh', 'wfa'];

      // Build per-user summary
      const pegawaiRekap = allUsers.map(u => {
        const uid = u.id.toString();
        const userRecords = userRecordMap[uid] || [];
        const isNoTelatUser = NO_TELAT_STATUS.includes(u.pegawai?.status_kepegawaian);
        const summary = {};
        allStatuses.forEach(s => { summary[s] = 0; });
        userRecords.forEach(r => { if (summary[r.status] !== undefined) summary[r.status]++; });
        summary.total = userRecords.length;
        summary.telat = isNoTelatUser ? 0 : userRecords.filter(r => r.telat_masuk_menit > 0).length;

        const daily = {};
        userRecords.forEach(r => {
          const dateKey = formatDateKey(new Date(r.tanggal));
          daily[dateKey] = {
            id: r.id?.toString ? r.id.toString() : r.id,
            tanggal: dateKey,
            status: r.status,
            jam_masuk: r.jam_masuk,
            jam_keluar: r.jam_keluar,
            keterangan: r.keterangan,
            tujuan_dinas: r.tujuan_dinas,
            telat_masuk_menit: isNoTelatUser ? 0 : (r.telat_masuk_menit || 0),
          };
        });

        return {
          user: u,
          summary,
          daily,
          total_records: userRecords.length,
        };
      });

      // Menit kerja per user dalam periode (lupa pulang berjalan sampai absen masuk berikutnya).
      const menitRows = await prisma.absensi_pegawai.findMany({
        where: { user: f.userWhere, tanggal: { gte: startDate, lte: tglUTC(sekarangWIB().hariIni) } },
        select: SELECT_MENIT,
      });
      const menitPerUser = perUser(menitRows);
      const [dariKey, sampaiKey] = [formatDateKey(startDate), formatDateKey(endDate)];
      for (const p of pegawaiRekap) {
        let menit = 0;
        let tanpa = 0;
        for (const h of hitungMenitKerja(menitPerUser.get(String(p.user.id)) || []).values()) {
          if (h.tanggal < dariKey || h.tanggal > sampaiKey) continue;
          menit += h.menit;
          if (h.tanpaPulang) tanpa += h.menit;
        }
        p.summary.menit_kerja = menit;
        p.summary.menit_tanpa_pulang = tanpa;
      }

      // Global summary
      const globalSummary = {};
      allStatuses.forEach(s => { globalSummary[s] = records.filter(r => r.status === s).length; });
      globalSummary.total = records.length;
      globalSummary.telat = pegawaiRekap.reduce((sum, p) => sum + (p.summary.telat || 0), 0);

      return res.json({
        success: true,
        data: {
          pegawai: pegawaiRekap,
          global_summary: globalSummary,
          calendar_days: calendarDays,
          periode,
          periode_label: periodeLabel,
          periode_start: startDate ? formatDateKey(startDate) : null,
          periode_end: endDate ? formatDateKey(endDate) : null,
          total_pegawai: allUsers.length,
          settings: { jam_masuk: settings.jamMasuk },
        }
      });
    } catch (error) {
      console.error('[Absensi] Rekap pegawai error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat rekap pegawai', error: error.message });
    }
  },

  /**
   * Pegawai: Leaderboard / peringkat absensi terbaik per kategori.
   * Dapat diakses semua pegawai (read-only). GET /api/absensi/leaderboard
   * Query: periode=minggu|bulan|tahun, bulan, tahun, tanggal
   */
  async getLeaderboard(req, res) {
    try {
      const { periode = 'bulan', bulan, tahun, tanggal } = req.query;
      const wibNow = getWIB();
      let startDate, endDate, periodeLabel;

      if (periode === 'minggu') {
        const refDate = tanggal ? new Date(tanggal) : new Date(`${wibNow.dateString}T00:00:00.000Z`);
        const day = refDate.getUTCDay();
        const mondayOffset = day === 0 ? -6 : 1 - day;
        const monday = new Date(refDate);
        monday.setUTCDate(refDate.getUTCDate() + mondayOffset);
        monday.setUTCHours(0, 0, 0, 0);
        const sunday = new Date(monday);
        sunday.setUTCDate(monday.getUTCDate() + 6);
        startDate = monday;
        endDate = sunday;
        periodeLabel = `${monday.toISOString().split('T')[0]} s/d ${sunday.toISOString().split('T')[0]}`;
      } else if (periode === 'tahun') {
        const y = tahun ? parseInt(tahun) : wibNow.year;
        startDate = new Date(Date.UTC(y, 0, 1));
        endDate = new Date(Date.UTC(y, 11, 31));
        periodeLabel = `Tahun ${y}`;
      } else {
        const m = bulan ? parseInt(bulan) : wibNow.month;
        const y = tahun ? parseInt(tahun) : wibNow.year;
        startDate = new Date(Date.UTC(y, m - 1, 1));
        endDate = new Date(Date.UTC(y, m, 0));
        const monthNames = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
        periodeLabel = `${monthNames[m - 1]} ${y}`;
      }

      const hasil = adalahPerangkat(req)
        ? await peringkatPerangkat(req, startDate, endDate)
        : await attendanceAwardService.buildLeaderboardForPeriod(startDate, endDate);
      if (hasil.error) return res.status(400).json({ success: false, message: hasil.error });

      return res.json({
        success: true,
        data: {
          periode,
          periode_label: periodeLabel,
          periode_start: formatDateKey(startDate),
          periode_end: formatDateKey(endDate),
          ...hasil,
        },
      });
    } catch (error) {
      console.error('[Absensi] Leaderboard error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat peringkat absensi', error: error.message });
    }
  },

  /**
   * Admin: History detail per user
   * GET /api/absensi/admin/history/:userId?periode=minggu|bulan&bulan=4&tahun=2026&tanggal=2026-04-07
   */
  async getHistoryPerUser(req, res) {
    try {
      const userId = BigInt(req.params.userId);
      const { periode = 'bulan', bulan, tahun, tanggal } = req.query;
      const wibNow = getWIB();
      let where = { user_id: userId };

      if (periode === 'minggu') {
        const refDate = tanggal ? new Date(tanggal) : new Date(`${wibNow.dateString}T00:00:00.000Z`);
        const day = refDate.getUTCDay();
        const mondayOffset = day === 0 ? -6 : 1 - day;
        const monday = new Date(refDate);
        monday.setUTCDate(refDate.getUTCDate() + mondayOffset);
        monday.setUTCHours(0, 0, 0, 0);
        const sunday = new Date(monday);
        sunday.setUTCDate(monday.getUTCDate() + 6);
        where.tanggal = { gte: monday, lte: sunday };
      } else {
        // Default: bulan
        const m = bulan ? parseInt(bulan) : wibNow.month;
        const y = tahun ? parseInt(tahun) : wibNow.year;
        where.tanggal = { gte: new Date(Date.UTC(y, m - 1, 1)), lte: new Date(Date.UTC(y, m, 0)) };
      }

      const pd = adalahPerangkat(req);
      let user = await prisma.users.findUnique({
        where: { id: userId },
        select: pd ? SELECT_USER_PD : {
          id: true, name: true, avatar: true,
          pegawai: { select: { nama_pegawai: true, jabatan: true, status_kepegawaian: true, nip: true } }
        }
      });

      if (!user || !(await sasaranSesuai(req, userId))) {
        return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
      }
      if (pd) [user] = await petakanUserPD([user]);

      const settings = await getAbsensiSettings(kelompokDari(req));
      const rawRecords = await prisma.absensi_pegawai.findMany({
        where,
        orderBy: { tanggal: 'desc' }
      });

      const records = enrichRecordsWithTelat(rawRecords, settings.jamMasuk);

      const allStatuses = ['hadir', 'izin', 'sakit', 'alpha', 'cuti', 'dinas_luar', 'wfh', 'wfa'];
      const isNoTelatUser = NO_TELAT_STATUS.includes(user.pegawai?.status_kepegawaian);
      const summary = {};
      allStatuses.forEach(s => { summary[s] = 0; });
      records.forEach(r => { if (summary[r.status] !== undefined) summary[r.status]++; });
      summary.total = records.length;
      summary.telat = isNoTelatUser ? 0 : records.filter(r => r.telat_masuk_menit > 0).length;
      Object.assign(summary, await tempelMenitKerja(userId, records));

      return res.json({
        success: true,
        data: { user, records, summary, periode, settings: { jam_masuk: settings.jamMasuk, toleransi_terlambat: settings.toleransi } }
      });
    } catch (error) {
      console.error('[Absensi] History per user error:', error);
      return res.status(500).json({ success: false, message: 'Gagal memuat history', error: error.message });
    }
  },

  // ═══════════════════════════════════════════════════════════
  // ─── Success Messages (Popup setelah absen berhasil) ──────
  // ═══════════════════════════════════════════════════════════

  /**
   * Public: Get all active success messages
   * GET /api/absensi/success-messages
   */
  async getSuccessMessages(req, res) {
    try {
      const awalan = awalanPesan(req);
      const semuaPesan = await prisma.absensi_success_messages.findMany({
        where: { is_active: true },
        orderBy: { type: 'asc' },
      });
      // Tipe perangkat desa berawalan pd_; frontend menerima tipe tanpa awalan.
      const messages = semuaPesan.filter(m => m.type.startsWith(AWALAN_PESAN_PD) === !!awalan);
      const result = {};
      messages.forEach(m => {
        result[m.type.slice(awalan.length)] = {
          id: Number(m.id),
          title: m.title,
          message: m.message,
          image_path: m.image_path,
          is_active: m.is_active,
        };
      });
      return res.json({ success: true, data: result });
    } catch (error) {
      console.error('[Absensi] Get success messages error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil data', error: error.message });
    }
  },

  /**
   * Admin: Get all success messages (including inactive)
   * GET /api/absensi/admin/success-messages
   */
  async getAdminSuccessMessages(req, res) {
    try {
      const awalan = awalanPesan(req);
      const semuaPesan = await prisma.absensi_success_messages.findMany({
        orderBy: { type: 'asc' },
      });
      const messages = semuaPesan
        .filter(m => m.type.startsWith(AWALAN_PESAN_PD) === !!awalan)
        .map(m => ({ ...m, type: m.type.slice(awalan.length) }));
      return res.json({ success: true, data: messages });
    } catch (error) {
      console.error('[Absensi] Admin get success messages error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil data', error: error.message });
    }
  },

  /**
   * Admin: Update a success message
   * PUT /api/absensi/admin/success-messages/:type
   * Body: { title, message, is_active } + optional image via base64
   */
  async updateSuccessMessage(req, res) {
    try {
      const { type } = req.params;
      const { title, message, is_active, image_base64, remove_image } = req.body;
      const userId = BigInt(req.user.id);

      const validTypes = ['masuk', 'pulang', 'wfh', 'dinas_luar', 'wfa', 'izin', 'sakit', 'cuti'];
      // Varian per hari untuk Masuk/Pulang (masuk_senin ... pulang_minggu); frontend memilih sesuai hari WIB.
      const tipeHarian = /^(masuk|pulang)_(senin|selasa|rabu|kamis|jumat|sabtu|minggu)$/.test(type);
      if (!validTypes.includes(type) && !tipeHarian) {
        return res.status(400).json({ success: false, message: 'Tipe tidak valid' });
      }
      const tipeDb = awalanPesan(req) + type;

      const updateData = { updated_by: userId, updated_at: new Date() };
      if (title !== undefined) updateData.title = title;
      if (message !== undefined) updateData.message = message;
      if (is_active !== undefined) updateData.is_active = is_active;

      // Handle image upload (base64)
      if (image_base64) {
        const dir = path.join(__dirname, '../../storage/uploads/absensi_popup');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

        const base64Clean = image_base64.replace(/^data:image\/\w+;base64,/, '');
        const buffer = Buffer.from(base64Clean, 'base64');
        const ext = image_base64.match(/^data:image\/(\w+);/) ? image_base64.match(/^data:image\/(\w+);/)[1] : 'png';
        const filename = `popup_${type}_${Date.now()}.${ext}`;
        const filepath = path.join(dir, filename);
        fs.writeFileSync(filepath, buffer);
        updateData.image_path = `uploads/absensi_popup/${filename}`;

        // Delete old image if exists
        const existing = await prisma.absensi_success_messages.findUnique({ where: { type: tipeDb } });
        if (existing?.image_path) {
          const oldPath = path.join(__dirname, '../../storage', existing.image_path);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        }
      }

      // Handle image removal
      if (remove_image) {
        const existing = await prisma.absensi_success_messages.findUnique({ where: { type: tipeDb } });
        if (existing?.image_path) {
          const oldPath = path.join(__dirname, '../../storage', existing.image_path);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        }
        updateData.image_path = null;
      }

      const result = await prisma.absensi_success_messages.upsert({
        where: { type: tipeDb },
        update: updateData,
        create: {
          type: tipeDb,
          title: title || '',
          message: message || '',
          image_path: updateData.image_path || null,
          is_active: is_active !== undefined ? is_active : true,
          updated_by: userId,
        },
      });

      return res.json({ success: true, message: 'Berhasil diupdate', data: { ...result, type } });
    } catch (error) {
      console.error('[Absensi] Update success message error:', error);
      return res.status(500).json({ success: false, message: 'Gagal update', error: error.message });
    }
  },

  // ═══════════════════════════════════════════════════════════
  // ─── Reminder Templates (Customizable oleh Sekretariat) ───
  // ═══════════════════════════════════════════════════════════

  /**
   * Admin: Get all reminder templates
   * GET /api/absensi/admin/reminder-templates
   */
  async getReminderTemplates(req, res) {
    try {
      const awalan = awalanPesan(req);
      const templates = (await prisma.absensi_reminder_templates.findMany({
        orderBy: { type: 'asc' }
      })).filter(t => t.type.startsWith(awalan)).map(t => ({ ...t, type: t.type.slice(awalan.length) }));

      // Ensure both types exist (return defaults if not in DB)
      const defaults = [
        { type: 'reminder_masuk', title: '⏰ Waktunya Absen Masuk!', message: 'Jangan lupa absen masuk ya! Segera buka aplikasi dan lakukan absensi.', is_active: true },
        { type: 'reminder_pulang', title: '🏠 Waktunya Absen Pulang!', message: 'Sudah waktunya pulang! Jangan lupa absen keluar sebelum meninggalkan kantor.', is_active: true },
      ];

      const result = defaults.map(d => {
        const existing = templates.find(t => t.type === d.type);
        return existing || d;
      });

      return res.json({ success: true, data: result });
    } catch (error) {
      console.error('[Absensi] Get reminder templates error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengambil data', error: error.message });
    }
  },

  /**
   * Admin: Update a reminder template
   * PUT /api/absensi/admin/reminder-templates/:type
   * Body: { title, message, is_active }
   */
  async updateReminderTemplate(req, res) {
    try {
      const { type } = req.params;
      const { title, message, is_active } = req.body;
      const userId = BigInt(req.user.id);

      const validTypes = ['reminder_masuk', 'reminder_pulang'];
      if (!validTypes.includes(type)) {
        return res.status(400).json({ success: false, message: 'Tipe tidak valid' });
      }
      const tipeDb = awalanPesan(req) + type;

      const result = await prisma.absensi_reminder_templates.upsert({
        where: { type: tipeDb },
        update: {
          title: title !== undefined ? title : undefined,
          message: message !== undefined ? message : undefined,
          is_active: is_active !== undefined ? is_active : undefined,
          updated_by: userId,
          updated_at: new Date(),
        },
        create: {
          type: tipeDb,
          title: title || '',
          message: message || '',
          is_active: is_active !== undefined ? is_active : true,
          updated_by: userId,
        },
      });

      return res.json({ success: true, message: 'Template berhasil diupdate', data: { ...result, type } });
    } catch (error) {
      console.error('[Absensi] Update reminder template error:', error);
      return res.status(500).json({ success: false, message: 'Gagal update template', error: error.message });
    }
  },

  /**
   * Admin: Test send reminder notification
   * POST /api/absensi/admin/test-reminder/:type
   */
  async testReminderNotification(req, res) {
    try {
      const { type } = req.params;

      const validTypes = ['reminder_masuk', 'reminder_pulang'];
      if (!validTypes.includes(type)) {
        return res.status(400).json({ success: false, message: 'Tipe tidak valid' });
      }

      const schedulerService = require('../services/scheduler.service');
      const result = await schedulerService.triggerAbsensiReminder(type, kelompokDari(req));

      return res.json({ success: true, message: `Test reminder ${type} terkirim`, data: result });
    } catch (error) {
      console.error('[Absensi] Test reminder error:', error);
      return res.status(500).json({ success: false, message: 'Gagal mengirim test reminder', error: error.message });
    }
  },
};

module.exports = absensiController;

// Dipakai controller LHKP perangkat (cakupan desa operator & bentuk user perangkat).
module.exports.bantuPerangkat = { filterAdmin, sasaranSesuai, ambilUserPD };
