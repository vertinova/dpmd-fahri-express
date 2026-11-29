-- Program/menu akun DPMD yang diminta reset (tiap program punya akun sendiri).
ALTER TABLE "wa_ai_permintaan" ADD COLUMN IF NOT EXISTS "program" VARCHAR(30) NULL;
