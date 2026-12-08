'use strict';
/**
 * Tolak verifikasi lembaga aktif yang belum menautkan produk hukum (SK
 * pembentukan) di profil lembaganya. Pengurusnya tidak disentuh.
 *
 * Jalankan:
 *   node scripts/tolak-verifikasi-lembaga-tanpa-sk.js           # dry-run (default)
 *   node scripts/tolak-verifikasi-lembaga-tanpa-sk.js --apply   # menulis ke database
 *
 * Sasaran: status_kelembagaan 'aktif', produk_hukum_id kosong, dan status
 * verifikasi belum 'ditolak'. Keputusan dicatat atas nama superadmin
 * "Nobunaga" dengan log yang sama bentuknya seperti penolakan manual
 * ("Nobunaga menolak verifikasi kelembagaan RT 003"). Desa menautkan SK lalu
 * memakai tombol "Ajukan Ulang".
 *
 * Laporan CSV dan SQL pengembali status ditulis ke storage/backups/ sebelum
 * baris pertama diubah. Log yang sudah tercatat tidak ikut dikembalikan.
 */

const fs = require('fs');
const path = require('path');
const { prisma, logKelembagaanActivity, ACTIVITY_TYPES, ENTITY_TYPES } = require('../src/controllers/kelembagaan/base.controller');

const APPLY = process.argv.includes('--apply');
const BACKUP_DIR = path.join(__dirname, '..', 'storage', 'backups');
const NAMA_PEMUTUS = 'Nobunaga';
const CATATAN = 'Produk hukum (SK pembentukan) belum ditautkan. Tautkan SK di profil lembaga, lalu ajukan ulang verifikasi.';

// kelembagaanType & nama mengikuti log di handler toggleVerification masing-masing.
const JENIS = [
  { table: 'rws', type: 'rw', nama: (r) => `RW ${r.nomor}` },
  { table: 'rts', type: 'rt', nama: (r) => `RT ${r.nomor}` },
  { table: 'posyandus', type: 'posyandu', nama: (r) => r.nama },
  { table: 'karang_tarunas', type: 'karang-taruna', nama: (r) => r.nama },
  { table: 'lpms', type: 'lpm', nama: (r) => r.nama },
  { table: 'pkks', type: 'pkk', nama: (r) => r.nama },
  { table: 'satlinmas', type: 'satlinmas', nama: (r) => r.nama },
  { table: 'lembaga_lainnyas', type: 'lembaga-lainnya', nama: (r) => r.nama },
];

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const sqlStr = (value) => (value == null ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`);
const sqlTs = (value) => (value instanceof Date ? `'${value.toISOString().slice(0, 19).replace('T', ' ')}'` : 'NULL');

async function main() {
  const pemutus = await prisma.users.findMany({
    where: { name: NAMA_PEMUTUS, role: 'superadmin' },
    select: { id: true, name: true, role: true, bidang_id: true },
  });
  if (pemutus.length !== 1) {
    throw new Error(`Akun superadmin "${NAMA_PEMUTUS}" harus tepat satu, ditemukan ${pemutus.length}`);
  }
  const user = pemutus[0];

  const sasaran = [];
  for (const j of JENIS) {
    const rows = await prisma[j.table].findMany({
      where: { status_kelembagaan: 'aktif', produk_hukum_id: null, status_verifikasi: { not: 'ditolak' } },
    });
    rows.forEach((r) => sasaran.push({ j, r, nama: j.nama(r) }));
  }

  const perJenis = sasaran.reduce((acc, s) => {
    const key = `${s.j.type} (${s.r.status_verifikasi})`;
    return { ...acc, [key]: (acc[key] || 0) + 1 };
  }, {});
  console.log(`\nMode      : ${APPLY ? 'APPLY (menulis ke database)' : 'DRY-RUN (tidak mengubah apa pun)'}`);
  console.log(`Pemutus   : ${user.name} (id ${user.id}, ${user.role})`);
  console.log(`Ditolak   : ${sasaran.length}`, perJenis);
  if (sasaran.length === 0) return;

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const cap = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const csvPath = path.join(BACKUP_DIR, `tolak-verifikasi-lembaga-tanpa-sk-${cap}.csv`);
  const sqlPath = path.join(BACKUP_DIR, `tolak-verifikasi-lembaga-tanpa-sk-${cap}-revert.sql`);

  const header = 'tabel,id,desa_id,nama,status_lama,verifikator_lama,verified_at_lama';
  fs.writeFileSync(csvPath, `${[header, ...sasaran.map(({ j, r, nama }) => [
    j.table, r.id, r.desa_id, nama, r.status_verifikasi, r.verifikator_nama,
    r.verified_at ? r.verified_at.toISOString() : '',
  ].map(csvCell).join(','))].join('\n')}\n`, 'utf8');

  // Ditulis sebelum baris pertama diubah supaya tetap bisa dikembalikan walau berhenti di tengah.
  const sql = sasaran.map(({ j, r }) => `UPDATE ${j.table} SET status_verifikasi = ${sqlStr(r.status_verifikasi)}, `
    + `catatan_verifikasi = ${sqlStr(r.catatan_verifikasi)}, verifikator_nama = ${sqlStr(r.verifikator_nama)}, `
    + `verified_at = ${sqlTs(r.verified_at)} WHERE id = ${sqlStr(r.id)};`).join('\n');
  fs.writeFileSync(sqlPath, `-- Kembalikan status verifikasi lembaga sebelum penolakan otomatis tanpa SK (${cap})\n${sql}\n`, 'utf8');

  console.log(`\nLaporan   : ${csvPath}`);
  console.log(`Pengembali: ${sqlPath}`);

  if (!APPLY) {
    console.log('\nDRY-RUN: database tidak diubah. Periksa CSV, lalu jalankan ulang dengan --apply.');
    return;
  }

  let berhasil = 0;
  for (const { j, r, nama } of sasaran) {
    await prisma[j.table].update({
      where: { id: r.id },
      data: { status_verifikasi: 'ditolak', catatan_verifikasi: CATATAN, verifikator_nama: user.name, verified_at: new Date() },
    });
    await logKelembagaanActivity({
      kelembagaanType: j.type,
      kelembagaanId: r.id,
      kelembagaanNama: nama,
      desaId: r.desa_id,
      activityType: ACTIVITY_TYPES.VERIFY,
      entityType: ENTITY_TYPES.LEMBAGA,
      entityId: r.id,
      entityName: nama,
      oldValue: { status_verifikasi: r.status_verifikasi },
      newValue: { status_verifikasi: 'ditolak', catatan_verifikasi: CATATAN },
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      bidangId: user.bidang_id,
      userAgent: 'script:tolak-verifikasi-lembaga-tanpa-sk',
    });
    berhasil += 1;
    if (berhasil % 500 === 0) console.log(`  ...${berhasil}/${sasaran.length}`);
  }
  console.log(`\nSelesai: ${berhasil} verifikasi lembaga ditolak atas nama ${user.name}.`);
}

main()
  .catch((error) => {
    console.error('Gagal:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(process.exitCode || 0);
  });
