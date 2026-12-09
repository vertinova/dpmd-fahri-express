'use strict';
/**
 * Tolak verifikasi pengurus aktif yang belum menautkan produk hukum (SK
 * pengangkatan). Bila NIK-nya juga bermasalah, catatannya memuat kedua alasan.
 *
 * Jalankan:
 *   node scripts/tolak-verifikasi-pengurus-tanpa-sk.js           # dry-run (default)
 *   node scripts/tolak-verifikasi-pengurus-tanpa-sk.js --apply   # menulis ke database
 *
 * Sasaran: status_jabatan 'aktif', produk_hukum_id kosong, status verifikasi
 * belum 'ditolak'. Dicatat atas nama superadmin "Nobunaga" ("Nobunaga menolak
 * verifikasi pengurus ..."). Desa menautkan SK lalu memakai "Ajukan Ulang".
 *
 * Laporan CSV dan SQL pengembali status ditulis ke storage/backups/ sebelum
 * baris pertama diubah. Log yang sudah tercatat tidak ikut dikembalikan.
 */

const fs = require('fs');
const path = require('path');
const { prisma } = require('../src/controllers/kelembagaan/base.controller');
const { getPemutus, catatanTolakPengurus, logTolakPengurus } = require('../src/services/penolakanOtomatis.service');

const APPLY = process.argv.includes('--apply');
const BACKUP_DIR = path.join(__dirname, '..', 'storage', 'backups');

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const sqlStr = (value) => (value == null ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`);
const sqlTs = (value) => (value instanceof Date ? `'${value.toISOString().slice(0, 19).replace('T', ' ')}'` : 'NULL');

async function main() {
  const user = await getPemutus();
  const sasaran = await prisma.pengurus.findMany({
    where: { status_jabatan: 'aktif', produk_hukum_id: null, status_verifikasi: { not: 'ditolak' } },
    select: {
      id: true, desa_id: true, pengurusable_type: true, pengurusable_id: true, jabatan: true,
      nama_lengkap: true, nik: true, tanggal_lahir: true, produk_hukum_id: true,
      status_verifikasi: true, catatan_verifikasi: true, verifikator_nama: true, verified_at: true,
    },
  });
  sasaran.forEach((p) => { p.catatanBaru = catatanTolakPengurus(p); });

  const perTipe = sasaran.reduce((acc, p) => {
    const key = `${p.pengurusable_type} (${p.status_verifikasi})`;
    return { ...acc, [key]: (acc[key] || 0) + 1 };
  }, {});
  const jugaNik = sasaran.filter((p) => p.catatanBaru.includes('NIK bermasalah')).length;
  console.log(`\nMode      : ${APPLY ? 'APPLY (menulis ke database)' : 'DRY-RUN (tidak mengubah apa pun)'}`);
  console.log(`Pemutus   : ${user.name} (id ${user.id}, ${user.role})`);
  console.log(`Ditolak   : ${sasaran.length} (juga NIK bermasalah: ${jugaNik})`, perTipe);
  if (sasaran.length === 0) return;

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const cap = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const csvPath = path.join(BACKUP_DIR, `tolak-verifikasi-pengurus-tanpa-sk-${cap}.csv`);
  const sqlPath = path.join(BACKUP_DIR, `tolak-verifikasi-pengurus-tanpa-sk-${cap}-revert.sql`);

  const header = 'id,desa_id,tipe,jabatan,nama_lengkap,nik,status_lama,catatan_baru';
  fs.writeFileSync(csvPath, `${[header, ...sasaran.map((p) => [
    p.id, p.desa_id, p.pengurusable_type, p.jabatan, p.nama_lengkap, p.nik, p.status_verifikasi, p.catatanBaru,
  ].map(csvCell).join(','))].join('\n')}\n`, 'utf8');

  // Ditulis sebelum baris pertama diubah supaya tetap bisa dikembalikan walau berhenti di tengah.
  const sql = sasaran.map((p) => `UPDATE pengurus SET status_verifikasi = ${sqlStr(p.status_verifikasi)}, `
    + `catatan_verifikasi = ${sqlStr(p.catatan_verifikasi)}, verifikator_nama = ${sqlStr(p.verifikator_nama)}, `
    + `verified_at = ${sqlTs(p.verified_at)} WHERE id = ${sqlStr(p.id)};`).join('\n');
  fs.writeFileSync(sqlPath, `-- Kembalikan status verifikasi pengurus sebelum penolakan otomatis tanpa SK (${cap})\n${sql}\n`, 'utf8');

  console.log(`\nLaporan   : ${csvPath}`);
  console.log(`Pengembali: ${sqlPath}`);

  if (!APPLY) {
    console.log('\nDRY-RUN: database tidak diubah. Periksa CSV, lalu jalankan ulang dengan --apply.');
    return;
  }

  let berhasil = 0;
  for (const p of sasaran) {
    await prisma.pengurus.update({
      where: { id: p.id },
      data: { status_verifikasi: 'ditolak', catatan_verifikasi: p.catatanBaru, verifikator_nama: user.name, verified_at: new Date() },
    });
    await logTolakPengurus(p, p.status_verifikasi, p.catatanBaru, user, 'script:tolak-verifikasi-pengurus-tanpa-sk');
    berhasil += 1;
    if (berhasil % 1000 === 0) console.log(`  ...${berhasil}/${sasaran.length}`);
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
