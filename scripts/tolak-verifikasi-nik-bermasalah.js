'use strict';
/**
 * Tolak verifikasi pengurus aktif yang sudah terverifikasi tapi NIK-nya kena
 * peringatan (semua sebab di src/utils/nikAnomali.js, termasuk 'tgl_lahir').
 *
 * Jalankan:
 *   node scripts/tolak-verifikasi-nik-bermasalah.js           # dry-run (default)
 *   node scripts/tolak-verifikasi-nik-bermasalah.js --apply   # menulis ke database
 *
 * Keputusan dicatat atas nama akun superadmin "Nobunaga" (keputusan pimpinan,
 * bukan atas nama verifikator yang dulu memverifikasi): status 'ditolak',
 * catatan_verifikasi berisi alasannya, dan log "Nobunaga menolak verifikasi
 * pengurus ..." masuk ke kelembagaan_activity_logs + activity_logs.
 * Desa memperbaiki data lalu memakai tombol "Ajukan Ulang".
 *
 * Laporan CSV dan SQL pengembali status ditulis ke storage/backups/ sebelum
 * baris pertama diubah. Log yang sudah tercatat tidak ikut dikembalikan.
 */

const fs = require('fs');
const path = require('path');
const { prisma, logKelembagaanActivity, ACTIVITY_TYPES, ENTITY_TYPES } = require('../src/controllers/kelembagaan/base.controller');
const { nikErrorInfo } = require('../src/utils/nikAnomali');

const APPLY = process.argv.includes('--apply');
const BACKUP_DIR = path.join(__dirname, '..', 'storage', 'backups');
const NAMA_PEMUTUS = 'Nobunaga';

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const sqlStr = (value) => (value == null ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`);
const sqlTs = (value) => (value instanceof Date ? `'${value.toISOString().slice(0, 19).replace('T', ' ')}'` : 'NULL');

const catatanUntuk = (info) => `NIK bermasalah: ${info.label}. Perbaiki NIK/tanggal lahir sesuai KTP, lalu ajukan ulang verifikasi.`;

async function main() {
  const pemutus = await prisma.users.findMany({
    where: { name: NAMA_PEMUTUS, role: 'superadmin' },
    select: { id: true, name: true, role: true, bidang_id: true },
  });
  if (pemutus.length !== 1) {
    throw new Error(`Akun superadmin "${NAMA_PEMUTUS}" harus tepat satu, ditemukan ${pemutus.length}`);
  }
  const user = pemutus[0];

  const rows = await prisma.pengurus.findMany({
    where: { status_verifikasi: 'verified', status_jabatan: 'aktif' },
    select: {
      id: true, desa_id: true, pengurusable_type: true, pengurusable_id: true, jabatan: true,
      nama_lengkap: true, nik: true, tanggal_lahir: true,
      catatan_verifikasi: true, verifikator_nama: true, verified_at: true,
    },
  });

  const sasaran = [];
  for (const r of rows) {
    const info = nikErrorInfo(r.nik, r.tanggal_lahir);
    if (info) sasaran.push({ ...r, info });
  }

  const perSebab = sasaran.reduce((acc, s) => ({ ...acc, [s.info.label]: (acc[s.info.label] || 0) + 1 }), {});
  console.log(`\nMode      : ${APPLY ? 'APPLY (menulis ke database)' : 'DRY-RUN (tidak mengubah apa pun)'}`);
  console.log(`Pemutus   : ${user.name} (id ${user.id}, ${user.role})`);
  console.log(`Diperiksa : ${rows.length} pengurus aktif terverifikasi`);
  console.log(`Ditolak   : ${sasaran.length}`, perSebab);
  if (sasaran.length === 0) return;

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const cap = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const csvPath = path.join(BACKUP_DIR, `tolak-verifikasi-nik-${cap}.csv`);
  const sqlPath = path.join(BACKUP_DIR, `tolak-verifikasi-nik-${cap}-revert.sql`);

  const header = 'id,desa_id,tipe,jabatan,nama_lengkap,nik,tanggal_lahir,sebab,verifikator_lama,verified_at_lama';
  fs.writeFileSync(csvPath, `${[header, ...sasaran.map((s) => [
    s.id, s.desa_id, s.pengurusable_type, s.jabatan, s.nama_lengkap, s.nik,
    s.tanggal_lahir ? s.tanggal_lahir.toISOString().slice(0, 10) : '', s.info.label,
    s.verifikator_nama, s.verified_at ? s.verified_at.toISOString() : '',
  ].map(csvCell).join(','))].join('\n')}\n`, 'utf8');

  // Ditulis sebelum baris pertama diubah supaya tetap bisa dikembalikan walau berhenti di tengah.
  const sql = sasaran.map((s) => `UPDATE pengurus SET status_verifikasi = 'verified', catatan_verifikasi = ${sqlStr(s.catatan_verifikasi)}, `
    + `verifikator_nama = ${sqlStr(s.verifikator_nama)}, verified_at = ${sqlTs(s.verified_at)} WHERE id = ${sqlStr(s.id)};`).join('\n');
  fs.writeFileSync(sqlPath, `-- Kembalikan status verifikasi sebelum penolakan otomatis NIK (${cap})\n${sql}\n`, 'utf8');

  console.log(`\nLaporan   : ${csvPath}`);
  console.log(`Pengembali: ${sqlPath}`);

  if (!APPLY) {
    console.log('\nDRY-RUN: database tidak diubah. Periksa CSV, lalu jalankan ulang dengan --apply.');
    return;
  }

  let berhasil = 0;
  for (const s of sasaran) {
    const catatan = catatanUntuk(s.info);
    await prisma.pengurus.update({
      where: { id: s.id },
      data: { status_verifikasi: 'ditolak', catatan_verifikasi: catatan, verifikator_nama: user.name, verified_at: new Date() },
    });
    await logKelembagaanActivity({
      kelembagaanType: s.pengurusable_type,
      kelembagaanId: s.pengurusable_id,
      kelembagaanNama: s.pengurusable_type.toUpperCase(),
      desaId: s.desa_id,
      activityType: ACTIVITY_TYPES.VERIFY_PENGURUS,
      entityType: ENTITY_TYPES.PENGURUS,
      entityId: s.id,
      entityName: `${s.nama_lengkap} (${s.jabatan})`,
      oldValue: { status_verifikasi: 'verified' },
      newValue: { status_verifikasi: 'ditolak', catatan_verifikasi: catatan },
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      bidangId: user.bidang_id,
      userAgent: 'script:tolak-verifikasi-nik-bermasalah',
    });
    berhasil += 1;
    if (berhasil % 200 === 0) console.log(`  ...${berhasil}/${sasaran.length}`);
  }
  console.log(`\nSelesai: ${berhasil} verifikasi pengurus ditolak atas nama ${user.name}.`);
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
