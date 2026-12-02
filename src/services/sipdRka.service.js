/**
 * Penyimpan & pembaca data RKA dari SIPD Penganggaran.
 * Daftar sub kegiatan dan HTML laporan RKA dikirim ekstensi Chrome; halaman
 * Core Dashboard per bidang membacanya lewat ringkasan/rincian.
 */
const prisma = require('../config/prisma');
const { kueri, jalankan } = require('../config/sqlMentah');
const { uraiRka } = require('../utils/sipdRka');

class GalatSipd extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const POLA_KODE = /^[\d.]{1,40}$/;
const POLA_ANGKA = /^-?\d+(\.\d+)?$/;
const MAKS_HTML = 3000000;
const PER_BATCH = 200;

const bacaTahun = (v) => {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isInteger(n) || n < 2020 || n > 2100) {
    throw new GalatSipd(400, 'Tahun tidak sah');
  }
  return n;
};

const teks = (x) => String(x || '').replace(/\s+/g, ' ').trim().slice(0, 500);

const idPositif = (v, nama, no) => {
  if ((typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && /^\d+$/.test(v))) {
    const n = Number(v);
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  throw new GalatSipd(400, `Item ${no}: ${nama} tidak sah`);
};

const kode = (v, nama, no) => {
  const s = String(v ?? '');
  if (!POLA_KODE.test(s)) throw new GalatSipd(400, `Item ${no}: ${nama} tidak sah`);
  return s;
};

const angka = (v, nama, no) => {
  const s = v === null || v === undefined || v === '' ? '0' : String(v);
  if (!POLA_ANGKA.test(s)) throw new GalatSipd(400, `Item ${no}: ${nama} bukan angka`);
  return s;
};

/** Validasi + normalisasi daftar sub kegiatan (murni, tanpa DB). */
function bacaDaftar(body) {
  const tahun = bacaTahun(body?.tahun);
  const items = body?.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 500) {
    throw new GalatSipd(400, 'items harus berupa array berisi 1–500 sub kegiatan');
  }
  const idGanda = new Set();
  let idSkpd = null;
  const hasil = items.map((it, i) => {
    const no = i + 1;
    if (!it || typeof it !== 'object') throw new GalatSipd(400, `Item ${no}: bentuk tidak sah`);
    const id_sub_bl = idPositif(it.id_sub_bl, 'id_sub_bl', no);
    const id_skpd = idPositif(it.id_skpd, 'id_skpd', no);
    if (idSkpd === null) idSkpd = id_skpd;
    else if (id_skpd !== idSkpd) throw new GalatSipd(400, 'Daftar berisi lebih dari satu SKPD');
    if (idGanda.has(id_sub_bl)) throw new GalatSipd(400, `Item ${no}: id_sub_bl ${id_sub_bl} ganda`);
    idGanda.add(id_sub_bl);
    const diubah = `${it.updated_date || ''} ${it.updated_time || ''}`.trim();
    const oleh = String(it.user_updated || '').trim().slice(0, 255);
    return {
      id_sub_bl,
      id_skpd,
      kode_program: kode(it.kode_program, 'kode_program', no),
      nama_program: teks(it.nama_program),
      kode_giat: kode(it.kode_giat, 'kode_giat', no),
      nama_giat: teks(it.nama_giat),
      kode_sub_giat: kode(it.kode_sub_giat, 'kode_sub_giat', no),
      nama_sub_giat: teks(it.nama_sub_giat),
      pagu: angka(it.pagu, 'pagu', no),
      pagu_sebelum: angka(it.pagu_sebelum, 'pagu_sebelum', no),
      total_rincian: angka(it.total_rincian, 'total_rincian', no),
      diubah_sipd: diubah ? diubah.slice(0, 40) : null,
      diubah_oleh_sipd: oleh || null,
    };
  });
  return { tahun, idSkpd, items: hasil };
}

async function simpanDaftar(body, userId) {
  const { tahun, idSkpd, items } = bacaDaftar(body);
  return prisma.$transaction(async (tx) => {
    for (const it of items) {
      await jalankan(
        `INSERT INTO "sipd_sub_kegiatan"
          ("tahun","id_sub_bl","id_skpd","kode_program","nama_program","kode_giat","nama_giat","kode_sub_giat","nama_sub_giat",
           "pagu","pagu_sebelum","total_rincian","diubah_sipd","diubah_oleh_sipd","disinkron_at","disinkron_oleh")
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP(0),?)
         ON CONFLICT ("tahun","id_sub_bl") DO UPDATE SET
          "id_skpd"=EXCLUDED."id_skpd","kode_program"=EXCLUDED."kode_program","nama_program"=EXCLUDED."nama_program",
          "kode_giat"=EXCLUDED."kode_giat","nama_giat"=EXCLUDED."nama_giat","kode_sub_giat"=EXCLUDED."kode_sub_giat",
          "nama_sub_giat"=EXCLUDED."nama_sub_giat","pagu"=EXCLUDED."pagu","pagu_sebelum"=EXCLUDED."pagu_sebelum",
          "total_rincian"=EXCLUDED."total_rincian","diubah_sipd"=EXCLUDED."diubah_sipd","diubah_oleh_sipd"=EXCLUDED."diubah_oleh_sipd",
          "disinkron_at"=CURRENT_TIMESTAMP(0),"disinkron_oleh"=EXCLUDED."disinkron_oleh"`,
        [tahun, it.id_sub_bl, it.id_skpd, it.kode_program, it.nama_program, it.kode_giat, it.nama_giat,
          it.kode_sub_giat, it.nama_sub_giat, it.pagu, it.pagu_sebelum, it.total_rincian,
          it.diubah_sipd, it.diubah_oleh_sipd, userId],
        tx
      );
    }
    const ids = items.map((it) => it.id_sub_bl);
    const dihapus = await jalankan(
      `DELETE FROM "sipd_sub_kegiatan" WHERE "tahun" = ? AND "id_skpd" = ? AND "id_sub_bl" NOT IN (${ids.map(() => '?').join(', ')})`,
      [tahun, idSkpd, ...ids],
      tx
    );
    return { jumlah: items.length, dihapus };
  }, { timeout: 120000, maxWait: 30000 });
}

async function simpanRka({ tahun: tahunMentah, idSubBl, html }, userId) {
  const tahun = bacaTahun(tahunMentah);
  if (!/^\d+$/.test(String(idSubBl ?? ''))) throw new GalatSipd(400, 'id sub kegiatan tidak sah');
  if (typeof html !== 'string' || !html.trim() || html.length > MAKS_HTML) {
    throw new GalatSipd(400, 'html wajib berupa teks tidak kosong (maks. 3.000.000 karakter)');
  }
  const [baris] = await kueri(
    'SELECT "kode_sub_giat" FROM "sipd_sub_kegiatan" WHERE "tahun" = ? AND "id_sub_bl" = ?',
    [tahun, String(idSubBl)]
  );
  if (!baris) throw new GalatSipd(404, 'Sub kegiatan belum ada; sinkron daftar dulu');

  let hasil;
  try {
    hasil = uraiRka(html);
  } catch (e) {
    throw new GalatSipd(422, 'Format laporan RKA SIPD tidak dikenali: ' + e.message);
  }
  if (hasil.tahun && Number(hasil.tahun) !== tahun) {
    throw new GalatSipd(409, `Laporan SIPD tahun ${hasil.tahun}, sedangkan yang dipilih ${tahun}. Ganti tahun di SIPD lalu ulangi.`);
  }
  if (hasil.kode_sub_giat !== baris.kode_sub_giat) {
    throw new GalatSipd(409, `Laporan SIPD untuk sub kegiatan ${hasil.kode_sub_giat}, sedangkan yang dipilih ${baris.kode_sub_giat}.`);
  }

  const KOLOM = ['tahun', 'id_sub_bl', 'urutan', 'kode_rekening', 'nama_rekening', 'paket', 'keterangan', 'sumber_dana',
    'uraian', 'spesifikasi', 'koefisien_sebelum', 'satuan_sebelum', 'harga_sebelum', 'ppn_sebelum', 'jumlah_sebelum',
    'koefisien', 'satuan', 'harga', 'ppn', 'jumlah', 'selisih'];
  const sebaris = `(${KOLOM.map(() => '?').join(',')})`;
  const nilaiBaris = (r) => [
    tahun, String(idSubBl), r.urutan, r.kode_rekening ?? null, r.nama_rekening ?? null, r.paket ?? null,
    r.keterangan ?? null, r.sumber_dana ?? null, r.uraian ?? '', r.spesifikasi ?? null,
    r.sebelum.koefisien ?? '', r.sebelum.satuan ?? '', r.sebelum.harga ?? 0, r.sebelum.ppn ?? 0, r.sebelum.jumlah ?? 0,
    r.sesudah.koefisien ?? '', r.sesudah.satuan ?? '', r.sesudah.harga ?? 0, r.sesudah.ppn ?? 0, r.sesudah.jumlah ?? 0,
    r.selisih ?? 0,
  ];

  await prisma.$transaction(async (tx) => {
    await jalankan('DELETE FROM "sipd_rka_rinci" WHERE "tahun" = ? AND "id_sub_bl" = ?', [tahun, String(idSubBl)], tx);
    for (let i = 0; i < hasil.rinci.length; i += PER_BATCH) {
      const potong = hasil.rinci.slice(i, i + PER_BATCH);
      await jalankan(
        `INSERT INTO "sipd_rka_rinci" (${KOLOM.map((k) => `"${k}"`).join(',')}) VALUES ${potong.map(() => sebaris).join(',')}`,
        potong.flatMap(nilaiBaris),
        tx
      );
    }
    await jalankan(
      `UPDATE "sipd_sub_kegiatan" SET "rka_total_sebelum" = ?, "rka_total_sesudah" = ?, "rka_cocok" = ?, "rka_disinkron_at" = CURRENT_TIMESTAMP(0)
       WHERE "tahun" = ? AND "id_sub_bl" = ?`,
      [hasil.total.sebelum, hasil.total.sesudah, !!hasil.cocok, tahun, String(idSubBl)],
      tx
    );
  }, { timeout: 120000, maxWait: 30000 });

  return { rinci: hasil.rinci.length, cocok: !!hasil.cocok, total: hasil.total };
}

async function ringkasan(tahunMentah) {
  const tersedia = (await kueri('SELECT DISTINCT "tahun" FROM "sipd_sub_kegiatan" ORDER BY "tahun" DESC')).map((r) => Number(r.tahun));
  const tahun = tahunMentah ? bacaTahun(tahunMentah) : (tersedia[0] ?? new Date().getFullYear());
  const data = await kueri(
    `SELECT t.*,
       COALESCE(t.b_sub, t.b_master, t.b_prog) AS bidang_id,
       CASE WHEN t.b_sub IS NOT NULL THEN 'peta_sub'
            WHEN t.b_master IS NOT NULL THEN 'master_anggaran'
            WHEN t.b_prog IS NOT NULL THEN 'peta_program' END AS sumber_bidang
     FROM (
       SELECT s.*, ps.bidang_id AS b_sub, pp.bidang_id AS b_prog,
         (SELECT MIN(m.bidang_id) FROM "anggaran_master_kegiatan" m WHERE m.kode_sub_kegiatan = s.kode_sub_giat) AS b_master,
         (SELECT COUNT(*) FROM "sipd_rka_rinci" r WHERE r.tahun = s.tahun AND r.id_sub_bl = s.id_sub_bl) AS jumlah_rinci
       FROM "sipd_sub_kegiatan" s
       LEFT JOIN "sipd_peta_bidang" ps ON ps.kode = s.kode_sub_giat
       LEFT JOIN "sipd_peta_bidang" pp ON pp.kode = s.kode_program
       WHERE s.tahun = ?
     ) t ORDER BY t.kode_sub_giat`,
    [tahun]
  );
  data.forEach((d) => { delete d.b_sub; delete d.b_master; delete d.b_prog; });
  return { tahun_tersedia: tersedia, data };
}

const rincian = (tahun, idSubBl) => {
  if (!/^\d+$/.test(String(idSubBl ?? ''))) throw new GalatSipd(400, 'id sub kegiatan tidak sah');
  return kueri(
    'SELECT * FROM "sipd_rka_rinci" WHERE "tahun" = ? AND "id_sub_bl" = ? ORDER BY "urutan"',
    [bacaTahun(tahun), String(idSubBl)]
  );
};

const daftarPeta = () => kueri('SELECT "kode", "bidang_id" FROM "sipd_peta_bidang" ORDER BY "kode"');

async function ubahPeta({ kode, bidang_id }, userId) {
  if (!POLA_KODE.test(String(kode ?? ''))) throw new GalatSipd(400, 'Kode tidak sah');
  if (bidang_id === null || bidang_id === undefined || bidang_id === '') {
    await jalankan('DELETE FROM "sipd_peta_bidang" WHERE "kode" = ?', [kode]);
    return { kode, bidang_id: null };
  }
  if (!/^\d+$/.test(String(bidang_id))) throw new GalatSipd(400, 'Bidang tidak sah');
  const [ada] = await kueri('SELECT "id" FROM "bidangs" WHERE "id" = ?', [String(bidang_id)]);
  if (!ada) throw new GalatSipd(400, 'Bidang tidak ditemukan');
  await jalankan(
    `INSERT INTO "sipd_peta_bidang" ("kode","bidang_id","diubah_oleh") VALUES (?,?,?)
     ON CONFLICT ("kode") DO UPDATE SET "bidang_id" = EXCLUDED."bidang_id", "diubah_oleh" = EXCLUDED."diubah_oleh", "updated_at" = CURRENT_TIMESTAMP(0)`,
    [kode, String(bidang_id), userId]
  );
  return { kode, bidang_id: Number(bidang_id) };
}

module.exports = { bacaDaftar, simpanDaftar, simpanRka, ringkasan, rincian, daftarPeta, ubahPeta, GalatSipd };
