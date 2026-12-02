/**
 * ASTA DESA Service
 *
 * Jembatan ke API super admin ASTA DESA (https://astadesa.rmlabs.id) untuk
 * halaman Core Dashboard "Asta Desa".
 *
 * MENGAPA LEWAT BACKEND, BUKAN LANGSUNG DARI BROWSER. API itu menuntut token
 * Sanctum milik akun ber-role `super_admin`. Token seperti itu tidak boleh
 * pernah sampai ke browser: siapa pun yang membuka DevTools akan memegang akses
 * baca SELURUH data sensus ASTA DESA, jauh melampaui apa yang halaman ini
 * tampilkan. Kredensialnya tinggal di .env server, tokennya tinggal di memori
 * proses ini, dan frontend hanya bicara dengan endpoint kita sendiri yang sudah
 * dilindungi JWT + peran internal DPMD.
 *
 * Pola cache-nya mengikuti sipanda.service.js: cache memori per-kunci dengan
 * TTL, plus penggabungan permintaan bersamaan (inflight) supaya lima pengunjung
 * yang membuka halaman pada detik yang sama tidak menjadi lima panggilan ke
 * server ASTA DESA.
 *
 * Seluruh endpoint di sana read-only; tidak ada operasi tulis di file ini.
 */

const axios = require('axios');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const BASE_URL = (process.env.ASTADESA_BASE_URL || 'https://astadesa.rmlabs.id/api/v1').replace(/\/+$/, '');
const IDENTITY = process.env.ASTADESA_IDENTITY || process.env.ASTADESA_EMAIL || '';
const PASSWORD = process.env.ASTADESA_PASSWORD || '';
// Token boleh dipasang langsung bila di server tidak ingin menyimpan password.
// Kalau ada, login dilewati sama sekali.
const STATIC_TOKEN = process.env.ASTADESA_TOKEN || '';

const TIMEOUT_MS = Number(process.env.ASTADESA_TIMEOUT_MS || 20000);
const TTL_MS = Number(process.env.ASTADESA_TTL_MS || 10 * 60 * 1000);
// Batas per_page di sisi ASTA DESA memang 200; nilai di atas itu diturunkan
// server mereka, jadi tidak ada gunanya meminta lebih.
const MAX_PER_PAGE = 200;
// Pagar pengaman saat menyusuri seluruh halaman. Tabel `sensuses` di sana
// berisi ribuan baris; tanpa batas, satu permintaan bisa menahan proses ini
// selama puluhan detik dan menghabiskan memori.
//
// Dinaikkan dari 20.000 setelah pendataan melampaui 80 ribu keluarga (±330 ribu
// anggota): pagar lama membuat setiap angka di halaman berasal dari seperempat
// data. Memori tidak lagi menjadi alasan membatasi karena baris kini DIRINGKAS
// atau langsung DIAGREGASI saat disusuri (lihat `profil` di ambilSemua).
const MAX_ROWS_DEFAULT = Number(process.env.ASTADESA_MAX_ROWS || 600000);

// ── Sopan santun terhadap ASTA DESA ──────────────────────────────────────────
// Surat tim ASTA DESA 2 Des 2026: penyusuran penuh terus-menerus (±41 ribu
// permintaan/hari, halaman OFFSET sedalam page=4945) menjenuhkan disk mereka
// dan membuat ASTA DESA 502/504 ±35 menit. Aturan di bawah memenuhi permintaan
// mereka: satu permintaan dalam satu waktu, mundur 1-2-4-8 menit saat 5xx atau
// time-out, penyusuran penuh hanya 00.00–05.00 WIB, dan di luar itu hanya
// baris baru yang disusul (lihat `susulKepala`).
//
// Jeda mundur berturut-turut setelah 5xx/time-out/429. Setelah yang terakhir
// pun gagal, penyusuran menyerah dan data lama tetap disajikan.
const JEDA_MUNDUR_MENIT = [1, 2, 4, 8];
// Setelah menyerah karena ASTA DESA tidak sehat, tunggu ini sebelum mulai lagi.
const ISTIRAHAT_MS = 30 * 60 * 1000;
const istirahat = new Map(); // kunci -> waktu boleh mulai lagi
// Jalur yang ribuan halaman: disusuri penuh hanya di jendela malam (WIB), dan
// paling sering sekali per PENUH_TIAP_MS. Jalur kecil (/users, ±25 halaman)
// tetap seperti biasa.
const SUSURAN_BESAR = new Set(['/sensuses', '/sensus-anggotas']);
const JAM_PENUH_MULAI = 0;
const JAM_PENUH_SELESAI = 5;
const PENUH_TIAP_MS = 20 * 60 * 60 * 1000;
// Batas halaman satu penyusulan kepala (5.000 baris baru). Bila tersentuh,
// sisanya menunggu penyusuran penuh malam berikutnya.
const KEPALA_MAKS_HALAMAN = 25;
// Potret hasil penyusulan ditulis ke disk paling sering sekali per ini.
const TULIS_KEPALA_MS = 3 * 60 * 60 * 1000;
const potretKepalaPada = new Map(); // kunci -> kapan terakhir ditulis
// Umur hasil penyusuran penuh. Lebih panjang dari cache per-halaman karena satu
// penyusuran berarti ratusan permintaan ke ASTA DESA; rincian per kecamatan dan
// demografi tidak berubah berarti dalam setengah jam. Selama umur ini lewat,
// hasil lama TETAP disajikan sambil penyusuran baru berjalan di latar.
const TTL_SUSUR_MS = Number(process.env.ASTADESA_TTL_SUSUR_MS || 30 * 60 * 1000);

/** Galat yang membawa status HTTP supaya controller bisa meneruskannya apa adanya. */
class AstaDesaError extends Error {
  constructor(message, status = 502, detail = null) {
    super(message);
    this.name = 'AstaDesaError';
    this.status = status;
    this.detail = detail;
  }
}

const terkonfigurasi = () => Boolean(STATIC_TOKEN || (IDENTITY && PASSWORD));

// ── Token ────────────────────────────────────────────────────────────────────
let tokenCache = STATIC_TOKEN || null;
let loginInflight = null;

const login = async () => {
  if (STATIC_TOKEN) return STATIC_TOKEN;
  if (!IDENTITY || !PASSWORD) {
    throw new AstaDesaError(
      'Integrasi ASTA DESA belum dikonfigurasi. Isi ASTADESA_IDENTITY dan ASTADESA_PASSWORD (atau ASTADESA_TOKEN) di .env server.',
      503
    );
  }
  if (loginInflight) return loginInflight;

  loginInflight = axios
    .post(
      `${BASE_URL}/login`,
      // Field-nya `identity` (bisa email/username), BUKAN `email` seperti tertulis
      // di dokumen API mereka — server membalas 422 "identity field is required"
      // bila dikirim sebagai `email`. Keduanya dikirim agar tetap jalan bila
      // suatu saat mereka menyeragamkannya.
      { identity: IDENTITY, email: IDENTITY, password: PASSWORD },
      { timeout: TIMEOUT_MS, headers: { Accept: 'application/json' } }
    )
    .then((res) => {
      const body = res.data || {};
      const token =
        body.token ||
        body.access_token ||
        body?.data?.token ||
        body?.data?.access_token ||
        body?.data?.plain_text_token;
      if (!token) {
        throw new AstaDesaError('Login ASTA DESA berhasil tetapi token tidak ditemukan pada respons.', 502);
      }
      tokenCache = token;
      loginInflight = null;
      return token;
    })
    .catch((err) => {
      loginInflight = null;
      if (err instanceof AstaDesaError) throw err;
      const status = err.response?.status;
      if (status === 401 || status === 422) {
        throw new AstaDesaError('Kredensial ASTA DESA ditolak. Periksa ASTADESA_IDENTITY dan ASTADESA_PASSWORD.', 502);
      }
      throw new AstaDesaError(`Login ASTA DESA gagal: ${err.message}`, 502);
    });

  return loginInflight;
};

const ambilToken = async () => tokenCache || login();

/**
 * GET ke ASTA DESA dengan token. Sekali 401, token dibuang lalu dicoba ulang —
 * token Sanctum bisa dicabut atau kedaluwarsa kapan saja, dan tanpa percobaan
 * ulang ini halaman akan gagal sampai proses backend di-restart.
 */
const requestBertoken = async (jalurPenuh, params = {}, sudahUlang = false) => {
  const token = await ambilToken();
  try {
    const res = await axios.get(`${BASE_URL}${jalurPenuh}`, {
      params,
      timeout: TIMEOUT_MS,
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }
    });
    return res.data;
  } catch (err) {
    const status = err.response?.status;

    if (status === 401 && !sudahUlang && !STATIC_TOKEN) {
      tokenCache = null;
      return requestBertoken(jalurPenuh, params, true);
    }
    if (status === 401) {
      throw new AstaDesaError('Token ASTA DESA tidak diterima (401). Kredensial di .env perlu diperbarui.', 502);
    }
    if (status === 403) {
      throw new AstaDesaError('Akun ASTA DESA yang dipakai bukan super_admin, sehingga endpoint admin ditolak.', 502);
    }
    if (status === 404) {
      throw new AstaDesaError(`Endpoint ASTA DESA tidak ditemukan: ${jalurPenuh}`, 404);
    }
    if (status === 429) throw galatDibatasi(err);
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
      throw new AstaDesaError('Server ASTA DESA tidak merespons dalam batas waktu.', 504);
    }
    throw new AstaDesaError(`Permintaan ASTA DESA gagal: ${err.message}`, 502, err.response?.data || null);
  }
};

/**
 * 429 dari ASTA DESA sendiri (throttle Laravel). Dibawa sebagai 503 +
 * `jedaDetik`, BUKAN 429: kalau diteruskan sebagai 429, browser tidak bisa
 * membedakannya dari rate limiter backend kita, dan pesan yang tampil akan
 * menyalahkan pemakai halaman. Penyusuran memakai `jedaDetik` untuk menunggu
 * lalu mengulang halaman itu, bukan membuangnya.
 */
const galatDibatasi = (err) => {
  const jeda = Number(err.response?.headers?.['retry-after']);
  const galat = new AstaDesaError('Server ASTA DESA sedang membatasi permintaan. Data akan dicoba lagi otomatis.', 503);
  galat.dibatasi = true;
  galat.jedaDetik = Number.isFinite(jeda) && jeda >= 0 ? jeda : null;
  return galat;
};

/** Endpoint grup admin — `/api/v1/admin/<path>`. Bentuk pemanggilan lama. */
const requestMentah = (path, params = {}) => requestBertoken(`/admin${path}`, params);

/**
 * Endpoint bertoken DI LUAR grup admin — `/api/v1/<path>`.
 *
 * MENGAPA INI ADA. `/admin/sensuses` memakai AdminSensusResource yang sengaja
 * ringkas: ~12 kolom identitas, dan koordinatnya HANYA `lokasi: {lat, lon}`.
 * Peta Sebaran super admin ASTA DESA menggambar `rumah_lat`/`rumah_lon` —
 * kolom yang tidak pernah ikut di resource itu. Sementara `/sensuses` (endpoint
 * pengguna biasa) membalas model Sensus apa adanya: `$guarded = ['id']`,
 * sehingga SELURUH ~104 kolom ikut, termasuk `rumah_*`, dan NIK/no. KK sudah
 * disamarkan di sana oleh `maskPrivacy`.
 *
 * Akun super_admin tidak ber-role surveyor/verifikator, jadi penyaringan per
 * peran di endpoint itu tidak mengenainya: yang terbaca seluruh kabupaten, sama
 * dengan yang dilihat panel. Itulah satu-satunya jalan mencapai paritas
 * koordinat tanpa meminta perubahan apa pun di sisi ASTA DESA.
 *
 * Harganya: baris di sini jauh lebih berat daripada versi admin. Jangan pakai
 * untuk tabel atau rekap yang sudah cukup dilayani `/admin/sensuses`.
 */
const requestPengguna = (path, params = {}) => requestBertoken(path, params);

/**
 * GET ke endpoint PUBLIK ASTA DESA — tanpa prefiks `/admin` dan tanpa token.
 *
 * Dipakai oleh batas wilayah (`/public/wilayah/*`) dan cuaca BMKG
 * (`/public/weather`), yang dibutuhkan peta sebaran tetapi TIDAK berada di bawah
 * grup admin. Memaksanya lewat `requestMentah` akan menghasilkan 404 karena
 * jalurnya jadi `/admin/public/...`.
 *
 * Token sengaja tidak dikirim. Endpoint wilayah di sana membaca pengguna lewat
 * guard `web` (session), bukan `sanctum`, sehingga token Bearer tidak
 * berpengaruh apa pun — dan tanpa pengguna terbaca, jawabannya justru mencakup
 * SELURUH kecamatan, yang memang yang dibutuhkan DPMD.
 *
 * Tetap diproksikan lewat backend, bukan dipanggil langsung dari browser, agar
 * halaman ini hanya pernah bicara dengan satu origin — tidak ada urusan CORS,
 * dan alamat server ASTA DESA tidak perlu ikut ke bundel frontend.
 */
const requestPublik = async (path, params = {}) => {
  try {
    const res = await axios.get(`${BASE_URL}${path}`, {
      params,
      timeout: TIMEOUT_MS,
      headers: { Accept: 'application/json' }
    });
    return res.data;
  } catch (err) {
    const status = err.response?.status;
    // 404 diteruskan apa adanya: untuk /wilayah/geojson itu jawaban yang sah —
    // "geometri wilayah itu tidak ada" — bukan kerusakan sambungan.
    if (status === 404) {
      throw new AstaDesaError('Geometri wilayah tidak ditemukan di ASTA DESA.', 404);
    }
    if (status === 422) {
      throw new AstaDesaError('Parameter wilayah tidak diterima ASTA DESA.', 422, err.response?.data || null);
    }
    if (status === 429) throw galatDibatasi(err);
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
      throw new AstaDesaError('Server ASTA DESA tidak merespons dalam batas waktu.', 504);
    }
    throw new AstaDesaError(`Permintaan publik ASTA DESA gagal: ${err.message}`, 502, err.response?.data || null);
  }
};

// ── Cache respons ────────────────────────────────────────────────────────────
const cache = new Map(); // key -> { value, at }
const inflight = new Map(); // key -> Promise
// Penyusuran yang sedang berjalan: baris yang SUDAH terbaca beserta
// kemajuannya. Dibaca pemanggil `sebagianBoleh` (Peta Sebaran) supaya titik
// muncul bertahap selama penyusuran, bukan baru setelah 10–20 menit.
const progres = new Map(); // key -> { rows, terbaca, selesai, dari, total, mulai }

// ── Potret penyusuran di disk ────────────────────────────────────────────────
//
// MENGAPA ADA. Hasil penyusuran dulu hanya hidup di memori proses. Setiap
// restart — dan setiap deploy berarti restart — membuangnya, lalu selama
// penyusuran ulang berjalan (±10–30 menit untuk ratusan ribu baris) halaman
// Core Dashboard hanya punya angka pokok: desa "0", berkoordinat "0%",
// petugas dan tren kosong. Terjadi 2026-10-13 tepat setelah dua deploy.
//
// Sekarang tiap penyusuran yang selesai juga ditulis ke disk, dan dimuat
// kembali saat proses menyala. Umurnya tetap umur aslinya: potret yang masih
// dalam TTL disajikan sebagai segar, yang lewat disajikan sebagai basi sambil
// penyusuran baru berjalan di latar — persis seperti cache memori.
//
// Bentuk berkas: NDJSON. Baris pertama = kunci, waktu, dan seluruh hasil
// KECUALI `rows`; baris-baris berikutnya = potongan `rows`. Ditulis bertahap
// dengan jeda ke event loop, supaya ratusan ribu baris tidak membekukan server
// selama serialisasi, dan tidak pernah menjadi satu string raksasa.
const DIR_POTRET = process.env.ASTADESA_CACHE_DIR || path.join(__dirname, '../../storage/cache/asta-desa');
// Potret yang lebih tua dari ini dibuang saja: angkanya terlalu jauh dari
// keadaan sekarang untuk disajikan, bahkan sebagai data basi.
// Tiga hari, bukan satu: penyusuran penuh kini hanya berjalan malam hari dan
// bisa butuh lebih dari satu malam; membuang potret saat restart berarti
// halaman kosong sampai malam berikutnya.
const UMUR_POTRET_MAKS_MS = Number(process.env.ASTADESA_UMUR_POTRET_MS || 3 * 24 * 60 * 60 * 1000);
const BARIS_PER_POTONG = 2000;

// Map dan Set tidak punya bentuk JSON; hasil olahan penuh dengan keduanya
// (ember demografi, peta id→wilayah). Ditandai saat ditulis, dibangun ulang
// saat dibaca — reviver JSON bekerja dari dalam ke luar, jadi yang bersarang
// ikut pulih.
const JENIS = '__astaJenis';
const pengganti = (_k, v) => {
  if (v instanceof Map) return { [JENIS]: 'Map', v: Array.from(v.entries()) };
  if (v instanceof Set) return { [JENIS]: 'Set', v: Array.from(v) };
  return v;
};
const pemulih = (_k, v) => {
  if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.v)) {
    if (v[JENIS] === 'Map') return new Map(v.v);
    if (v[JENIS] === 'Set') return new Set(v.v);
  }
  return v;
};

/**
 * Serialisasi setara `JSON.stringify(v, pengganti)`, tetapi keluar sepotong demi
 * sepotong.
 *
 * MENGAPA TIDAK CUKUP JSON.stringify. Kepala potret memuat seluruh `olahan`:
 * ratusan kelompok desa x ±80 kolom, deret angka mentah, dan peta id -> wilayah
 * untuk ±190 ribu keluarga. Dengan `pengganti` yang dipanggil per nilai, satu
 * panggilan itu terukur menahan event loop ±1 detik — dan proses ini melayani
 * SELURUH aplikasi DPMD, bukan hanya Asta Desa. Dengan generator, penulis bisa
 * memberi jeda ke event loop di antara potongan.
 */
function* elemenJson(daftar) {
  let teks = '';
  let pertama = true;
  for (const e of daftar) {
    const pemisah = pertama ? '' : ',';
    pertama = false;
    if (e === null || typeof e !== 'object') {
      teks += pemisah + (JSON.stringify(e) ?? 'null');
      if (teks.length >= 65536) {
        yield teks;
        teks = '';
      }
    } else {
      yield teks + pemisah;
      teks = '';
      yield* potonganJson(e);
    }
  }
  if (teks) yield teks;
}

function* potonganJson(v) {
  if (v === null || typeof v !== 'object') {
    yield JSON.stringify(v) ?? 'null';
  } else if (v instanceof Map || v instanceof Set) {
    yield `{"${JENIS}":"${v instanceof Map ? 'Map' : 'Set'}","v":[`;
    yield* elemenJson(v instanceof Map ? v.entries() : v);
    yield ']}';
  } else if (Array.isArray(v)) {
    yield '[';
    yield* elemenJson(v);
    yield ']';
  } else {
    yield '{';
    let pertama = true;
    for (const kunci of Object.keys(v)) {
      if (v[kunci] === undefined) continue;
      yield `${pertama ? '' : ','}${JSON.stringify(kunci)}:`;
      pertama = false;
      yield* potonganJson(v[kunci]);
    }
    yield '}';
  }
}

const berkasPotret = (kunci) =>
  path.join(DIR_POTRET, `${crypto.createHash('sha1').update(kunci).digest('hex')}.ndjson`);

const jedaLoop = () => new Promise((r) => setImmediate(r));

// Satu penulisan per kunci. Bila penyusuran berikutnya selesai saat yang
// sebelumnya masih ditulis, hanya yang TERBARU yang ditulis sesudahnya.
const penulisan = new Map(); // kunci -> { berjalan: Promise, antre: {hasil, at}|null }

const tulisPotret = async (kunci, hasil, at) => {
  await fs.promises.mkdir(DIR_POTRET, { recursive: true });
  const tujuan = berkasPotret(kunci);
  const sementara = `${tujuan}.${process.pid}.tmp`;
  const aliran = fs.createWriteStream(sementara, { encoding: 'utf8' });
  const tulis = (teks) =>
    new Promise((resolve, reject) => {
      aliran.write(teks, (err) => (err ? reject(err) : resolve()));
    });
  try {
    const { rows, ...sisa } = hasil;
    // `daftarGrup` hanya susunan ulang isi `grup`; ikut menuliskannya berarti
    // menyerialkan seluruh kelompok desa dua kali. Dibangun lagi di `bacaPotret`.
    const olahan = sisa.olahan?.daftarGrup ? { ...sisa.olahan, daftarGrup: undefined } : sisa.olahan;
    let penampung = '';
    for (const potong of potonganJson({ kunci, at, hasil: { ...sisa, olahan } })) {
      penampung += potong;
      if (penampung.length >= 262144) {
        await tulis(penampung);
        penampung = '';
        await jedaLoop();
      }
    }
    await tulis(`${penampung}\n`);
    const semuaBaris = Array.isArray(rows) ? rows : [];
    for (let i = 0; i < semuaBaris.length; i += BARIS_PER_POTONG) {
      await tulis(`${JSON.stringify(semuaBaris.slice(i, i + BARIS_PER_POTONG), pengganti)}\n`);
      await jedaLoop();
    }
    await new Promise((resolve, reject) => aliran.end((err) => (err ? reject(err) : resolve())));
    // Ganti nama = atomik: pembaca tidak pernah menjumpai berkas setengah jadi.
    await fs.promises.rename(sementara, tujuan);
  } catch (err) {
    aliran.destroy();
    await fs.promises.unlink(sementara).catch(() => {});
    throw err;
  }
};

const simpanPotret = (kunci, hasil, at) => {
  const ada = penulisan.get(kunci);
  if (ada) {
    ada.antre = { hasil, at };
    return;
  }
  const entri = { antre: null };
  penulisan.set(kunci, entri);
  (async () => {
    let kerja = { hasil, at };
    while (kerja) {
      try {
        await tulisPotret(kunci, kerja.hasil, kerja.at);
      } catch (err) {
        console.error(`[asta-desa] potret ${kunci} gagal ditulis:`, err.message);
      }
      kerja = entri.antre;
      entri.antre = null;
    }
    penulisan.delete(kunci);
  })();
};

const bacaPotret = async (berkas) => {
  const baris = readline.createInterface({ input: fs.createReadStream(berkas, { encoding: 'utf8' }), crlfDelay: Infinity });
  let kepala = null;
  const rows = [];
  for await (const teks of baris) {
    if (!teks) continue;
    if (!kepala) {
      kepala = JSON.parse(teks, pemulih);
      // Sudah kedaluwarsa jauh: jangan habiskan waktu membaca sisanya.
      if (!kepala?.kunci || !Number.isFinite(kepala.at) || Date.now() - kepala.at > UMUR_POTRET_MAKS_MS) {
        baris.close();
        return { usang: true };
      }
      continue;
    }
    const potong = JSON.parse(teks, pemulih);
    for (let i = 0; i < potong.length; i += 1) rows.push(potong[i]);
  }
  if (!kepala) return { usang: true };
  const value = { ...kepala.hasil, rows };
  // `daftarGrup` adalah Array.from(grup.values()) yang dibekukan saat
  // penyusuran — elemen yang SAMA dengan isi `grup`. Tidak ikut ditulis ke disk
  // (lihat `tulisPotret`), jadi dibangun lagi di sini; potret lama yang masih
  // memuatnya pun diganti, supaya tetap satu sumber.
  if (value.olahan?.grup instanceof Map) {
    value.olahan.daftarGrup = Array.from(value.olahan.grup.values());
  }
  return { kunci: kepala.kunci, at: kepala.at, value };
};

/** Muat semua potret dari disk ke cache. Dipanggil sekali saat modul dimuat. */
const muatPotret = async () => {
  let daftar;
  try {
    daftar = (await fs.promises.readdir(DIR_POTRET)).filter((f) => f.endsWith('.ndjson'));
  } catch {
    return; // Belum pernah ada potret.
  }
  for (const nama of daftar) {
    const berkas = path.join(DIR_POTRET, nama);
    try {
      const mulai = Date.now();
      const p = await bacaPotret(berkas);
      if (p.usang) {
        await fs.promises.unlink(berkas).catch(() => {});
        continue;
      }
      // Penyusuran yang selesai selama potret dibaca lebih baru — jangan ditimpa.
      const sekarang = cache.get(p.kunci);
      if (!sekarang || sekarang.at < p.at) cache.set(p.kunci, { value: p.value, at: p.at });
      console.log(
        `[asta-desa] potret dimuat: ${p.kunci} (${p.value.rows.length} baris, umur ${Math.round(
          (Date.now() - p.at) / 60000
        )} mnt, ${Date.now() - mulai} ms)`
      );
    } catch (err) {
      console.error(`[asta-desa] potret ${nama} tidak terbaca:`, err.message);
      await fs.promises.unlink(berkas).catch(() => {});
    }
  }
};

// Dimulai seketika modul dimuat; `ambilSemua` menunggunya supaya permintaan
// pertama setelah restart tidak memulai penyusuran yang sebenarnya tidak perlu.
// Jest/skrip tidak perlu membaca disk: ASTADESA_POTRET=0 mematikannya.
const potretSiap =
  process.env.ASTADESA_POTRET === '0' ? Promise.resolve() : muatPotret().catch(() => {});

const buatKunci = (path, params) => {
  const rapi = Object.keys(params || {})
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return rapi ? `${path}?${rapi}` : path;
};

/**
 * Ambil satu endpoint (satu halaman) dengan cache TTL.
 * @param {string} path    mis. '/summary', '/sensuses'
 * @param {object} params  query string
 * @param {object} opts    { ttlMs, force, basiMaksMs }
 *   `basiMaksMs`: salinan yang lewat TTL tapi belum setua ini langsung dijawab,
 *   sementara pembaruannya berjalan di latar. Untuk endpoint yang lambat
 *   dihitung di sisi ASTA DESA, supaya pembaca tidak menunggu tiap TTL habis.
 */
const ambil = async (path, params = {}, opts = {}) => {
  const kunci = buatKunci(path, params);
  const ttl = opts.ttlMs ?? TTL_MS;

  const tersimpan = cache.get(kunci);
  if (!opts.force && tersimpan && Date.now() - tersimpan.at < ttl) return tersimpan.value;
  const basiBoleh = !opts.force && tersimpan && Date.now() - tersimpan.at < (opts.basiMaksMs || 0);
  if (!opts.force && inflight.has(kunci)) return basiBoleh ? tersimpan.value : inflight.get(kunci);

  const promise = requestMentah(path, params)
    .then((value) => {
      cache.set(kunci, { value, at: Date.now() });
      inflight.delete(kunci);
      return value;
    })
    .catch((err) => {
      inflight.delete(kunci);
      throw err;
    });

  inflight.set(kunci, promise);
  if (basiBoleh) {
    // Pembaruan latar yang gagal cukup dicoba lagi oleh permintaan berikutnya.
    promise.catch(() => {});
    return tersimpan.value;
  }
  return promise;
};

/**
 * Versi publik dari `ambil` — jalur tanpa `/admin`, tanpa token.
 *
 * Kuncinya diberi awalan `PUB ` supaya tidak pernah bertabrakan dengan kunci
 * endpoint admin: `/layers` (admin) dan `/public/weather` tidak akan pernah
 * menempati slot yang sama hanya karena jalurnya kebetulan serupa.
 *
 * TTL-nya sengaja bisa dilewati pemanggil. Batas wilayah praktis tidak pernah
 * berubah sehingga boleh disimpan lama; cuaca berubah tiap jam.
 */
const ambilPublik = async (path, params = {}, opts = {}) => {
  const kunci = `PUB ${buatKunci(path, params)}`;
  const ttl = opts.ttlMs ?? TTL_MS;

  const tersimpan = cache.get(kunci);
  if (!opts.force && tersimpan && Date.now() - tersimpan.at < ttl) return tersimpan.value;
  if (!opts.force && inflight.has(kunci)) return inflight.get(kunci);

  const promise = requestPublik(path, params)
    .then((value) => {
      cache.set(kunci, { value, at: Date.now() });
      inflight.delete(kunci);
      return value;
    })
    .catch((err) => {
      inflight.delete(kunci);
      throw err;
    });

  inflight.set(kunci, promise);
  return promise;
};

/**
 * Versi `ambil` untuk jalur BERTOKEN DI LUAR grup admin (`/v1/...`).
 *
 * Kuncinya berawalan 'USR ' supaya tidak pernah bertabrakan dengan kunci
 * endpoint admin: `/sensuses` ada di kedua jalur dengan isi baris yang sama
 * sekali berbeda, dan menumpuknya di satu slot akan menyajikan bentuk yang
 * salah tanpa satu pun galat.
 *
 * Dipakai penyusulan baris terbaru saat ekspor: di sana yang dibutuhkan satu
 * dua halaman terdepan, bukan penyusuran penuh.
 */
const ambilPengguna = async (path, params = {}, opts = {}) => {
  const kunci = `USR ${buatKunci(path, params)}`;
  const ttl = opts.ttlMs ?? TTL_MS;

  const tersimpan = cache.get(kunci);
  if (!opts.force && tersimpan && Date.now() - tersimpan.at < ttl) return tersimpan.value;
  if (!opts.force && inflight.has(kunci)) return inflight.get(kunci);

  const promise = requestPengguna(path, params)
    .then((value) => {
      cache.set(kunci, { value, at: Date.now() });
      inflight.delete(kunci);
      return value;
    })
    .catch((err) => {
      inflight.delete(kunci);
      throw err;
    });

  inflight.set(kunci, promise);
  return promise;
};

const tidur = (ms) =>
  new Promise((r) => {
    const t = setTimeout(r, ms);
    t.unref?.();
  });

// Antrean GLOBAL untuk seluruh permintaan penyusuran (penuh maupun kepala, semua
// jalur): ASTA DESA meminta satu permintaan dalam satu waktu. `remSampai` juga
// global — satu 5xx menghentikan semua penyusuran, bukan hanya yang mengalaminya.
let antrean = Promise.resolve();
let remSampai = 0;
const antre = (fn) => {
  const giliran = antrean.then(async () => {
    const sisa = remSampai - Date.now();
    if (sisa > 0) await tidur(sisa);
    return fn();
  });
  antrean = giliran.catch(() => {});
  return giliran;
};

/**
 * Satu permintaan penyusuran lewat antrean, dengan mundur 1-2-4-8 menit pada
 * 5xx, time-out, atau 429 (semuanya tiba sebagai 502/504/`dibatasi`). Setelah
 * jeda terakhir masih gagal, dilempar sebagai `tidakSehat` (503).
 */
const mintaSabar = async (fn) => {
  for (let ke = 0; ; ke += 1) {
    try {
      return await antre(fn);
    } catch (err) {
      const sesaat = err.dibatasi || err.status === 502 || err.status === 504;
      if (!sesaat) throw err;
      if (ke >= JEDA_MUNDUR_MENIT.length) {
        const g = new AstaDesaError('ASTA DESA tidak sehat; penyusuran dihentikan, data lama tetap disajikan.', 503);
        g.tidakSehat = true;
        throw g;
      }
      const ms = Math.max(JEDA_MUNDUR_MENIT[ke] * 60 * 1000, (err.jedaDetik || 0) * 1000);
      remSampai = Math.max(remSampai, Date.now() + ms);
      console.warn(`[asta-desa] ${err.message} — semua penyusuran berhenti ${ms / 60000} mnt`);
    }
  }
};

const jamWib = () => (new Date().getUTCHours() + 7) % 24;

/** Tunggu sampai jendela penyusuran penuh (00.00–05.00 WIB) bila sedang di luarnya. */
const tungguJendela = async () => {
  const jam = jamWib();
  if (jam >= JAM_PENUH_MULAI && jam < JAM_PENUH_SELESAI) return;
  // Pukul 00.00 WIB = 17.00 UTC.
  const besok = new Date();
  besok.setUTCHours(17 + JAM_PENUH_MULAI, 0, 0, 0);
  if (besok <= Date.now()) besok.setUTCDate(besok.getUTCDate() + 1);
  await tidur(besok - Date.now() + 1000);
};

// Bentuk paginator: lihat komentar TIGA BENTUK di `ambilSemua`.
const bukaHalaman = (body) => {
  const amplop = body?.data && !Array.isArray(body.data) ? body.data : body;
  const data = Array.isArray(amplop?.data) ? amplop.data : Array.isArray(body?.data) ? body.data : [];
  const total = Number(amplop?.total ?? body?.meta?.total ?? body?.total);
  return { amplop, data, total: Number.isFinite(total) ? total : null };
};

const idDari = (r) => {
  const id = Number(r?.id ?? r?.sensus_id);
  return Number.isFinite(id) ? id : null;
};

/**
 * Penyusulan KEPALA: tarik hanya baris yang lebih baru dari potret dan
 * satukan. Kedua endpoint `/sensuses` mengurut terbaru dulu (admin: id desc;
 * pengguna: created_at desc, id desc), jadi baris baru ada di halaman depan dan
 * halaman depan murah bagi database mereka. Berhenti pada halaman pertama yang
 * tidak seluruhnya baru.
 *
 * Perubahan & penghapusan baris lama TIDAK tertangkap di sini; itu tugas
 * penyusuran penuh malam hari.
 * shortcut: tanpa filter "diubah sejak" di ASTA DESA, suntingan baru terlihat
 * keesokan harinya; ganti dengan `diubah_sejak` begitu tersedia.
 */
const susulKepala = async (kunci, path, params, minta, profil) => {
  const lama = cache.get(kunci).value;
  let idMaks = null;
  for (const r of lama.rows || []) {
    const id = idDari(r);
    if (id !== null && (idMaks === null || id > idMaks)) idMaks = id;
  }
  // Baris potret tanpa id (profil yang hanya mengagregasi): tidak ada pijakan.
  if (idMaks === null) return lama;

  const baru = [];
  let total = null;
  let tuntas = false;
  for (let hal = 1; hal <= KEPALA_MAKS_HALAMAN; hal += 1) {
    const isi = bukaHalaman(await mintaSabar(() => minta(path, { ...params, page: hal, per_page: MAX_PER_PAGE })));
    if (isi.total !== null) total = isi.total;
    const segar = isi.data.filter((r) => (idDari(r) ?? -Infinity) > idMaks);
    baru.push(...segar);
    if (segar.length < isi.data.length || isi.data.length < MAX_PER_PAGE) {
      tuntas = true;
      break;
    }
  }

  const pada = Date.now();
  if (!baru.length) {
    const tetap = { ...lama, total: total ?? lama.total };
    cache.set(kunci, { value: tetap, at: pada });
    return tetap;
  }
  // Olahan ditambah di tempat; ringkasan turunannya ikut segar pada
  // penyusuran penuh berikutnya.
  if (profil?.olah && lama.olahan) {
    baru.forEach((r) => profil.olah.tambah(lama.olahan, r));
    profil.olah.selesai(lama.olahan);
  }
  const ringkas = profil?.ringkas ? baru.map(profil.ringkas).filter((x) => x !== null && x !== undefined) : baru;
  const terbaca = (lama.terbaca || 0) + baru.length;
  const hasil = {
    ...lama,
    rows: [...ringkas, ...lama.rows],
    terbaca,
    total: total ?? lama.total,
    kurang: total === null ? lama.kurang : Math.max(0, total - terbaca),
    truncated: lama.truncated || !tuntas,
    disusul_pada: new Date(pada).toISOString()
  };
  cache.set(kunci, { value: hasil, at: pada });
  // Potret 1 juta baris ±280 MB: menulisnya tiap penyusulan berarti puluhan GB
  // per hari. Baris yang belum tertulis tersusul lagi sesudah restart.
  if (process.env.ASTADESA_POTRET !== '0' && profil && pada - (potretKepalaPada.get(kunci) || 0) > TULIS_KEPALA_MS) {
    potretKepalaPada.set(kunci, pada);
    simpanPotret(kunci, hasil, pada);
  }
  console.log(`[asta-desa] susul kepala ${kunci}: ${baru.length} baris baru`);
  return hasil;
};

/**
 * Susuri seluruh halaman satu endpoint berpaginasi.
 *
 * Dipakai untuk agregasi (peta sebaran, rekap per kecamatan, demografi) yang
 * mustahil dihitung dari satu halaman 200 baris. Hasilnya di-cache utuh karena
 * mahal: sekali susuri, banyak kartu di halaman memakainya.
 *
 * opts:
 *   force    — abaikan cache (tetap tidak memulai penyusuran kedua bila satu
 *              sedang berjalan). Pada SUSURAN_BESAR yang sudah berpotret,
 *              artinya "susul baris baru", bukan susur ulang penuh.
 *   latar    — jangan tunggu penyusuran; sajikan hasil lama (atau "belum siap")
 *              dan biarkan penyusuran mengisi cache di latar
 *   pengguna — pakai jalur `/v1/...` (bukan `/admin`)
 *   profil   — { nama, ringkas(row) → baris|null, olah: { buat(), tambah(s,row), selesai(s) } }
 *              `ringkas` memangkas baris sebelum disimpan (null = tidak disimpan);
 *              `olah` mengagregasi baris tanpa menyimpannya. Keduanya WAJIB
 *              untuk data sebesar ini: 82 ribu baris × 104 kolom mentah tidak
 *              muat di memori dengan wajar. `nama` ikut menjadi kunci cache,
 *              jadi semua pemakai satu penyusuran harus memakai profil yang sama.
 */
const ambilSemua = async (path, params = {}, opts = {}) => {
  // Kunci cache dibedakan per jalur dan per profil: `/sensuses` versi admin dan
  // versi pengguna punya jalur yang sama tetapi isi baris yang sama sekali
  // berbeda, dan menumpuknya di satu slot akan menyajikan bentuk yang salah.
  const profil = opts.profil || null;
  const kunci = `ALL${opts.pengguna ? ':PENGGUNA' : ''}${profil ? `:${profil.nama}` : ''} ${buatKunci(path, params)}`;
  const ttl = opts.ttlMs ?? TTL_SUSUR_MS;

  // Tepat setelah restart: tunggu potret dari disk (beberapa detik paling
  // lama) sebelum memutuskan perlu menyusuri atau tidak.
  await potretSiap;

  const tersimpan = cache.get(kunci);
  const segar = tersimpan && Date.now() - tersimpan.at < ttl;
  if (!opts.force && segar) return tersimpan.value;

  // Jawaban untuk pemanggil mode latar: penyusuran tetap berjalan dan mengisi
  // cache, tetapi HTTP tidak ikut menunggunya. Bila ada hasil lama, itu yang
  // disajikan — data basi jauh lebih berguna daripada halaman kosong.
  //
  // `sebagianBoleh`: bila belum ada hasil lama sama sekali, sajikan baris yang
  // sudah terbaca dari penyusuran yang sedang berjalan. Tetap `belum_siap:
  // true` — pemanggil wajib menyebutnya sebagian — dan `olahan` null karena
  // agregat baru sah setelah baris terakhir masuk. Hasil lama yang utuh selalu
  // didahulukan daripada hasil baru yang setengah jadi.
  const jalan = progres.get(kunci);
  const jawabanLatar = () =>
    tersimpan
      ? { ...tersimpan.value, basi: true, belum_siap: false }
      : opts.sebagianBoleh && jalan
      ? {
          rows: jalan.rows,
          olahan: null,
          terbaca: jalan.terbaca,
          truncated: true,
          pages: jalan.dari,
          last_page: jalan.dari,
          total: jalan.total,
          kembar: 0,
          kurang: 0,
          kena_pagar: false,
          halaman_gagal: 0,
          basi: false,
          belum_siap: true,
          progres: {
            halaman: jalan.selesai,
            dari: jalan.dari,
            terbaca: jalan.terbaca,
            total: jalan.total,
            persen: jalan.dari ? Math.min(99, Math.floor((jalan.selesai / jalan.dari) * 100)) : 0,
            berjalan_detik: Math.round((Date.now() - jalan.mulai) / 1000)
          }
        }
      : {
          rows: [],
          olahan: null,
          terbaca: 0,
          truncated: false,
          pages: 0,
          last_page: null,
          total: null,
          kembar: 0,
          kurang: 0,
          kena_pagar: false,
          halaman_gagal: 0,
          basi: false,
          belum_siap: true
        };

  const batasBaris = opts.maxRows || MAX_ROWS_DEFAULT;
  const minta = opts.pengguna ? requestPengguna : requestMentah;
  const besar = SUSURAN_BESAR.has(path);

  const susurPenuh = async () => {
    const baris = [];
    const olahan = profil?.olah ? profil.olah.buat() : null;
    // Id yang sudah masuk, untuk menolak baris kembar.
    //
    // MENGAPA PERLU. `/admin/sensuses` mengurut `orderByDesc('id')` lalu
    // memotongnya dengan OFFSET. Selama penyusuran berlangsung pendataan di
    // lapangan terus memasukkan baris baru, dan setiap sisipan menggeser SELURUH
    // jendela satu langkah: baris di perbatasan halaman terbaca DUA KALI,
    // sementara baris terbaru yang mendorongnya tidak terbaca sama sekali.
    // Diukur langsung ke produksi: 4.056 baris terkumpul, 4.055 id unik.
    //
    // Yang dobel dibuang di sini. Yang hilang tidak bisa ditambal dari sisi ini
    // — untuk itulah `total` dibawa apa adanya dari meta.
    const idTerlihat = new Set();
    let kembar = 0;
    let terbaca = 0;
    let totalMeta = null;
    let halamanTerakhir = 1;
    let halamanGagal = 0;
    let terpotong = false;
    let kenaPagar = false;

    // TIGA BENTUK PAGINATOR, semuanya nyata di ASTA DESA:
    //   a. `{data:[…], meta:{last_page}}`   — endpoint admin (/sensuses, /users)
    //   b. `{data:[…], last_page}`          — /messages, paginator rata
    //   c. `{data:{data:[…], last_page}}`   — /v1/sensuses, paginator Laravel
    //                                         utuh yang dibungkus lagi
    // Bentuk (c) paling mudah meleset: `body.data` di situ OBJEK, bukan array,
    // sehingga pembacaan gaya (a) menghasilkan nol baris tanpa satu pun galat.
    const serap = (body, halaman) => {
      const { amplop, data, total } = bukaHalaman(body);

      data.forEach((r) => {
        // Baris tanpa id tetap diambil: tidak ada yang bisa dipakai untuk
        // membedakannya, dan membuangnya lebih merugikan daripada meloloskan
        // kembar yang mungkin tidak pernah ada.
        const id = r?.id ?? r?.sensus_id;
        if (id !== undefined && id !== null) {
          if (idTerlihat.has(id)) {
            kembar += 1;
            return;
          }
          idTerlihat.add(id);
        }
        terbaca += 1;
        if (olahan) profil.olah.tambah(olahan, r);
        const disimpan = profil?.ringkas ? profil.ringkas(r) : r;
        if (disimpan !== null && disimpan !== undefined) baris.push(disimpan);
      });

      if (halaman === 1) {
        halamanTerakhir =
          Number(amplop?.last_page ?? amplop?.meta?.last_page ?? body?.meta?.last_page ?? body?.last_page ?? 1) || 1;
      }
      if (total !== null) totalMeta = total;
      return data.length;
    };

    // Satu halaman: jalur besar menunggu jendela malam dulu (penyusuran yang
    // belum selesai pukul 05.00 berhenti di tempat dan lanjut malam berikutnya),
    // lalu antre dan mundur lewat `mintaSabar`.
    const mintaHalaman = async (halaman) => {
      if (besar) await tungguJendela();
      return mintaSabar(() => minta(path, { ...params, page: halaman, per_page: MAX_PER_PAGE }));
    };

    // Halaman pertama sendirian: dari sanalah jumlah halaman diketahui. Kalau
    // yang ini gagal, penyusuran memang tidak bisa dimulai — galatnya diteruskan.
    const jumlahPertama = serap(await mintaHalaman(1), 1);

    const batasHalaman = Math.min(halamanTerakhir, Math.max(1, Math.ceil(batasBaris / MAX_PER_PAGE)));

    // Kemajuan yang bisa dibaca selama penyusuran. `rows` adalah array yang
    // SAMA dengan `baris` (hanya bertambah), jadi tidak ada salinan.
    const jalanIni = { rows: baris, terbaca, selesai: 1, dari: batasHalaman, total: totalMeta, mulai: Date.now() };
    progres.set(kunci, jalanIni);
    if (halamanTerakhir > batasHalaman) {
      terpotong = true;
      kenaPagar = true;
    }

    // Berurutan, satu halaman satu waktu (dan antrean global di `mintaSabar`
    // menjamin tidak ada penyusuran lain yang menyela). 5xx/time-out sudah
    // dimundurkan di `mintaSabar`; yang lolos ke sini hanya galat tetap.
    for (let halaman = 2; jumlahPertama > 0 && halaman <= batasHalaman; halaman += 1) {
      try {
        serap(await mintaHalaman(halaman), halaman);
      } catch (err) {
        // Galat izin/token pada halaman mana pun berarti semua halaman lain
        // juga akan ditolak, dan `tidakSehat` (503) berarti mundur sudah habis —
        // hentikan, jangan diam-diam menyajikan nol.
        if (err.status === 401 || err.status === 403 || err.status === 503) throw err;
        halamanGagal += 1;
      }
      jalanIni.selesai += 1;
      jalanIni.terbaca = terbaca;
      if (totalMeta !== null) jalanIni.total = totalMeta;
    }

    // Berapa baris yang tidak sempat terbaca.
    //
    // SENGAJA TIDAK LANGSUNG DIANGGAP "data sebagian". Selama pendataan
    // berjalan, penyusuran hampir selalu ketinggalan satu-dua baris karena
    // paginasi OFFSET bergeser. Ambangnya longgar tetapi tidak tak terbatas: 1%
    // dari total, minimal 25 baris. Di atas itu ada yang salah dan halaman
    // memang harus mengatakannya.
    const kurang = totalMeta === null ? 0 : Math.max(0, totalMeta - terbaca);
    const toleransi = Math.max(25, Math.round((totalMeta || 0) * 0.01));
    if (!kenaPagar && kurang > toleransi) terpotong = true;
    if (halamanGagal > 0) terpotong = true;

    const hasil = {
      rows: baris,
      olahan: olahan ? profil.olah.selesai(olahan) : null,
      terbaca,
      truncated: terpotong,
      pages: batasHalaman,
      last_page: halamanTerakhir,
      // Jumlah resmi menurut server, bukan hitungan baris: yang tergeser keluar
      // paginasi saat penyusuran tidak ikut terhitung.
      total: totalMeta,
      kembar,
      kurang,
      kena_pagar: kenaPagar,
      halaman_gagal: halamanGagal,
      disusun_pada: new Date().toISOString()
    };
    // Hasil yang jauh lebih buruk tidak menimpa potret lama. Terjadi 21 Nov
    // 2026: penyusuran dengan 2.411 halaman gagal (607 rb baris) menggantikan
    // potret 1,06 jt baris, dan angka Ringkasan anjlok. Potret lama ditandai
    // segar supaya tidak langsung disusuri ulang; siklus pemanasan berikutnya
    // mencoba lagi.
    const lama = cache.get(kunci)?.value;
    if (lama && halamanGagal > 0 && Number(lama.terbaca) > 0 && terbaca < lama.terbaca * 0.97) {
      console.warn(
        `[asta-desa] penyusuran ${kunci} jauh lebih buruk (${terbaca} vs ${lama.terbaca} baris, ${halamanGagal} halaman gagal) — potret lama dipertahankan`
      );
      cache.set(kunci, { value: lama, at: Date.now() });
      inflight.delete(kunci);
      progres.delete(kunci);
      return lama;
    }

    const pada = Date.now();
    cache.set(kunci, { value: hasil, at: pada });
    inflight.delete(kunci);
    progres.delete(kunci);
    // Hanya penyusuran ber-profil yang ditulis ke disk. Tanpa profil, baris
    // disimpan MENTAH — untuk `/users` itu berarti NIK dan nomor HP petugas
    // apa adanya — dan itu tidak boleh berpindah dari memori ke berkas.
    if (process.env.ASTADESA_POTRET !== '0' && profil) simpanPotret(kunci, hasil, pada);
    return hasil;
  };

  const mulaiPenuh = () => {
    const promise = susurPenuh().catch((err) => {
      inflight.delete(kunci);
      progres.delete(kunci);
      if (err?.tidakSehat) istirahat.set(kunci, Date.now() + ISTIRAHAT_MS);
      throw err;
    });
    inflight.set(kunci, promise);
    return promise;
  };

  // Jalur besar yang sudah punya potret: siang hari (dan tiap "Muat ulang")
  // hanya baris baru yang disusul. Penyusuran penuh hanya bila potretnya
  // sudah PENUH_TIAP_MS — dan itu pun menunggu jendela malam di `mintaHalaman`.
  if (besar && tersimpan) {
    const umurPenuh = Date.now() - (Date.parse(tersimpan.value.disusun_pada) || 0);
    if (umurPenuh > PENUH_TIAP_MS && !inflight.has(kunci) && !((istirahat.get(kunci) || 0) > Date.now())) {
      mulaiPenuh().catch((err) => console.error(`[asta-desa] penyusuran penuh ${kunci} gagal:`, err.message));
    }
    const kunciKepala = `KEPALA ${kunci}`;
    let kepala = inflight.get(kunciKepala);
    if (!kepala) {
      if ((istirahat.get(kunciKepala) || 0) > Date.now()) return opts.latar ? jawabanLatar() : tersimpan.value;
      kepala = susulKepala(kunci, path, params, minta, profil)
        .catch((err) => {
          if (err?.tidakSehat) istirahat.set(kunciKepala, Date.now() + ISTIRAHAT_MS);
          throw err;
        })
        .finally(() => inflight.delete(kunciKepala));
      inflight.set(kunciKepala, kepala);
    }
    if (opts.latar) {
      kepala.catch((err) => console.error(`[asta-desa] susul kepala ${kunci} gagal:`, err.message));
      return jawabanLatar();
    }
    return kepala;
  }

  // Satu kunci, satu penyusuran — BAHKAN saat dipaksa. Dulu `force` memulai
  // penyusuran baru di samping yang sedang berjalan; setiap klik "Muat ulang"
  // menambah ratusan permintaan ke ASTA DESA dan tidak satu pun selesai lebih
  // cepat karenanya.
  if (inflight.has(kunci)) {
    return opts.latar ? jawabanLatar() : inflight.get(kunci);
  }

  // Baru saja dihentikan karena ASTA DESA tidak sehat: jangan langsung mulai
  // lagi hanya karena ada pengunjung — itulah yang dulu membanjirinya.
  if ((istirahat.get(kunci) || 0) > Date.now()) {
    if (opts.latar) return jawabanLatar();
    throw new AstaDesaError('ASTA DESA baru saja tidak sehat; penyusuran ditunda sebentar.', 503);
  }

  const promise = mulaiPenuh();

  // Mode latar: penyusuran penuh memakan menit, sementara axios di frontend
  // menyerah pada detik ke-30. Menunggunya berarti halaman TIDAK PERNAH tampil.
  //
  // Pemegang penolakan itu WAJIB: tanpa itu, kegagalan penyusuran yang tak
  // seorang pun tunggu menjadi unhandled rejection dan menjatuhkan proses Node.
  if (opts.latar) {
    promise.catch((err) => console.error(`[asta-desa] penyusuran ${kunci} gagal:`, err.message));
    return jawabanLatar();
  }

  return promise;
};

/**
 * "Muat ulang" dari halaman.
 *
 * Cache per-halaman dibuang, tetapi hasil PENYUSURAN hanya ditandai kedaluwarsa
 * — tidak dihapus. Menghapusnya membuat halaman kosong selama beberapa menit
 * sampai penyusuran baru selesai; dengan ditandai, halaman tetap menyajikan
 * angka terakhir sementara yang baru disiapkan di latar.
 */
const bersihkanCache = () => {
  for (const [kunci, isi] of cache.entries()) {
    if (kunci.startsWith('ALL')) cache.set(kunci, { ...isi, at: 0 });
    else cache.delete(kunci);
  }
};

module.exports = {
  AstaDesaError,
  ambil,
  ambilPengguna,
  ambilPublik,
  ambilSemua,
  bersihkanCache,
  terkonfigurasi,
  BASE_URL,
  MAX_PER_PAGE,
  TTL_MS,
  TTL_SUSUR_MS
};
