/**
 * Akses BACA-SAJA langsung ke database ASTA DESA.
 *
 * MENGAPA ADA. Database ASTA DESA (PostgreSQL, CT 104) berada di server yang
 * sama dengan backend ini. API-nya hanya menyediakan daftar berpaginasi OFFSET:
 * menyusuri 1,09 juta keluarga dan 2,56 juta anggota lewat API berbiaya
 * kuadratik (tiap halaman memindai ulang semua baris sebelumnya). Diukur
 * 21 Nov 2026: satu siklus penyusuran 6–8 jam, ratusan halaman gagal, dan
 * server ASTA DESA ikut jenuh. Lewat SQL, agregat demografi lengkap selesai
 * ±15 detik dan satu batch keyset 5.000 keluarga ±90 ms di posisi mana pun.
 *
 * BATASNYA ADA DI DATABASE, BUKAN DI SINI. Role `dpmd_baca` dibuat dengan
 * transaksi wajib read-only, statement_timeout 180 dtk, batas 4 koneksi, dan
 * hak SELECT PER KOLOM: NIK, nomor KK, telepon, alamat, dan koordinat tidak
 * bisa dibaca sama sekali. pg_hba hanya mengizinkannya dari CT 100.
 *
 * Bila ASTADESA_DB_URL kosong, `aktif()` false dan seluruh fitur kembali ke
 * penyusuran API seperti sebelumnya.
 */

const { Pool } = require('pg');

const URL_DB = process.env.ASTADESA_DB_URL || '';
// Baris per batch keyset. Tiap batch diolah sinkron di event loop; 2.000 baris
// x ±85 kolom menjaga satu jeda di bawah ±100 ms.
const BATCH = 2000;

let kolam = null;

const aktif = () => Boolean(URL_DB);

const pool = () => {
  if (!kolam) {
    kolam = new Pool({
      connectionString: URL_DB,
      max: 3,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      application_name: 'dpmd-core-dashboard'
    });
    // Koneksi idle yang putus (DB restart) tidak boleh menjatuhkan proses.
    kolam.on('error', (err) => console.error('[asta-desa-db] koneksi idle galat:', err.message));
  }
  return kolam;
};

const kueri = (sql, params) => pool().query(sql, params);

// ── Cache: sajikan yang ada, perbarui di latar ───────────────────────────────
const simpanan = new Map(); // kunci -> { nilai, pada }
const berjalan = new Map(); // kunci -> Promise

/**
 * Nilai terakhir untuk `kunci`, TANPA PERNAH MENUNGGU perhitungan baru.
 *
 * Perhitungan penuh bisa memakan puluhan detik, sedangkan frontend menyerah
 * di detik ke-30. Jadi: yang sudah ada langsung dijawab (pembaruan berjalan di
 * latar bila lewat `ttlMs` atau `force`), dan yang belum ada menjawab null —
 * pemanggil jatuh ke sumber lama sampai perhitungan pertama selesai.
 */
const ambilAtauMulai = (kunci, ttlMs, hitung, { force = false } = {}) => {
  const ada = simpanan.get(kunci);
  const segar = ada && Date.now() - ada.pada < ttlMs;
  if ((force || !segar) && !berjalan.has(kunci)) {
    const mulai = Date.now();
    const p = Promise.resolve()
      .then(hitung)
      .then((nilai) => {
        simpanan.set(kunci, { nilai, pada: Date.now() });
        console.log(`[asta-desa-db] ${kunci} disusun dalam ${Math.round((Date.now() - mulai) / 1000)} dtk`);
        return nilai;
      })
      .catch((err) => {
        console.error(`[asta-desa-db] ${kunci} gagal:`, err.message);
        return null;
      })
      .finally(() => berjalan.delete(kunci));
    berjalan.set(kunci, p);
  }
  return ada ? { nilai: ada.nilai, pada: ada.pada, basi: !segar } : null;
};

/** Tunggu perhitungan `kunci` yang sedang berjalan (dipakai pemanasan). */
const tungguBerjalan = (kunci) => berjalan.get(kunci) || Promise.resolve(null);

// ── Kolom ────────────────────────────────────────────────────────────────────

let kolomSensus = null;

/**
 * Kolom `sensuses` yang boleh dibaca role ini, dibaca dari hak aksesnya
 * sendiri. Dengan begitu daftar kolom tidak pernah dikodekan di dua tempat:
 * mencabut satu kolom di database cukup untuk menghilangkannya di sini.
 */
const daftarKolomSensus = async () => {
  if (kolomSensus) return kolomSensus;
  const r = await kueri(
    `select column_name from information_schema.column_privileges
      where grantee = current_user and table_schema = 'public' and table_name = 'sensuses' and privilege_type = 'SELECT'`
  );
  kolomSensus = new Set(r.rows.map((x) => x.column_name));
  return kolomSensus;
};

const kutip = (nama) => `"${String(nama).replace(/"/g, '""')}"`;

// ── Kueri ────────────────────────────────────────────────────────────────────

/**
 * Agregat anggota keluarga per desa dalam SATU pemindaian (GROUPING SETS).
 *
 * Aturan seragamnya sama dengan penyusuran API (lihat bacaAnggota/usiaDari di
 * controller): wilayah = trim(kecamatan/desa) keluarga induk, usia dari
 * tanggal_lahir dalam tahun 365,25 hari. Jenis kelamin dikirim mentah dan
 * diseragamkan di JS supaya aturannya tetap satu.
 */
const agregatAnggota = async () => {
  const r = await kueri(`
    with a as (
      select coalesce(nullif(trim(s.kecamatan), ''), 'Tidak diketahui') kec,
             coalesce(nullif(trim(s.desa), ''), 'Tidak diketahui') desa,
             trim(coalesce(a.jenis_kelamin, '')) jk,
             floor((extract(epoch from now())
                    - extract(epoch from (a.tanggal_lahir::timestamp at time zone 'UTC'))) / 31557600)::int usia,
             nullif(trim(a.pendidikan_terakhir), '') pend,
             nullif(trim(a.hubungan_kk), '') hub,
             nullif(trim(a.disabilitas), '') dis
        from sensus_anggotas a
        join sensuses s on s.id = a.sensus_id and s.deleted_at is null
    )
    select kec, desa, jk, usia, pend, hub, dis,
           grouping(jk) gj, grouping(pend) gp, grouping(hub) gh, grouping(dis) gd,
           count(*)::int n
      from a
     group by grouping sets ((kec, desa, jk, usia), (kec, desa, pend), (kec, desa, hub), (kec, desa, dis))`);
  return r.rows;
};

/**
 * Seluruh keluarga, batch demi batch lewat keyset (`id > terakhir`), bukan
 * OFFSET — biayanya linear. `olah(rows)` dipanggil per batch.
 */
const susuriKeluarga = async (olah) => {
  const kolom = Array.from(await daftarKolomSensus());
  const daftar = kolom.map(kutip).join(', ');
  let terakhir = 0;
  let jumlah = 0;
  for (;;) {
    const r = await kueri(
      `select ${daftar} from sensuses where deleted_at is null and id > $1 order by id limit ${BATCH}`,
      [terakhir]
    );
    if (!r.rows.length) break;
    olah(r.rows);
    jumlah += r.rows.length;
    terakhir = r.rows[r.rows.length - 1].id;
    if (r.rows.length < BATCH) break;
    // Beri giliran ke permintaan lain di antara batch.
    await new Promise((res) => setImmediate(res));
  }
  return jumlah;
};

// Ekspresi yang SAMA PERSIS dengan indeks `sensuses_wilayah_desa_index` milik
// ASTA DESA, supaya pencarian per desa memakai indeks itu, bukan memindai
// seluruh tabel. Pencocokan pastinya tetap lower(trim(...)) di bawahnya.
const EKS_KEC = (x) =>
  `lower(regexp_replace(regexp_replace((coalesce(${x}, ''))::text, '^\\s*(kec\\.|kecamatan\\s)\\s*', '', 'i'), '[^a-zA-Z0-9]', '', 'g'))`;
const EKS_DESA = (x) =>
  `lower(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace((coalesce(${x}, ''))::text, '^\\s*(ds\\.|desa\\s|kel\\.|kelurahan\\s)\\s*', '', 'i'), '\\s+satu\\s*$', 'i', 'i'), '\\s+dua\\s*$', 'ii', 'i'), '\\s*1\\s*$', 'i', 'i'), '\\s*2\\s*$', 'ii', 'i'), '[^a-zA-Z0-9]', '', 'g'))`;
const SARING_DESA = (alias, kec = '$1', desa = '$2') =>
  `${EKS_KEC(`${alias}.kecamatan`)} = ${EKS_KEC(`${kec}::varchar`)}
   and ${EKS_DESA(`${alias}.desa`)} = ${EKS_DESA(`${desa}::varchar`)}
   and lower(trim(${alias}.kecamatan)) = lower(trim(${kec})) and lower(trim(${alias}.desa)) = lower(trim(${desa}))
   and ${alias}.deleted_at is null`;

/** Anggota keluarga satu desa (untuk daftar nama). Tanpa NIK/alamat. */
const anggotaDesa = async (kecamatan, desa) => {
  const r = await kueri(
    `select a.nama, a.hubungan_kk, a.jenis_kelamin, a.tanggal_lahir::text tanggal_lahir,
            a.pendidikan_terakhir, a.disabilitas, a.sensus_id::text sensus_id, s.kk_nama
       from sensuses s
       join sensus_anggotas a on a.sensus_id = s.id
      where ${SARING_DESA('s')}`,
    [kecamatan, desa]
  );
  return r.rows;
};

/**
 * Keluarga satu desa, opsional beserta satu kolom kategori (`kolom` harus
 * sudah divalidasi pemanggil dan ada di `daftarKolomSensus`).
 */
const keluargaDesa = async (kecamatan, desa, kolom = null) => {
  const ekstra = kolom ? `, s.${kutip(kolom)} nilai` : '';
  const r = await kueri(
    `select s.id::text id, s.kk_nama${ekstra} from sensuses s where ${SARING_DESA('s')}`,
    [kecamatan, desa]
  );
  return r.rows;
};

/**
 * Satu halaman keluarga milik satu desa, untuk daftar berbintang operator desa.
 * `ejaan` = [[kecamatan, desa], …] seperti tertulis di ASTA DESA. NIK-nya dari
 * view `dpmd_nik_samar` (docs/astadesa-view-nik-samar.sql): nomor utuh tidak
 * pernah keluar dari database ASTA DESA. Tanpa view itu, `nik` berisi null.
 */
const halamanKeluargaDesa = async (ejaan, batas, lewati) => {
  const kolom = await daftarKolomSensus();
  const opsional = ['tanggal_pendataan', 'status']
    .map((k) => (kolom.has(k) ? `s.${k}::text ${k}` : `null ${k}`))
    .join(', ');
  // has_table_privilege galat bila view-nya tidak ada; to_regclass menjawab null.
  const ada = await kueri(
    `select coalesce(has_table_privilege(to_regclass('public.dpmd_nik_samar'), 'select'), false) boleh`
  );
  const nik = ada.rows[0].boleh;
  const saring = ejaan.map((_, i) => `(${SARING_DESA('s', `$${2 * i + 1}`, `$${2 * i + 2}`)})`).join(' or ');
  const n = ejaan.length * 2;
  const r = await kueri(
    `select s.kk_nama, ${nik ? 'v.nik' : 'null nik'}, ${opsional}
       from sensuses s ${nik ? 'left join dpmd_nik_samar v on v.id = s.id' : ''}
      where ${saring}
      order by s.id desc limit $${n + 1} offset $${n + 2}`,
    [...ejaan.flat(), batas, lewati]
  );
  return r.rows;
};

/**
 * Rekap per desa untuk WhatsApp AI: jumlah keluarga & jiwa, ditambah pendataan
 * 7 hari terakhir, tanggal terakhir, dan sebaran status bila kolomnya boleh
 * dibaca role ini. Hanya angka — tanpa nama, NIK, atau alamat.
 */
const rekapWilayah = async () => {
  const kolom = await daftarKolomSensus();
  const tgl = kolom.has('tanggal_pendataan');
  const status = kolom.has('status');
  const wil = `coalesce(nullif(trim(s.kecamatan), ''), 'Tidak diketahui') kec,
               coalesce(nullif(trim(s.desa), ''), 'Tidak diketahui') desa`;
  const [kk, jiwa, st] = await Promise.all([
    kueri(`select ${wil}, count(*)::int keluarga
             ${tgl ? `, count(*) filter (where s.tanggal_pendataan >= current_date - 6)::int pekan, max(s.tanggal_pendataan)::text terakhir` : ''}
             from sensuses s where s.deleted_at is null group by 1, 2`),
    kueri(`select ${wil}, count(*)::int jiwa
             from sensus_anggotas a join sensuses s on s.id = a.sensus_id and s.deleted_at is null group by 1, 2`),
    status
      ? kueri(`select ${wil}, coalesce(nullif(trim(s.status), ''), '-') status, count(*)::int n
                 from sensuses s where s.deleted_at is null group by 1, 2, 3`)
      : { rows: [] },
  ]);
  const peta = new Map();
  const ambil = (r) => {
    const k = `${r.kec}\u0000${r.desa}`;
    if (!peta.has(k)) peta.set(k, { kecamatan: r.kec, desa: r.desa, keluarga: 0, jiwa: 0, pekan: null, terakhir: null, status: {} });
    return peta.get(k);
  };
  kk.rows.forEach((r) => Object.assign(ambil(r), { keluarga: r.keluarga, pekan: r.pekan ?? null, terakhir: r.terakhir ?? null }));
  jiwa.rows.forEach((r) => { ambil(r).jiwa = r.jiwa; });
  st.rows.forEach((r) => { ambil(r).status[r.status] = r.n; });
  return [...peta.values()];
};

/** Kuesioner baru dalam N menit terakhir: tanda aplikasi sedang dipakai & menyimpan. */
const kuesionerBaru = async (menit = 15) => {
  const r = await kueri(`select count(*)::int n from sensuses where created_at > (now() at time zone 'UTC') - make_interval(mins => $1)`, [menit]);
  return r.rows[0].n;
};

/**
 * Angka pendataan per petugas di satu desa untuk WhatsApp AI (tanpa nama KK).
 * `kecamatan`/`desa` harus ejaan mentah ASTA DESA (dari rekapWilayah). `nama` kosong = gabungan desa.
 */
const petugasDesa = async (kecamatan, desa, nama = '') => {
  const pola = `%${String(nama).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const r = await kueri(`
    with s as (select s.id, s.user_id, s.status, s.updated_at from sensuses s where ${SARING_DESA('s')})
    select ${nama ? 'u.name nama' : 'null nama'}, count(*)::int total,
           count(*) filter (where s.status = 'pending_desa')::int menunggu,
           count(*) filter (where s.status = 'perlu_revisi')::int revisi,
           count(*) filter (where s.status = 'verified')::int terverifikasi,
           count(*) filter (where not exists (select 1 from media m where m.model_type = $3 and m.model_id = s.id and m.collection_name = 'foto_rumah'))::int tanpa_foto,
           to_char((max(s.updated_at) at time zone 'UTC') at time zone 'Asia/Jakarta', 'DD/MM HH24.MI') terakhir
           ${nama ? `, (select count(*)::int from sensus_drafts d where d.user_id = u.id) draf,
           (select to_char((max(d.updated_at) at time zone 'UTC') at time zone 'Asia/Jakarta', 'DD/MM HH24.MI') from sensus_drafts d where d.user_id = u.id) draf_terakhir` : ''}
      from s ${nama ? `join users u on u.id = s.user_id where u.name ilike $4 or u.username ilike $4 group by u.id, u.name order by max(s.updated_at) desc limit 3` : ''}`,
    nama ? [kecamatan, desa, 'App\\Models\\Sensus', pola] : [kecamatan, desa, 'App\\Models\\Sensus']);
  return r.rows;
};

module.exports = {
  rekapWilayah,
  aktif,
  ambilAtauMulai,
  tungguBerjalan,
  daftarKolomSensus,
  agregatAnggota,
  susuriKeluarga,
  anggotaDesa,
  keluargaDesa,
  halamanKeluargaDesa,
  kuesionerBaru,
  petugasDesa
};
