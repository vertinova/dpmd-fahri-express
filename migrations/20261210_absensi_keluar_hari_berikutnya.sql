-- Shift 24 jam petugas keamanan: absen pulang keesokan hari menutup catatan kemarin.
-- jam_keluar bertipe TIME tanpa tanggal, jadi penanda ini yang membedakan
-- "pulang 07.45 hari yang sama" dari "pulang 07.45 besoknya" (24 jam 15 menit).
ALTER TABLE absensi_pegawai ADD COLUMN IF NOT EXISTS keluar_hari_berikutnya BOOLEAN NOT NULL DEFAULT FALSE;
