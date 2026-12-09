/**
 * Penolakan verifikasi otomatis atas nama superadmin "Nobunaga" — dipakai
 * import pengurus dari Excel dan skrip tolak-verifikasi-pengurus-tanpa-sk.js.
 * Aturannya sama dengan skrip tolak-verifikasi-lembaga-tanpa-sk.js dan
 * tolak-verifikasi-nik-bermasalah.js.
 */
const { prisma, logKelembagaanActivity, ACTIVITY_TYPES, ENTITY_TYPES } = require('../controllers/kelembagaan/base.controller');
const { nikErrorInfo } = require('../utils/nikAnomali');

const NAMA_PEMUTUS = 'Nobunaga';
const CATATAN_TANPA_SK = 'Produk hukum (SK pembentukan) belum ditautkan. Tautkan SK di profil lembaga, lalu ajukan ulang verifikasi.';
/**
 * Catatan penolakan pengurus dari semua alasan yang berlaku (SK pengangkatan
 * belum ditautkan, NIK bermasalah), atau null bila tidak ada alasan.
 * p: { nik, tanggal_lahir, produk_hukum_id }.
 */
function catatanTolakPengurus(p) {
  const alasan = [];
  if (!p.produk_hukum_id) alasan.push('SK pengangkatan (produk hukum) belum ditautkan');
  const info = nikBermasalah(p.nik, p.tanggal_lahir);
  if (info) alasan.push(`NIK bermasalah: ${info.label}`);
  return alasan.length ? `${alasan.join('; ')}. Perbaiki data pengurus, lalu ajukan ulang verifikasi.` : null;
}

// Tabel lembaga → kelembagaanType & nama di log (sama dengan handler toggleVerification).
const LEMBAGA = {
  rws: { type: 'rw', nama: (r) => `RW ${r.nomor}` },
  rts: { type: 'rt', nama: (r) => `RT ${r.nomor}` },
  posyandus: { type: 'posyandu', nama: (r) => r.nama },
  karang_tarunas: { type: 'karang-taruna', nama: (r) => r.nama },
  lpms: { type: 'lpm', nama: (r) => r.nama },
  pkks: { type: 'pkk', nama: (r) => r.nama },
  satlinmas: { type: 'satlinmas', nama: (r) => r.nama },
  lembaga_lainnyas: { type: 'lembaga-lainnya', nama: (r) => r.nama },
};

async function getPemutus() {
  const users = await prisma.users.findMany({
    where: { name: NAMA_PEMUTUS, role: 'superadmin' },
    select: { id: true, name: true, role: true, bidang_id: true },
  });
  if (users.length !== 1) {
    throw new Error(`Akun superadmin "${NAMA_PEMUTUS}" untuk penolakan otomatis harus tepat satu, ditemukan ${users.length}`);
  }
  return users[0];
}

/** Sebab NIK yang membuat pengurus ditolak, atau null. NIK kosong tidak ikut ditolak. */
function nikBermasalah(nik, tanggalLahir) {
  const info = nikErrorInfo(nik, tanggalLahir);
  return info && info.sebab !== 'kosong' ? info : null;
}

/** Tolak lembaga aktif tanpa SK yang belum ditolak. true bila ditolak. */
async function tolakLembagaTanpaSk(table, id, pemutus) {
  const j = LEMBAGA[table];
  if (!j) return false;
  const r = await prisma[table].findUnique({ where: { id } });
  if (!r || r.status_kelembagaan !== 'aktif' || r.produk_hukum_id || r.status_verifikasi === 'ditolak') return false;

  await prisma[table].update({
    where: { id },
    data: { status_verifikasi: 'ditolak', catatan_verifikasi: CATATAN_TANPA_SK, verifikator_nama: pemutus.name, verified_at: new Date() },
  });
  const nama = j.nama(r);
  await logKelembagaanActivity({
    kelembagaanType: j.type,
    kelembagaanId: id,
    kelembagaanNama: nama,
    desaId: r.desa_id,
    activityType: ACTIVITY_TYPES.VERIFY,
    entityType: ENTITY_TYPES.LEMBAGA,
    entityId: id,
    entityName: nama,
    oldValue: { status_verifikasi: r.status_verifikasi },
    newValue: { status_verifikasi: 'ditolak', catatan_verifikasi: CATATAN_TANPA_SK },
    userId: pemutus.id,
    userName: pemutus.name,
    userRole: pemutus.role,
    bidangId: pemutus.bidang_id,
    userAgent: 'import-pengurus',
  });
  return true;
}

/** Log penolakan pengurus (statusnya sudah ditulis oleh pemanggil). */
async function logTolakPengurus(p, statusLama, catatan, pemutus, sumber = 'import-pengurus') {
  await logKelembagaanActivity({
    kelembagaanType: p.pengurusable_type,
    kelembagaanId: p.pengurusable_id,
    kelembagaanNama: p.pengurusable_type.toUpperCase(),
    desaId: p.desa_id,
    activityType: ACTIVITY_TYPES.VERIFY_PENGURUS,
    entityType: ENTITY_TYPES.PENGURUS,
    entityId: p.id,
    entityName: `${p.nama_lengkap} (${p.jabatan})`,
    oldValue: { status_verifikasi: statusLama },
    newValue: { status_verifikasi: 'ditolak', catatan_verifikasi: catatan },
    userId: pemutus.id,
    userName: pemutus.name,
    userRole: pemutus.role,
    bidangId: pemutus.bidang_id,
    userAgent: sumber,
  });
}

module.exports = { getPemutus, nikBermasalah, catatanTolakPengurus, tolakLembagaTanpaSk, logTolakPengurus };
