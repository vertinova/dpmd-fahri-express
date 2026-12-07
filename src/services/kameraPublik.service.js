/**
 * Layanan Kamera Publik: CRUD katalog + validasi. Tanpa enkripsi/go2rtc/RTSP.
 */

const prisma = require('../config/prisma');

const PROTOKOL = ['iframe', 'hls', 'mjpeg', 'image'];

const teks = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * Validasi & normalisasi isi. `parsial` true untuk PATCH (hanya field yang dikirim).
 * Mengembalikan { data } atau { galat }.
 */
function siapkan(body = {}, parsial = false) {
  const data = {};
  const ada = (k) => body[k] !== undefined;

  for (const k of ['nama', 'provinsi', 'url', 'sumber_nama']) {
    if (parsial && !ada(k)) continue;
    const v = teks(body[k]);
    if (!v) return { galat: `${k} wajib diisi` };
    data[k] = v;
  }
  for (const k of ['kota', 'kecamatan', 'sumber_url']) {
    if (ada(k)) data[k] = teks(body[k]) || null;
  }
  if (!parsial || ada('protokol')) {
    if (!PROTOKOL.includes(body.protokol)) return { galat: `protokol harus salah satu dari: ${PROTOKOL.join(', ')}` };
    data.protokol = body.protokol;
  }
  for (const [k, min, max] of [['lat', -11, 6], ['lng', 95, 141]]) {
    if (parsial && !ada(k)) continue;
    const n = body[k] === '' || body[k] === null ? NaN : Number(body[k]);
    if (!Number.isFinite(n) || n < min || n > max) return { galat: `${k} harus angka antara ${min} dan ${max} (wilayah Indonesia)` };
    data[k] = n;
  }
  if (ada('aktif')) data.aktif = Boolean(body.aktif);
  return { data };
}

const daftar = () =>
  prisma.kamera_publik.findMany({ orderBy: [{ provinsi: 'asc' }, { kota: 'asc' }, { kecamatan: 'asc' }, { nama: 'asc' }] });
const detail = (id) => prisma.kamera_publik.findUnique({ where: { id: BigInt(id) } });
const buat = (data, userId) => prisma.kamera_publik.create({ data: { ...data, created_by: userId ?? null } });
const ubah = (id, data) =>
  prisma.kamera_publik.update({ where: { id: BigInt(id) }, data: { ...data, updated_at: new Date() } });
const hapus = (id) => prisma.kamera_publik.delete({ where: { id: BigInt(id) } });

/* ---------- Cuplikan JPEG (galeri) ----------
 * Stream BSW 1–9 Mbps tanpa varian kecil: bila browser mengambil cuplikan sendiri ia
 * harus mengunduh satu segmen utuh (1–2 MB) per kartu. Server cukup sekali per
 * kamera per CUPLIKAN_MS lalu membagikan JPEG ±20 KB ke semua penonton. */
const { execFile } = require('child_process');

const CUPLIKAN_MS = 60 * 1000;
const GAGAL_MS = 10 * 1000; // < jeda ulang cepat klien (15 dtk) supaya ulangan benar-benar memotret lagi
const MAKS_FFMPEG = 3; // CT 100 sudah sibuk; sisanya antre
const cacheCuplikan = new Map(); // id -> { buf, waktu, galat }
const sedangDibuat = new Map(); // id -> Promise
let ffmpegAktif = 0;
const antreFfmpeg = [];

const giliranFfmpeg = () => new Promise((lanjut) => {
  if (ffmpegAktif < MAKS_FFMPEG) { ffmpegAktif += 1; lanjut(); } else antreFfmpeg.push(lanjut);
});
const selesaiFfmpeg = () => {
  const berikut = antreFfmpeg.shift();
  if (berikut) berikut(); else ffmpegAktif -= 1;
};

// Hanya https: whitelist protokol mencegah URL katalog membaca berkas lokal (file:, concat:, dst.).
const ffmpegBingkai = (url) => new Promise((ok, tolak) => {
  if (!/^https:\/\//i.test(url)) return tolak(new Error('URL harus https'));
  // nice: jangan rebut CPU dari backend; Windows (dev) tanpa nice.
  const [bin, awal] = process.platform === 'win32' ? ['ffmpeg', []] : ['nice', ['-n', '10', 'ffmpeg']];
  execFile(bin, [
    ...awal, '-hide_banner', '-loglevel', 'error',
    '-protocol_whitelist', 'https,tls,tcp,crypto',
    '-rw_timeout', '10000000', '-live_start_index', '-1',
    '-i', url, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '5', '-threads', '1',
    '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
  ], { encoding: 'buffer', maxBuffer: 5 * 1024 * 1024, timeout: 20000, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
    if (err) return tolak(new Error(String(stderr || err.message).trim().slice(0, 200) || 'ffmpeg gagal'));
    if (!stdout?.length) return tolak(new Error('bingkai kosong'));
    return ok(stdout);
  });
});

/** Mengembalikan { buf, waktu } atau melempar galat (dengan .kode 404/422/502). */
async function cuplikan(id) {
  const kunci = String(id);
  const ada = cacheCuplikan.get(kunci);
  const umur = ada ? Date.now() - ada.waktu : Infinity;
  if (ada && !ada.galat && umur < CUPLIKAN_MS) return ada;
  if (ada?.galat && umur < GAGAL_MS) throw Object.assign(new Error(ada.galat), { kode: 502 });
  if (sedangDibuat.has(kunci)) return sedangDibuat.get(kunci);

  const kerja = (async () => {
    const kamera = await detail(kunci);
    if (!kamera) throw Object.assign(new Error('Data tidak ditemukan'), { kode: 404 });
    if (kamera.protokol !== 'hls') throw Object.assign(new Error('Cuplikan hanya untuk kamera HLS'), { kode: 422 });
    await giliranFfmpeg();
    try {
      const isi = { buf: await ffmpegBingkai(kamera.url), waktu: Date.now() };
      cacheCuplikan.set(kunci, isi);
      return isi;
    } catch (err) {
      cacheCuplikan.set(kunci, { galat: err.message, waktu: Date.now() });
      throw Object.assign(err, { kode: 502 });
    } finally {
      selesaiFfmpeg();
    }
  })();
  sedangDibuat.set(kunci, kerja);
  try { return await kerja; } finally { sedangDibuat.delete(kunci); }
}

// URL kamera berubah/dihapus → cuplikan lama tidak berlaku.
const lupakanCuplikan = (id) => cacheCuplikan.delete(String(id));

module.exports = { PROTOKOL, siapkan, daftar, detail, buat, ubah, hapus, cuplikan, lupakanCuplikan, _ffmpegBingkai: ffmpegBingkai };
