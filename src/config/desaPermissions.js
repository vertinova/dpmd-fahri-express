/**
 * Daftar hak akses (permission) fitur halaman Desa.
 *
 * Satu key = satu modul di sidebar /desa. Admin Desa memilih key-key ini saat
 * membuat/mengubah akun operasional desa (role `desa`).
 *
 * Dashboard dan Pengaturan tidak masuk daftar: selalu terbuka untuk semua akun desa.
 * Key harus sama persis dengan yang ada di frontend `src/constants/desaPermissions.js`.
 */

const DESA_PERMISSIONS = [
  {
    key: 'profil-desa',
    label: 'Profil Desa',
    description: 'Melihat dan memperbarui data profil desa.',
  },
  {
    key: 'produk-hukum',
    label: 'Produk Hukum',
    description: 'Kelola Perdes, Perkades, dan SK Kepala Desa.',
  },
  {
    key: 'bumdes',
    label: 'BUMDes',
    description: 'Kelola data dan laporan BUMDes.',
  },
  {
    key: 'kelembagaan',
    label: 'Kelembagaan',
    description: 'Kelola RW, RT, Posyandu, LPM, PKK, Karang Taruna, dan pengurusnya.',
  },
  {
    key: 'aparatur-desa',
    label: 'Aparatur Desa',
    description: 'Kelola data perangkat desa dan Profil Desa. Titik lokasi kantor untuk presensi diatur Bidang Pemdes.',
  },
  {
    key: 'bankeu',
    label: 'Bantuan Keuangan',
    description: 'Proposal, surat, dan LPJ Bantuan Keuangan.',
  },
  {
    key: 'bankeu-perubahan',
    label: 'Bankeu Perubahan',
    description: 'Proposal dan LPJ Bantuan Keuangan Perubahan.',
  },
  {
    key: 'bantuan-provinsi-lpj',
    label: 'LPJ Bantuan Provinsi',
    description: 'Unggah LPJ bantuan keuangan provinsi.',
  },
  {
    key: 'kerjasama-desa',
    label: 'Kerja Sama Desa',
    description: 'Perdes payung kerja sama, kerja sama antardesa, dan dengan pihak ketiga.',
  },
  {
    key: 'asta-desa',
    label: 'Asta Desa',
    description: 'Melihat hasil olahan kuesioner Asta Desa di desanya.',
  },
  {
    key: 'pesan',
    label: 'Pesan',
    description: 'Percakapan dengan DPMD, kecamatan, dan dinas terkait.',
  },
];

const DESA_PERMISSION_KEYS = DESA_PERMISSIONS.map((p) => p.key);

/**
 * Ambil hanya key yang valid dari input sembarang (array/string) tanpa duplikat.
 */
const sanitizePermissionKeys = (input) => {
  const raw = Array.isArray(input) ? input : [];
  const cleaned = raw
    .map((key) => String(key || '').trim())
    .filter((key) => DESA_PERMISSION_KEYS.includes(key));
  return [...new Set(cleaned)];
};

/**
 * Izin yang otomatis ikut dimiliki pemegang izin lain. Operator Aparatur Desa
 * yang mengatur titik kantor desa (Profil Desa) untuk presensi perangkat desa,
 * jadi izin itu tidak perlu dicentang terpisah oleh Admin Desa. Hasil Asta Desa
 * ikut terbuka untuk keduanya karena isinya gambaran desa itu sendiri. Hanya berlaku
 * saat izin DIBACA; baris desa_user_permissions tetap apa adanya.
 */
const IZIN_TURUNAN = {
  'profil-desa': ['asta-desa'],
  'aparatur-desa': ['profil-desa', 'asta-desa'],
};

/** Lengkapi daftar izin tersimpan dengan izin turunannya, tanpa duplikat. */
const lengkapiIzinTurunan = (keys) => {
  const hasil = new Set(keys);
  for (const key of keys) (IZIN_TURUNAN[key] || []).forEach((k) => hasil.add(k));
  return [...hasil];
};

module.exports = {
  DESA_PERMISSIONS,
  DESA_PERMISSION_KEYS,
  sanitizePermissionKeys,
  lengkapiIzinTurunan,
};
