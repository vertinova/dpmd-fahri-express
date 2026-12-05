-- Modul Kamera Publik (superadmin): katalog kamera lalu lintas publik. PostgreSQL.
DO $$ BEGIN
  CREATE TYPE kamera_publik_protokol AS ENUM ('iframe', 'hls', 'mjpeg', 'image');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS kamera_publik (
    id BIGSERIAL PRIMARY KEY,
    nama TEXT NOT NULL,
    provinsi TEXT NOT NULL,
    kota TEXT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    protokol kamera_publik_protokol NOT NULL,
    url TEXT NOT NULL,
    sumber_nama TEXT NOT NULL,
    sumber_url TEXT NULL,
    aktif BOOLEAN NOT NULL DEFAULT true,
    created_by BIGINT NULL,
    created_at TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP(0) NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_kamera_publik_wilayah ON kamera_publik (provinsi, kota);
