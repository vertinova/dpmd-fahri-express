-- Produk hukum dari form desa tersimpan tanpa created_at/updated_at (kolom tanpa
-- DEFAULT, controller dulu tidak mengisinya): ~7.990 baris per dump 2026-11-26.
-- 1) Pulihkan dari timestamp milidetik di nama berkas (`<nama>_<Date.now()>.pdf`),
--    yaitu waktu unggah sebenarnya.
-- 2) Sisa yang tak cocok pola (per dump: tidak ada) diisi waktu migrasi.
-- 3) Pasang DEFAULT supaya jalur simpan mana pun yang lupa mengisi tidak kosong lagi.
-- Semua nilai disimpan sebagai UTC naif, sama seperti cara Prisma menulis DateTime.
-- PostgreSQL, idempoten (hanya menyentuh baris yang masih NULL).

BEGIN;

UPDATE produk_hukums
SET created_at = to_timestamp(substring(file from '_(\d{13})\.pdf$')::bigint / 1000.0) AT TIME ZONE 'UTC'
WHERE created_at IS NULL
  AND file ~* '_\d{13}\.pdf$';

UPDATE produk_hukums
SET created_at = (now() AT TIME ZONE 'UTC')
WHERE created_at IS NULL;

UPDATE produk_hukums
SET updated_at = created_at
WHERE updated_at IS NULL;

ALTER TABLE produk_hukums ALTER COLUMN created_at SET DEFAULT (now() AT TIME ZONE 'UTC');
ALTER TABLE produk_hukums ALTER COLUMN updated_at SET DEFAULT (now() AT TIME ZONE 'UTC');

COMMIT;
