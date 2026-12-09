-- Migration: Role "sekda" (Sekretaris Daerah) + akun awalnya
-- Date: 2026-12-09
-- Description: Mendaftarkan role 'sekda' di tabel master roles dan membuat akun sekda.
--
--              LINGKUP AKSES. Sekda hanya MELIHAT seluruh Core Dashboard dan Kamera
--              Publik. Penulisan ditolak global di middlewares/auth.js (kode
--              HANYA_LIHAT) kecuali jalur baca berbasis POST (Gema tanya, ekspor ZIP
--              kerja sama desa) dan rute akun sendiri. Daftar peran baca di
--              config/peranDpmd.js (PERAN_PELIHAT_CORE).
--
--              TANPA 2FA (keputusan user 9 Des 2026): wajib2fa('sekda') selalu false.
--
-- Idempotent: ON CONFLICT -> aman dijalankan berulang. Sandi akun yang sudah ada
--             TIDAK ditimpa. Hash di bawah adalah bcrypt; sandi polos tidak disimpan.

INSERT INTO "roles" ("name", "label", "color", "description", "category", "is_system", "needs_entity", "created_at", "updated_at")
VALUES (
  'sekda',
  'Sekretaris Daerah',
  'amber',
  'Pimpinan daerah - melihat Core Dashboard & Kamera Publik (tanpa hak ubah)',
  'external',
  false,
  false,
  CURRENT_TIMESTAMP(0),
  CURRENT_TIMESTAMP(0)
)
ON CONFLICT ("name") DO UPDATE SET
  "label"       = EXCLUDED."label",
  "color"       = EXCLUDED."color",
  "description" = EXCLUDED."description",
  "category"    = EXCLUDED."category",
  "updated_at"  = CURRENT_TIMESTAMP(0);

INSERT INTO "users" ("name", "email", "password", "role", "is_active", "created_at", "updated_at")
VALUES (
  'Sekretaris Daerah',
  'sekda@gmail.com',
  '$2b$10$6a4XILCq2hPNbxI6fyJU.OgfgwO.EMvJsToDnu/yVZAt8UvfvlM.G',
  'sekda',
  true,
  CURRENT_TIMESTAMP(0),
  CURRENT_TIMESTAMP(0)
)
ON CONFLICT ("email") DO UPDATE SET
  "role"       = EXCLUDED."role",
  "is_active"  = EXCLUDED."is_active",
  "updated_at" = CURRENT_TIMESTAMP(0);
