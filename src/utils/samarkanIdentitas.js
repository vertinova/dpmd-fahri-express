/**
 * Penyamar NIK dan nomor KK pada respons data ASTA DESA.
 *
 * Dipakai rute internal (/api/asta-desa) DAN API Bupati: NIK utuh tidak pernah
 * keluar dari server, siapa pun pembacanya (UU 27/2022 Pasal 36 dan 39).
 */

/**
 * Kunci apa pun yang memuat nomor identitas. Dicocokkan dengan pola, bukan
 * daftar tetap: tabel `sensuses` di ASTA DESA punya ±104 kolom yang tidak
 * terdokumentasi, dan daftar tetap akan diam-diam melewatkan kolom identitas
 * baru begitu mereka menambah pertanyaan kuesioner.
 */
const POLA_NOMOR_IDENTITAS = /(^|_)(nik|no_kk|nomor_kk|kk_nik|kk_no_kk)$/i;

/** 6 digit pertama, sisanya bintang — sama dengan penyamaran di ASTA DESA. */
const samarkan = (v) => {
  const s = v === null || v === undefined ? null : String(v).trim();
  return s ? `${s.slice(0, 6)}**********` : null;
};

/**
 * Nama berbintang: "Fahri Setya" -> "F***** *e***". Kata ganjil menyisakan huruf
 * pertama, kata genap huruf kedua. Jumlah bintangnya tetap, supaya panjang nama
 * tidak ikut terbaca. Aman dipakai ulang pada nama yang sudah berbintang.
 */
const samarkanNama = (nama) =>
  String(nama ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((kata, i) => {
      const huruf = [...kata][i % 2] || '*';
      return i % 2 ? `*${huruf.toLowerCase()}***` : `${huruf.toUpperCase()}*****`;
    })
    .join(' ') || null;

/** NIK berbintang: "320********33". Aman dipakai ulang pada nomor yang sudah berbintang. */
const samarkanNik = (nik) => {
  const s = String(nik ?? '').trim();
  return s.length >= 8 ? `${s.slice(0, 3)}********${s.slice(-2)}` : null;
};

const POLA_NAMA_KK = /^(kk_nama|nama_kk|nama_kepala_keluarga|kepala_keluarga)$/i;
// Di dalam data satu keluarga, kolom nama apa pun dianggap nama warga, kecuali
// yang jelas bukan. Kolom kuesioner baru jadi tertutup, bukan bocor.
const POLA_NAMA_WARGA = /^(?!.*(petugas|enumerator|surveyor|kecamatan|desa|kelurahan|kabupaten|provinsi)).*nama/i;

const ATURAN_NOMOR = [[POLA_NOMOR_IDENTITAS, samarkan]];
const ATURAN_BINTANG = [[POLA_NOMOR_IDENTITAS, samarkanNik], [POLA_NAMA_KK, samarkanNama]];
const ATURAN_KELUARGA = [...ATURAN_BINTANG, [POLA_NAMA_WARGA, samarkanNama]];

/** Nama dan NIK warga yang utuh hanya untuk super admin. */
const lihatUtuh = (req) => String(req.user?.role || '').trim().toLowerCase() === 'superadmin';

/**
 * Samarkan setiap nomor identitas di dalam struktur respons, sedalam apa pun.
 *
 * Dikerjakan di sini, pada respons yang sudah jadi, BUKAN dengan mempercayai
 * penyamaran di hulu. `normalSensus` di controller meneruskan `kk_nik` apa
 * adanya (dipakai pencarian ekspor), dan penyamaran di sisi ASTA DESA bisa
 * dicabut kapan pun tanpa memberi tahu kita. Dua-duanya berarti NIK utuh ikut
 * keluar tanpa satu pun galat yang muncul — kebocoran yang tidak berbunyi.
 */
const samarkanDalam = (nilai, aturan = ATURAN_NOMOR, kedalaman = 0) => {
  if (kedalaman > 12 || nilai === null || typeof nilai !== 'object') return nilai;

  // SALIN SAAT BERUBAH, jangan menimpa di tempat. Sebagian isi respons adalah
  // rekap yang disimpan bersama dan dipakai juga oleh jalur internal (lihat
  // `dariTurunan` di controller). Menimpanya di sini berarti satu panggilan dari
  // luar diam-diam menyamarkan data milik semua pemakai lain. Bagian yang tidak
  // memuat nomor identitas tetap dikembalikan apa adanya, tanpa disalin.
  if (Array.isArray(nilai)) {
    let salinan = null;
    for (let i = 0; i < nilai.length; i += 1) {
      const baru = samarkanDalam(nilai[i], aturan, kedalaman + 1);
      if (baru === nilai[i]) continue;
      if (!salinan) salinan = nilai.slice();
      salinan[i] = baru;
    }
    return salinan || nilai;
  }

  let salinan = null;
  for (const kunci of Object.keys(nilai)) {
    const isi = nilai[kunci];
    const penyamar = (isi === null || typeof isi !== 'object') && aturan.find(([pola]) => pola.test(kunci))?.[1];
    const baru = penyamar ? penyamar(isi) : samarkanDalam(isi, aturan, kedalaman + 1);
    if (baru === nilai[kunci]) continue;
    if (!salinan) salinan = { ...nilai };
    salinan[kunci] = baru;
  }
  return salinan || nilai;
};

/**
 * Bungkus res.json supaya setiap respons di bawah rute ini melewati penyamaran.
 * Dipasang sebagai middleware, bukan dipanggil di tiap handler: handler-nya
 * milik controller internal yang tidak boleh tahu ia sedang dipakai dari luar,
 * dan "jangan lupa panggil samarkan()" adalah syarat yang pasti terlupa saat
 * endpoint baru ditambahkan di bawah.
 */
const penyamarRespons = (req, res, next) => {
  const asli = res.json.bind(res);
  res.json = (body) => asli(samarkanDalam(body));
  next();
};

/** Penjaga rute internal: nama dan NIK berbintang, kecuali untuk super admin. */
const penyamarBintang = (req, res, next) => {
  if (lihatUtuh(req)) return next();
  const asli = res.json.bind(res);
  res.json = (body) => asli(samarkanDalam(body, ATURAN_BINTANG));
  next();
};

/** Data satu keluarga (detail sensus): semua kolom nama di dalamnya ikut berbintang. */
const samarkanKeluarga = (data) => samarkanDalam(data, ATURAN_KELUARGA);

module.exports = {
  samarkan, samarkanNama, samarkanNik, samarkanDalam, samarkanKeluarga, lihatUtuh, penyamarRespons, penyamarBintang
};
