-- Presensi perangkat desa: surat izin/sakit dan aturan alfa.
-- surat_izin       : jalur berkas surat (foto/PDF) yang diunggah perangkat desa.
-- status_pengajuan : status asli (izin/sakit) untuk hari yang dicatat ALFA karena
--                    lebih dari 2 hari kerja berturut-turut tanpa surat; dipakai untuk
--                    memulihkan status saat surat diunggah belakangan. Idempoten.

ALTER TABLE "absensi_pegawai" ADD COLUMN IF NOT EXISTS "surat_izin" CITEXT;
ALTER TABLE "absensi_pegawai" ADD COLUMN IF NOT EXISTS "status_pengajuan" CITEXT;
