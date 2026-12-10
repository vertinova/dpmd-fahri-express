/**
 * Menit kerja presensi (pegawai & perangkat desa).
 *
 * Aturan (keputusan user 4 Des 2026):
 * - Ada absen pulang: jam masuk → jam pulang (lewat tengah malam tetap benar).
 * - Lupa absen pulang: menit TETAP BERJALAN sampai absen masuk berikutnya
 *   (atau sampai sekarang bila belum absen masuk lagi), dan ditandai
 *   "tanpa pulang" = tidak terdeteksi di kantor saat jam kerja.
 * - Hari ini yang belum pulang dihitung "berjalan", belum dianggap lupa.
 *
 * Skala waktu: menit sejak epoch dalam "jam dinding WIB". `tanggal` disimpan
 * UTC 00:00 dari tanggal WIB, `jam_masuk`/`jam_keluar` TIME yang Prisma baca
 * sebagai 1970-01-01T(jam WIB − 7)Z.
 */

const MENIT_HARI = 1440;
const WIB_MS = 7 * 60 * 60 * 1000;

const menitJam = (t) => {
  const d = new Date(t);
  return (d.getUTCHours() * 60 + d.getUTCMinutes() + 420) % MENIT_HARI;
};
const awalHari = (tanggal) => Math.floor(new Date(tanggal).getTime() / 60000);
const kunciTanggal = (tanggal) => new Date(tanggal).toISOString().slice(0, 10);
const titikMasuk = (r) => awalHari(r.tanggal) + menitJam(r.jam_masuk);

/** Menit sekarang & tanggal hari ini dalam skala WIB. */
function sekarangWIB(now = new Date()) {
  const wib = new Date(now.getTime() + WIB_MS);
  return { menit: Math.floor(wib.getTime() / 60000), hariIni: wib.toISOString().slice(0, 10) };
}

/**
 * Hitung menit kerja tiap catatan SATU user. `records` boleh tak berurut dan
 * boleh memuat catatan tanpa jam masuk (izin/sakit) — keduanya diabaikan.
 * @returns {Map<string, {menit:number, tanpaPulang:boolean, berjalan:boolean, tanggal:string}>} kunci = id catatan
 */
function hitungMenitKerja(records, now = new Date()) {
  const { menit: sekarang, hariIni } = sekarangWIB(now);
  const masuk = records.filter((r) => r.jam_masuk).sort((a, b) => titikMasuk(a) - titikMasuk(b));
  const hasil = new Map();
  masuk.forEach((r, i) => {
    const mulai = titikMasuk(r);
    const tanggal = kunciTanggal(r.tanggal);
    let selesai;
    let tanpaPulang = false;
    let berjalan = false;
    if (r.jam_keluar) {
      selesai = awalHari(r.tanggal) + menitJam(r.jam_keluar);
      // Shift 24 jam keamanan ditandai eksplisit: jam pulangnya bisa ≥ jam masuk.
      if (r.keluar_hari_berikutnya || selesai < mulai) selesai += MENIT_HARI;
    } else if (masuk[i + 1]) {
      selesai = titikMasuk(masuk[i + 1]);
      tanpaPulang = true;
    } else {
      selesai = sekarang;
      berjalan = tanggal === hariIni;
      tanpaPulang = !berjalan;
    }
    hasil.set(String(r.id), { menit: Math.max(0, selesai - mulai), tanpaPulang, berjalan, tanggal });
  });
  return hasil;
}

/** Batas periode (YYYY-MM-DD, inklusif) relatif ke tanggal acuan WIB. Minggu mulai Senin. */
function batasPeriode(acuan) {
  const d = new Date(`${acuan}T00:00:00.000Z`);
  const senin = new Date(d);
  senin.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return {
    hari: [acuan, acuan],
    minggu: [kunciTanggal(senin), acuan],
    bulan: [`${acuan.slice(0, 7)}-01`, acuan],
    tahun: [`${acuan.slice(0, 4)}-01-01`, acuan],
  };
}

/** Tanggal paling awal yang perlu diambil dari DB untuk ringkasan periode `acuan`. */
const awalAmbil = (acuan) => {
  const b = batasPeriode(acuan);
  return b.minggu[0] < b.tahun[0] ? b.minggu[0] : b.tahun[0];
};

/** Jumlahkan hasil hitungMenitKerja per periode hari/minggu/bulan/tahun. */
function ringkasPeriode(hasil, acuan) {
  const batas = batasPeriode(acuan);
  const ringkas = {};
  for (const [nama, [dari, sampai]] of Object.entries(batas)) {
    const r = { menit: 0, menit_tanpa_pulang: 0, hari_tanpa_pulang: 0 };
    for (const h of hasil.values()) {
      if (h.tanggal < dari || h.tanggal > sampai) continue;
      r.menit += h.menit;
      if (h.tanpaPulang) {
        r.menit_tanpa_pulang += h.menit;
        r.hari_tanpa_pulang += 1;
      }
    }
    ringkas[nama] = r;
  }
  return ringkas;
}

/** Kelompokkan catatan per user_id (string). */
function perUser(records) {
  const peta = new Map();
  for (const r of records) {
    const k = String(r.user_id);
    if (!peta.has(k)) peta.set(k, []);
    peta.get(k).push(r);
  }
  return peta;
}

module.exports = { hitungMenitKerja, ringkasPeriode, batasPeriode, awalAmbil, sekarangWIB, perUser, titikMasuk };
