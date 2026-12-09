-- LHKP perangkat desa dikirim & diperiksa PER HARI (bukan per bulan): status pindah ke tiap kegiatan;
-- satu "hari" = semua kegiatan seorang perangkat pada tanggal itu.
-- Kolom status/dikirim_at/catatan/diputus_oleh/diputus_at di lhkp_perangkat tidak dipakai lagi sejak ini
-- (dibiarkan, tidak di-drop); lhkp_perangkat tetap wadah bulanan + diteruskan_at (kirim ke DPMD).
-- Idempoten: isi balik dari laporan bulanan hanya terjadi sekali, saat kolom baru dibuat.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'lhkp_perangkat_kegiatan' AND column_name = 'status'
  ) THEN
    ALTER TABLE "lhkp_perangkat_kegiatan"
      ADD COLUMN "status" VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'dikirim', 'disetujui', 'ditolak')),
      ADD COLUMN "dikirim_at" TIMESTAMP(0) NULL,
      ADD COLUMN "catatan" TEXT NULL,
      ADD COLUMN "diputus_oleh" BIGINT NULL REFERENCES "users"("id") ON DELETE SET NULL,
      ADD COLUMN "diputus_at" TIMESTAMP(0) NULL;

    UPDATE "lhkp_perangkat_kegiatan" k
    SET "status" = l."status", "dikirim_at" = l."dikirim_at", "catatan" = l."catatan",
        "diputus_oleh" = l."diputus_oleh", "diputus_at" = l."diputus_at"
    FROM "lhkp_perangkat" l
    WHERE l."id" = k."lhkp_id" AND l."status" <> 'draft';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "lhkp_perangkat_kegiatan_status_index" ON "lhkp_perangkat_kegiatan"("lhkp_id", "status");
