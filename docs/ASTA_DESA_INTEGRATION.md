# Integrasi ASTA DESA — Core Dashboard

Halaman **Asta Desa** di Core Dashboard (`/core-dashboard/asta-desa`) menampilkan
data pendataan keluarga dari aplikasi ASTA DESA (`https://astadesa.rmlabs.id`).
Seluruh jalurnya **read-only** — tidak ada satu pun endpoint di sisi kita yang
menulis ke sana.

---

## 1. Mengapa lewat backend, bukan langsung dari browser

API super admin ASTA DESA menuntut dua hal sekaligus: token Sanctum, dan akun
pemilik token itu harus ber-role `super_admin`. Token seperti itu **tidak boleh
sampai ke browser**. Siapa pun yang membuka DevTools akan memegang akses baca
seluruh tabel sensus ASTA DESA — termasuk NIK dan nomor KK puluhan ribu warga —
jauh melampaui apa yang halaman ini tampilkan.

Jadi alurnya:

```
Browser  ──JWT DPMD──▶  /api/asta-desa (backend kita)  ──Bearer Sanctum──▶  astadesa.rmlabs.id
```

Kredensial tinggal di `.env` server, token tinggal di memori proses Node, dan
frontend tidak pernah tahu keduanya ada.

Efek samping yang menguntungkan: agregasi dikerjakan di dekat cache. API ASTA
DESA berpaginasi maksimum 200 baris, sedangkan halaman ini butuh angka
se-kabupaten. Kalau frontend disuruh menyusuri 40 halaman sendiri, satu kali buka
halaman berarti 40 permintaan lintas-jaringan dan peta yang menetas
sepotong-sepotong.

---

## 2. Konfigurasi

Di `backend/.env`:

```dotenv
# Akun WAJIB ber-role super_admin di ASTA DESA.
ASTADESA_IDENTITY=<email atau username>
ASTADESA_PASSWORD=<password>

# Alternatif bila password tidak ingin disimpan di server.
# Kalau diisi, login dilewati sama sekali.
ASTADESA_TOKEN=<token Sanctum>

ASTADESA_BASE_URL=https://astadesa.rmlabs.id/api/v1
ASTADESA_TIMEOUT_MS=20000
ASTADESA_TTL_MS=600000    # umur cache respons (10 menit)
ASTADESA_MAX_ROWS=20000   # pagar pengaman penyusuran seluruh halaman

# Ekspor: berapa halaman paling banyak ditarik saat menyusul baris terbaru
# ke ASTA DESA, dan batas baris satu berkas Data Sensus.
ASTADESA_MAX_HALAMAN_SUSULAN=10
ASTADESA_MAX_BARIS_EKSPOR=100000
```

Setelah diubah, **jalankan ulang proses backend** (token dan cache ada di memori).

Selama `ASTADESA_IDENTITY`/`ASTADESA_PASSWORD`/`ASTADESA_TOKEN` masih kosong,
halaman tidak memunculkan galat merah — ia memunculkan petunjuk pemasangan ini,
karena yang membuka halaman tidak melakukan kesalahan apa pun.

### Menerbitkan token Sanctum langsung di server ASTA DESA

Cara yang dipakai untuk server produksi DPMD — dipilih karena password akun
`super_admin` tidak perlu ikut tersimpan di `.env` kita:

```php
// Dijalankan di server ASTA DESA (Laravel), sebagai user web.
$u = \App\Models\User::find(<id akun super_admin>);
$u->tokens()->where('name', 'core-dashboard-dpmd')->delete();  // jangan menumpuk token yatim
echo $u->createToken('core-dashboard-dpmd')->plainTextToken;
```

Dua hal yang mudah menjebak:

- **Jangan lewat `php artisan tinker <berkas>`.** Perintah itu menyertakan
  berkasnya lalu membuka REPL; lewat SSH tanpa TTY ia menggantung tanpa batas.
  Bootstrap Laravel-nya secara manual (`require vendor/autoload.php` →
  `bootstrap/app.php` → `Kernel::bootstrap()`) supaya skripnya selesai dan
  keluar.
- **Jangan biarkan tokennya melewati terminal, argumen perintah, atau riwayat
  shell.** Token itu setara akses baca seluruh sensus. Pindahkan lewat berkas
  ber-`chmod 600` langsung ke `.env` tujuan.

Nama token sengaja tetap (`core-dashboard-dpmd`) supaya token lama dengan nama
yang sama dicabut saat diterbitkan ulang, dan token milik integrasi lain tidak
ikut tersentuh.

### Catatan soal field login

Dokumen API ASTA DESA menulis `email=...&password=...`, tetapi servernya menolak
itu dengan `422 The identity field is required`. Field yang benar adalah
**`identity`** (boleh berisi email atau username). Layanan kita mengirim keduanya
agar tetap jalan bila suatu saat mereka menyeragamkannya.

---

## 3. Endpoint kita

Semua di balik `auth` + `checkRole(PERAN_INTERNAL_DPMD)` — sama dengan halaman
Core Dashboard lain. Lihat [`src/routes/astadesa.routes.js`](../src/routes/astadesa.routes.js).

| Metode | Path | Isi |
| --- | --- | --- |
| GET | `/api/asta-desa/status` | Apakah integrasinya sudah disetel (dipanggil halaman lebih dulu) |
| GET | `/api/asta-desa/ringkasan` | Jumlah keluarga terdata (hitungan hidup dari server) + rekap per kecamatan/desa/status/petugas + tren harian |
| GET | `/api/asta-desa/sebaran` | Titik koordinat untuk peta + rekap per kecamatan |
| GET | `/api/asta-desa/sensus` | Tabel sensus (filter & paginasi diteruskan ke ASTA DESA) |
| GET | `/api/asta-desa/sensus/:id` | Detail satu sensus — `{ sensus, anggotas, petugas }` |
| GET | `/api/asta-desa/pengguna` | Halaman daftar akun + rekap peran dari seluruh akun |
| GET | `/api/asta-desa/demografi?kecamatan=&desa=` | Agregat anggota keluarga: jenis kelamin, piramida usia, pendidikan, hubungan, disabilitas. Penyaring wilayah dilayani lewat pemetaan anggota→keluarga; selama pemetaan belum siap, jawabannya se-kabupaten beserta `per_wilayah_siap: false` |
| GET | `/api/asta-desa/demografi/wilayah` | **Bahan ekspor.** Seluruh rincian demografi per kecamatan DAN per desa dalam satu muatan: definisi kolom sekali di `kolom`, lalu deret angka sejajar per wilayah. Menolak **409** selama potretnya belum selaras dengan hitungan ASTA DESA (`abaikan_kesegaran=1` memaksa) |
| GET | `/api/asta-desa/sensus/ekspor` | **Bahan ekspor.** Seluruh baris yang cocok dengan penyaring (bukan satu halaman). Disaring di atas potret penyusuran, bukan diteruskan ke ASTA DESA. NIK/No. KK tersamar kecuali `lengkap=1`. Menolak 409 dengan aturan kesegaran yang sama |
| GET | `/api/asta-desa/layer` | Layer peta ASTA DESA |
| GET | `/api/asta-desa/pesan` | Riwayat pesan (berpaginasi) |
| GET | `/api/asta-desa/sebaran-peta` | Titik sebaran berkoordinat **rumah** — sumber peta penuh |
| GET | `/api/asta-desa/wilayah/kecamatan` | Daftar nama kecamatan (array string) — penyaring peta |
| GET | `/api/asta-desa/wilayah/desa?kecamatan=` | Daftar nama desa satu kecamatan (array string) |
| GET | `/api/asta-desa/wilayah/geojson?kecamatan=&desa=` | Geometri batas wilayah untuk disorot di peta |
| GET | `/api/asta-desa/cuaca?lat=&lon=` | Prakiraan BMKG pada satu koordinat |
| POST | `/api/asta-desa/segarkan` | Buang cache; dipakai tombol **Muat ulang** di halaman |

Kedua endpoint ekspor **menyusul baris terbaru** dari ASTA DESA saat dipanggil,
bukan mengekspor potret apa adanya — lihat bagian 8b.

`/sebaran-peta` adalah satu-satunya endpoint di sini yang menyusuri **`/api/v1/sensuses`**
(jalur pengguna biasa, bukan grup `/admin`). Alasannya: resource admin tidak
pernah mengirim `rumah_lat`/`rumah_lon`, dan itulah koordinat yang digambar panel
super admin ASTA DESA. Barisnya jauh lebih berat di sana — jangan pakai jalur itu
untuk keperluan yang sudah cukup dilayani `/admin/sensuses`. Lihat
`requestPengguna` di service dan [`PETA_SEBARAN_ASTA_DESA.md`](PETA_SEBARAN_ASTA_DESA.md)
§3.1.

Empat endpoint wilayah & cuaca meneruskan endpoint **publik** ASTA DESA
(`/api/v1/public/...`), bukan grup `/admin` — lihat `ambilPublik` di service.
Tokennya sengaja tidak dikirim: endpoint wilayah di sana membaca pengguna lewat
guard `web` (session), bukan `sanctum`, sehingga token Bearer tidak berpengaruh —
dan tanpa pengguna terbaca, jawabannya justru mencakup seluruh kecamatan, yang
memang yang dibutuhkan DPMD. Rutenya tetap di balik JWT + peran internal DPMD
seperti rute lain; tidak ada alasan membuka pintu baru hanya karena di ujung sana
endpointnya publik.

Batas wilayah di-cache 24 jam (`adm_kecamatan`/`adm_desa` praktis tidak berubah),
cuaca 1 jam (sama dengan cache di sisi ASTA DESA). Koordinat cuaca dibulatkan ke
3 desimal sebelum diteruskan — tanpa itu tiap klik di peta menjadi kunci cache
baru yang tidak pernah terpakai ulang.

Tambahkan `?force=1` pada GET mana pun untuk melewati cache sekali jalan.

### Penanda kejujuran data

Tiga field muncul di beberapa respons dan **harus ditampilkan** bila bernilai
lebih dari nol:

- `sebagian` — penyusuran berhenti di `ASTADESA_MAX_ROWS` sebelum seluruh baris
  terbaca, jadi angkanya angka sebagian, bukan total resmi.
- `tanpa_koordinat` (pada `/sebaran`) — berapa baris yang tidak bisa dipetakan.
  Peta yang mewakili 40% data tetap tampak meyakinkan; tanpa angka ini, lubang di
  peta terbaca sebagai "tidak ada keluarga di sana" padahal artinya "koordinatnya
  belum diisi".
- `di_luar_wilayah` (pada `/sebaran`) — baris yang PUNYA koordinat tetapi
  koordinatnya jatuh di luar Kabupaten Bogor. Sengaja dipisah dari yang di atas:
  keduanya sama-sama absen dari peta, tetapi yang ini berarti "koordinatnya
  salah" — satu-satunya dari keduanya yang bisa dibetulkan dengan mendatangi
  barisnya di ASTA DESA.

---

## 4. Soal nama kolom

Tabel `sensuses` di ASTA DESA punya sekitar 100 kolom dan dokumen API-nya hanya
menyebut sebagian. Ketimbang mematok satu nama lalu pecah senyap begitu mereka
menamainya lain, setiap nilai dicari lewat **daftar kandidat nama** (fungsi
`pilih` di [`astadesa.controller.js`](../src/controllers/astadesa.controller.js)).

Kalau ada kolom baru yang relevan, **tambahkan** namanya ke daftar — jangan ganti
yang lama, supaya data versi lama tetap terbaca.

Tiga bentuk koordinat sudah ditangani dan diuji:

| Bentuk di sumber | Perlakuan |
| --- | --- |
| `latitude` / `longitude` biasa | dipakai apa adanya |
| lat & lng **tertukar** (lat berisi ≈106) | dibetulkan, bukan dibuang — kesalahan ini datang per-perangkat dan bisa berjumlah ratusan |
| satu string `"-6.55,106.72"` | dipecah |
| `0,0` | dibuang — satu titik 0,0 cukup membuat peta melompat ke Teluk Guinea dan seluruh sebaran Kabupaten Bogor mengerut jadi sebutir debu |
| koordinat sah tetapi **di luar Kabupaten Bogor** | tidak digambar di peta, tetapi TETAP dihitung di rekap dan tetap muncul di tabel; jumlahnya dilaporkan sebagai `di_luar_wilayah`. Data produksi memuat satu baris di Kec. Lindu, Desa Tomado (Sulawesi Tengah) — sisa uji coba, dan satu baris itu saja membentangkan bingkai peta dari Bogor sampai Sulawesi |

Kolom-kolom di `/sensuses/{id}` sendiri **tidak** disaring. Justru di sana ~100
kolom itu berguna, dan menyaringnya lewat daftar kandidat hanya akan membuang
kolom yang belum kita kenal. Panel detail di frontend merendernya dari kunci apa
pun yang datang. Yang diratakan hanya *amplop*-nya — lihat bagian berikut.

---

## 4b. Bentuk respons yang sudah diverifikasi ke produksi

Diperiksa langsung ke `astadesa.rmlabs.id` (September 2026), bukan dari dokumen
API. Kalau salah satu baris di bawah berubah, halamannya akan pecah senyap —
jadi periksa daftar ini lebih dulu saat ada angka yang tampak mustahil.

| Yang penting | Kenyataannya |
| --- | --- |
| Koordinat pada `/sensuses` | **BERSARANG**: `"lokasi": { "lat": "-6.40170353", "lon": "106.59887941" }` — bukan di tingkat atas, dan bujurnya bernama `lon` (bukan `longitude`/`lng`). Nilainya **string**. Mencarinya di tingkat atas membuat SELURUH baris terbaca tanpa koordinat dan peta tampil kosong tanpa satu pun galat |
| Kolom koordinat pada `/sensuses/{id}` | `lokasi_lat`/`lokasi_lon` dan `rumah_lat`/`rumah_lon` |
| `petugas` pada `/sensuses` | **objek** `{user_id, nama, nip, no_tlp, akun:{id,name,email}}`, bukan string. Tanpa penanganan, `String(objek)` membuat seluruh rekap petugas jadi satu baris "[object Object]" |
| `nama_petugas` | hanya ada pada **detail**, tidak pada baris daftar |
| Jumlah anggota per keluarga | `anggotas_count` |
| Wilayah pada `/sensus-anggotas` | **TIDAK ADA** kolom kecamatan/desa. Satu-satunya jalan memecah demografi anggota per wilayah adalah rujukan ke keluarganya (`sensus_id` dan kerabatnya), dipasangkan dengan peta `id keluarga -> wilayah` yang dibangun saat penyusuran `/sensuses`. Bila nama kolom rujukannya berubah, demografi per desa akan diam-diam kosong — yang terbaca sebagai `per_wilayah_siap: false` dan `anggota_tanpa_wilayah` mendekati total, bukan sebagai galat |
| Hubungan keluarga | `hubungan_kk` (bukan `hubungan_keluarga`/`shdk`) |
| Usia anggota | **tidak ada kolom umur** — hanya `tanggal_lahir`, jadi usia dihitung di kode (backend untuk piramida, frontend untuk tabel anggota) |
| Pekerjaan anggota | **tidak ada** di `sensus_anggotas`. Pembacaannya tetap disiapkan; panelnya di frontend menyembunyikan diri selama kosong dan otomatis muncul bila mereka menambahkannya |
| Disabilitas | **ada**, dan berisi *jenis* (`"Tidak"`, `"Mental"`, …) — dihitung sebagai kategori, bukan sakelar ya/tidak |
| `roles` pada `/users` | **array** (`["surveyor"]`), dikelola Spatie; satu akun boleh berperan ganda |
| Status sensus | `pending_desa` dan `pending_kecamatan` — keduanya memuat kata "pending", jadi pencocokan tahap harus mendahulukan kata yang lebih spesifik (lihat `indeksStatus` di `warna.js`) |
| Bentuk `/sensuses/{id}` | amplop `{ sensus: {…104 kolom…}, anggotas: [...], petugas: {...} }` — **berbeda** dari baris `/sensuses` yang rata. Diratakan di `getSensusDetail` |
| Paginasi `/messages` | paginator **rata**: `current_page`/`last_page`/`total` di akar, **tanpa** `meta`. `/sensuses` dan `/users` memakai `meta` bersarang. Diseragamkan oleh `metaDari` |
| Isi `/messages` | hanya `sender_id`, `receiver_id`, `text` — tidak ada nama pengirim |
| `/admin/summary` | **membalas HTTP 500 di sisi mereka** per September 2026. Sebabnya sudah dilacak: `config/auth.php` di sana hanya mendefinisikan guard `web`, sedangkan guard `sanctum` didaftarkan Sanctum saat runtime dengan `provider => null`; middleware `auth:sanctum` menggeser `auth.defaults.guard`, lalu `Role::withCount('users')` memanggil `getModelForGuard('sanctum')` yang balas null. Perbaikannya ada di repo mereka, bukan di sini. `/ringkasan` sengaja menoleransinya (`summary: null`) dan tidak lagi bergantung padanya |
| Urutan `/admin/sensuses` | `orderByDesc('id')` dengan OFFSET. Saat pendataan berjalan, sisipan baris baru menggeser seluruh jendela: baris di perbatasan halaman terbaca dua kali, dan baris terbaru yang mendorongnya tidak terbaca sama sekali. Terukur ke produksi: 4.056 baris terkumpul, 4.055 id unik, 1 dobel, 1 hilang. Yang dobel dibuang `ambilSemua`; yang hilang tidak bisa ditambal dari sisi kita — karena itu angka pokok TIDAK boleh diambil dari panjang array |
| Berkas foto di `storage/Survey/...` | URL-nya sah dan berkasnya sehat, tetapi domainnya di belakang Cloudflare dengan **hotlink protection menyala**: permintaan yang membawa `Referer` dari domain lain dibalas **403**. Diperiksa langsung — URL yang sama balas 200 tanpa `Referer` dan 403 dengan `Referer: https://dpmd.bogorkab.go.id`. Karena itu setiap `<img>` yang menampilkan foto ASTA DESA harus memasang `referrerPolicy="no-referrer"`; tanpa itu fotonya selalu tampil sebagai gambar rusak meski semua data benar |
| `meta.total` pada `/admin/sensuses` | `Sensus::count()` apa adanya, hidup, dan **sama persis dengan yang ditampilkan panel ASTA DESA**. Diverifikasi langsung: `meta.total` 4.143 = `DB::table('sensuses')->count()` 4.143, dalam 161 ms dengan `per_page=1`. Inilah sumber `total_sensus` sekarang |

Filter yang diteruskan ke sana **sudah diuji benar-benar diterapkan**:
`kecamatan`, `desa`, `status`, `user_id`, `dari`/`sampai`, `role`, dan `search`.
Catatan: `search` pada `/sensuses` mencocokkan identitas keluarga dan petugas —
bukan nama wilayah (`search=Cibinong` membalas 0 baris, sedangkan
`kecamatan=Cibinong` membalas isinya).

---

## 5. Cache

Dua lapis, keduanya di memori dan hilang saat proses di-restart:

| Lapis | Umur | Di mana |
| --- | --- | --- |
| Angka pokok (`/sensuses?per_page=1`, hanya `meta.total`) | 1 menit | `TTL_ANGKA_POKOK` di `src/controllers/astadesa.controller.js` |
| Respons per-endpoint di server | `ASTADESA_TTL_MS` (10 menit) | `src/services/astadesa.service.js` |
| Respons di browser | 10 menit | `frontend/src/pages/core-dashboard/asta-desa/useAstaDesa.js` |

Angka pokok sengaja dipisahkan dari sisanya. Saat pendataan ramai, laju masuknya
baris terukur ±3 per menit; dengan TTL sepuluh menit, "Keluarga Terdata" bisa
tertinggal ±30 baris di belakang panel ASTA DESA — dan selisih itulah yang
selama ini terbaca sebagai "datanya tidak sinkron". Menyegarkannya murah karena
yang diambil cuma satu angka dari satu baris; yang mahal adalah penyusuran 21
halaman, dan rincian di dalamnya (rekap kecamatan, tren harian, produktivitas
petugas) tidak berubah berarti dalam sepuluh menit.

Permintaan bersamaan digabung (inflight), sehingga lima pengunjung yang membuka
halaman pada detik yang sama tidak menjadi lima panggilan ke ASTA DESA.

Tombol **Muat ulang** membuang keduanya lalu menarik ulang dengan `force=1`.

### Aturan penyusuran (sejak surat tim ASTA DESA, 2 Des 2026)

Pada 2 Des 2026 18.26–19.00 WIB ASTA DESA 502/504 ±35 menit. Penyebab menurut
tim mereka: penyusuran penuh kita yang terus-menerus (±41 ribu permintaan/hari,
halaman OFFSET sedalam `page=4945`, pengurutan besar tumpah ke disk). Aturan yang
sekarang berlaku di `ambilSemua` (`src/services/astadesa.service.js`):

| Aturan | Isi |
| --- | --- |
| Satu permintaan dalam satu waktu | Seluruh permintaan penyusuran (semua jalur) lewat satu antrean global. Tidak ada paralel. |
| Mundur saat bermasalah | 5xx, time-out, atau 429 menghentikan **semua** penyusuran 1, 2, 4, lalu 8 menit. Masih gagal → menyerah, data lama disajikan, coba lagi 30 menit kemudian. |
| Penyusuran penuh | Hanya `/sensuses` (admin & pengguna) dan `/sensus-anggotas`, paling sering sekali per 20 jam, dan halamannya hanya diminta pukul 00.00–05.00 WIB. Yang belum selesai pukul 05.00 berhenti di tempat dan lanjut malam berikutnya. |
| Di luar itu | Hanya **penyusulan kepala** (`susulKepala`): halaman depan sampai bertemu id yang sudah ada di potret, paling banyak 25 halaman. Pemanasan tiap ±28 menit dan tombol Muat ulang memakai jalur ini. |

Batasnya: suntingan dan penghapusan baris lama baru terlihat setelah penyusuran
penuh malam berikutnya. Itu hilang begitu ASTA DESA menyediakan filter "diubah
sejak" di `/admin/sensuses`.

---

## 6. Berkas

**Backend**

| Berkas | Isi |
| --- | --- |
| `src/services/astadesa.service.js` | Login, token, cache, penyusur seluruh halaman |
| `src/controllers/astadesa.controller.js` | Normalisasi kolom + agregasi |
| `src/routes/astadesa.routes.js` | Rute, di balik JWT + peran internal DPMD |
| `src/server.js` | Dipasang di `/api/asta-desa` |

**Frontend** — `src/pages/core-dashboard/asta-desa/`

| Berkas | Isi |
| --- | --- |
| `AstaDesaPage.jsx` | Kerangka halaman, lima tab + satu tautan keluar ke Peta Sebaran, penundaan pengambilan per tab |
| `RingkasanTab.jsx` | Kartu angka, laju pendataan, tahap verifikasi, peringkat kecamatan, petugas |
| `SensusTab.jsx` | Tabel sensus + panel detail satu keluarga |
| `DemografiTab.jsx` | Piramida usia, jenis kelamin, pendidikan, hubungan keluarga, disabilitas, kategori sensus + tombol ekspor |
| `PenggunaTab.jsx` | Komposisi peran, produktivitas petugas, daftar akun |
| `LayerPesanTab.jsx` | Layer peta & riwayat pesan |
| `useAstaDesa.js` | Pengambil data + cache tingkat modul |
| `warna.js` | Palet data (sudah lolos uji keterbacaan buta warna) + pemformat angka |
| `ui.jsx` | Panel, kartu angka, daftar batang, keadaan memuat/kosong/galat |
| `eksporAstaDesa.js` | Perakit berkas Excel & PDF untuk Demografi dan Data Sensus (bagian 8b) |
| `usePengekspor.js` | Daur hidup satu klik ekspor, termasuk penanganan penolakan `belum_realtime` |
| `ekspor.jsx` | Tombol Excel/PDF + baris keadaannya (terpisah dari hook-nya karena aturan react-refresh) |

**Frontend — Peta Sebaran penuh** — `src/pages/core-dashboard/asta-desa/peta/`

Halaman terpisah di `/core-dashboard/asta-desa/peta-sebaran`, replika panel
"Peta Sebaran" super admin ASTA DESA. Rinciannya di
[`PETA_SEBARAN_ASTA_DESA.md`](PETA_SEBARAN_ASTA_DESA.md).

| Berkas | Isi |
| --- | --- |
| `PetaSebaranPage.jsx` | Peta OpenLayers, cluster, identifikasi fitur, kontrol, cetak A3 |
| `PanelPeta.jsx` | Panel mengapung 384 px: tab Layer / Info / Filter + koordinat kursor |
| `konfigPeta.js` | Seluruh tetapan & gaya yang disalin persis dari panel asalnya |
| `usePetaSebaran.js` | Pengambil data peta (tiga tetap lewat `useAstaDesa`, empat sesuai-permintaan) |

---

## 7. Keputusan yang sengaja diambil

**Hanya ada satu peta sebaran, dan itu halaman penuh.** Sempat ada tab peta
ringkas berisi gelembung agregat per kecamatan/desa (`PetaTab.jsx`, Leaflet);
tab itu dihapus dan entrinya di deretan tab kini menautkan langsung ke
`/core-dashboard/asta-desa/peta-sebaran`. Dua peta untuk satu pertanyaan hanya
memaksa pembaca menebak mana yang berwenang — dan yang ringkas selalu kalah
begitu ada yang mengklik "buka peta penuh". Rekap per kecamatan tetap tersedia
sebagai angka di tab Ringkasan; **rincian per desa hilang bersama tab itu** dan
belum ada penggantinya dalam bentuk tabel.

Batas wilayah kini tersedia lewat `/wilayah/geojson`, yang meneruskan
`ST_AsGeoJSON` dari tabel `adm_kecamatan`/`adm_desa` ASTA DESA. Peta penuh
memakainya untuk menyorot wilayah terpilih dan menyaring titik secara spasial —
jadi catatan lama "proyek ini tidak punya berkas GeoJSON batas kecamatan" sudah
tidak berlaku.

**NIK dan nomor KK disamarkan di tabel** (`3271 •••• •••• 0001`), utuh hanya di
panel detail. Saat memindai daftar yang dibutuhkan cuma "apakah ini orang yang
saya cari", dan empat digit terakhir sudah menjawabnya — tanpa memampang nomor
lengkap di layar yang kebetulan sedang diproyeksikan.

**Warna data dihitung, bukan dipilih dengan mata.** Palet di `warna.js` sudah
diuji terhadap rentang kecerahan, ambang saturasi, keterpisahan bagi mata buta
warna (deutan/protan/tritan), keterpisahan bagi mata normal, dan kontras
terhadap latar. Merah bata brand DPMD sengaja tidak dipakai sebagai warna data:
di aplikasi ini merah adalah aksen identitas, dan begitu ia jadi salah satu
batang grafik, pembaca kehilangan cara membedakan "ini brand" dari "ini angka
yang buruk".

---

## 8. Memeriksa saat bermasalah

| Gejala | Artinya |
| --- | --- |
| Halaman memunculkan petunjuk pemasangan | `.env` belum diisi, atau backend belum di-restart |
| "Kredensial ASTA DESA ditolak" | `ASTADESA_IDENTITY`/`ASTADESA_PASSWORD` salah |
| "Akun yang dipakai bukan super_admin" | Akunnya benar, rolenya kurang — minta ASTA DESA menaikkannya |
| "Token tidak diterima (401)" | `ASTADESA_TOKEN` dicabut/kedaluwarsa; pakai identity+password agar bisa login ulang sendiri |
| "Server ASTA DESA tidak merespons dalam batas waktu" | Naikkan `ASTADESA_TIMEOUT_MS`, atau memang sisi sana sedang lambat |
| Banner "angka ini sebagian" | Naikkan `ASTADESA_MAX_ROWS` |
| Peta kosong padahal angka ada | Kolom koordinat di sumber tidak dikenali — tambahkan namanya ke `KUNCI_LAT`/`KUNCI_LNG` |
| Kartu ringkasan resmi ASTA DESA kosong | `/admin/summary` di sisi mereka sedang membalas 500 (lihat barisnya di tabel kejutan di atas untuk sebab persisnya) — halaman tetap jalan dengan hitungan sendiri; tidak ada yang perlu diperbaiki di sini |
| "Keluarga Terdata" beda dengan panel ASTA DESA | Selisih sampai ±30 baris itu normal selama kurang dari semenit: panel mereka menghitung ulang tiap kali dibuka, DPMD menyegarkan angkanya tiap 1 menit (`TTL_ANGKA_POKOK`) dan cache browser tiap 10 menit. Tombol **Muat ulang** melewati keduanya. Kalau selisihnya menetap jauh lebih besar dari itu, yang dicurigai `meta.total`-nya, bukan cache |
| `total_sensus` jauh lebih besar dari `total_terbaca` | Penyusuran berhenti di pagar `ASTADESA_MAX_ROWS`, atau banyak baris tergeser keluar paginasi. `sebagian: true` akan ikut menyala dan halaman memasang peringatannya sendiri |
| Kolom Peran di tabel pengguna kosong semua | Mereka mengganti bentuk `roles`; sesuaikan `daftarPeran` di `PenggunaTab.jsx` dan `namaRole` di controller |
| Panel detail keluarga serba "—" | Amplop `{sensus, anggotas, petugas}` berubah bentuk; sesuaikan `getSensusDetail` |

Uji cepat dari server:

```bash
curl -s -X POST https://astadesa.rmlabs.id/api/v1/login \
  -H 'Accept: application/json' \
  -d "identity=$ASTADESA_IDENTITY&password=$ASTADESA_PASSWORD"
```

---

## 8b. Ekspor Excel & PDF (Demografi dan Data Sensus)

Dua tombol di tab **Demografi** dan dua lagi di tab **Data Sensus**. Berkasnya
dirakit **di browser** (`src/pages/core-dashboard/asta-desa/eksporAstaDesa.js`)
dari muatan satu endpoint, dengan pustaka `xlsx`/`jspdf` yang dimuat saat
tombolnya ditekan — bukan saat halaman dibuka.

### Penyusulan baris terbaru — inti janji "realtime"

Potret penyusuran berumur sampai `TTL_SUSUR_MS` (30 menit), sementara pendataan
di lapangan tidak berhenti. Jadi ekspor **tidak** mengekspor potret apa adanya:
pada detik tombol ditekan, baris yang masuk ke ASTA DESA **setelah** potret
disusun ditarik lebih dulu dan ikut ke dalam berkas (`susulBaris`).

Yang membuat ini mungkin dalam satu permintaan HTTP: yang berubah sejak potret
disusun hampir seluruhnya **baris baru**, dan baris baru selalu berada di ujung
urutan id. Jadi yang ditarik hanya ujungnya — beberapa halaman 200 baris — bukan
960 halaman.

**Arah urutan dideteksi, tidak diasumsikan.** `/admin/sensuses` mengurut
`orderByDesc('id')` sehingga yang terbaru di halaman 1, tetapi paginator Laravel
tanpa `orderBy` eksplisit mengurut **naik** — di situ yang terbaru ada di
halaman **terakhir**. Menebaknya salah berarti menarik 200 baris tertua berulang
kali lalu menyimpulkan "tidak ada yang baru", persis saat ada ribuan yang baru.
Arahnya ditentukan dari perbandingan id baris pertama dan terakhir halaman 1.

Penarikan berhenti pada halaman pertama yang **tidak** seluruhnya berisi baris
baru — di situlah potret dan data terkini bertemu. Pagarnya
`ASTADESA_MAX_HALAMAN_SUSULAN` (bawaan 10 halaman = 2.000 baris); bila pagar itu
tersentuh, ekspor **ditolak** dan penyusuran penuh dimulai, sebab ada lonjakan
yang harus disusun ulang dari awal, bukan ditambal.

Baris susulan dijalankan lewat **olah yang sama** dengan penyusuran
(`OLAH_KATEGORI`, `isiEmber`) lalu digabung ke potret
(`terapkanSusulanKeluarga`, `terapkanSusulanAnggota`) — pada **salinan**, bukan
pada objek cache, supaya satu ekspor tidak menggandakan baris di cache bersama.
Uji diferensialnya membandingkan hasil potret+susulan dengan hasil penyusuran
ulang penuh dan menuntut keduanya identik.

### Kapan ekspor tetap ditolak

| Syarat | Alasan |
| --- | --- |
| Penyusuran sudah pernah selesai | Tanpa potret, tidak ada patokan "sampai mana sudah terbaca" — penyusulan pun tidak bisa dimulai |
| Potretnya belum kedaluwarsa (`basi`) | Di luar TTL ia sedang disusun ulang; menambal potret yang sudah ditandai basi hanya memperpanjang umurnya |
| Penyusuran tidak berhenti di pagar baris (`kena_pagar`) | Potret yang terpotong `ASTADESA_MAX_ROWS` TIDAK boleh diekspor sebagai seluruhnya. Ini satu-satunya sebab penolakan yang **tidak membaik dengan menunggu**, jadi penolakannya menyebut variabelnya dan penyusunan ulang sengaja TIDAK dipicu — hasilnya akan mentok di pagar yang sama |
| Penyusulan tuntas (`susulan_tuntas`) | Pagar halaman tersentuh = masih ada baris baru yang belum ikut |
| Jumlah baris yang dipegang sepadan dengan hitungan ASTA DESA | Toleransi 0,5% dari total, minimal 25 baris. Sisa selisih setelah penyusulan hanya mungkin dari baris yang **tergeser keluar paginasi** saat penyusuran berlangsung (terukur ±1 dari 4.000) — bukan dari data baru |

Terukur di produksi 2026-10-09: 230.412 keluarga (terbaca 230.307, selisih 105 — lolos) tetapi **643.948 anggota dengan `ASTADESA_MAX_ROWS=250000`**, sehingga penyusuran anggota berhenti di 249.961 dan ekspor Demografi ditolak sampai pagarnya dinaikkan. Pagar itu perlu ditinjau setiap kali pendataan tumbuh — ia tidak menyesuaikan diri.

Yang dibandingkan adalah **baris yang dipegang** (`terbaca` + baris susulan),
bukan `meta.total` saat penyusuran; memakai yang kedua akan menutupi justru
baris yang tergeser itu.

Penolakannya **409** beserta `kode: 'belum_realtime'`, `message`, dan `kesiapan`
lengkap; permintaan itu sekaligus **memulai penyusunan ulang di latar**. Halaman
menawarkan dua jalan: *Coba lagi* (tunggu penyusunan selesai) atau *Ekspor
potret ini* (`abaikan_kesegaran=1`), dan yang kedua menuliskan sendiri ke dalam
berkasnya bahwa ia diekspor tanpa menunggu.

Umur potret SENGAJA bukan syarat: penyusuran ±1.650 halaman anggota memakan
menit dan hanya diulang tiap TTL, jadi menuntut potret berumur di bawah lima
menit akan memblokir ekspor selamanya — bukan membuatnya lebih benar. Yang
menjembatani umur itu adalah penyusulan di atas.

### Cap waktu di dalam berkas

| Tempat | Isi |
| --- | --- |
| Nama berkas | `…-20261009-1842` — tanggal dan jam ekspor, zona WIB |
| Excel, lembar Ringkasan | `DIEKSPOR TANGGAL` dan `DIEKSPOR JAM` berdiri sendiri, lalu rincian kesegaran berbaris (potret disusun, baris disusul, baris tercakup, selisih) |
| Excel, properti berkas | `Title`/`Subject`/`Comments`/`CreatedDate` — terbaca di Info berkas tanpa membuka lembar mana pun |
| PDF, kepala halaman 1 | "Diekspor <tanggal>" dan "pukul <jam>" dicetak tebal di kanan atas |
| PDF, kaki SETIAP halaman | "Diekspor <tanggal jam> WIB · DINAS …" — dokumen seperti ini dipisah halamannya, difotokopi sebagian, dilampirkan selembar ke notula |

Zonanya **dipatok Asia/Jakarta**, bukan zona perangkat yang mengekspor: berkas
ini beredar sebagai lampiran, dan "08.15" tanpa keterangan zona tidak bisa
dipakai membandingkan dua berkas. Capnya **dibekukan sekali per berkas**
(`capEkspor`) — memanggil `new Date()` di tiap tempat membuat halaman 1 dan
halaman 40 membawa jam yang berbeda.

"Potret data disusun" sengaja **dipisahkan** dari "Diekspor". Keduanya hampir
selalu berbeda, dan menyatukannya menjadi satu "tanggal laporan" adalah cara
tercepat membuat orang mengira datanya sebaru jam cetaknya.

### Bentuk muatan `/demografi/wilayah`

Definisi kolom dikirim **sekali** di `kolom`; tiap wilayah hanya membawa deret
angka yang sejajar dengannya. Dengan 400-an desa x ~80 kolom, mengulang label
nilai di setiap desa berarti muatan belasan megabyte berisi teks yang sama
berulang-ulang.

```
kolom:        [{ kunci, label, kategori, kategori_label, jenis, terisi, nilai: [label…] }]
per_kecamatan [{ kecamatan, total_keluarga, total_desa, kolom: [{t, n:[…]} | {t, s:{…}} | null], anggota }]
per_desa      [{ kecamatan, desa, total_keluarga, kolom: […], anggota }]
anggota       { per_wilayah_siap, terpeta, tanpa_wilayah, kelompok_usia, label:{…}, … }
```

`kolom[i]` pada wilayah sejajar dengan `kolom[i]` di akar; `null` berarti kolom
itu tidak terisi seorang pun di wilayah tersebut. `anggota: null` pada satu
wilayah berarti rinciannya **tidak terlacak** — berkasnya menuliskan tanda pisah,
bukan nol, karena nol akan terbaca sebagai "tidak ada penduduk di desa ini".

### Isi berkas

| Berkas | Isi |
| --- | --- |
| Demografi — Excel | 15 lembar: Ringkasan, Rekap/Piramida/Pendidikan/Hubungan/Disabilitas per kecamatan **dan** per desa, rincian kolom sensus bentuk panjang (siap dipivot), statistik kolom angka |
| Demografi — PDF | Rekap per kecamatan & per desa utuh; rincian ~80 kolom sensus hanya untuk lingkup yang sedang dipilih. Tanpa penyaring, yang dicetak agregat kabupaten — tabel 139 ribu baris di A4 bukan dokumen |
| Data Sensus — Excel | Ringkasan penyaring + seluruh baris + rekap per kecamatan/desa/tahap/harian |
| Data Sensus — PDF | Rekap lebih dulu, rincian baris dibatasi 3.000 pertama dengan catatan ke Excel |

Lembar **Sensus Desa** dilewati bila rinciannya melampaui 300.000 baris; lembar
Ringkasan menuliskan alasannya beserta jalan keluarnya (pilih satu kecamatan,
ekspor ulang). Batas itu bukan batas Excel, melainkan batas kewarasan tab
peramban yang harus merakitnya.

---

## 9. API Asta Desa untuk pihak Bupati (`/api/eksternal/asta-desa`)

Data Asta Desa yang sudah diolah di sini juga diserahkan ke pihak Bupati sebagai
API JSON, dijaga **API key** — bukan login DPMD.

### 9.1 Yang perlu dipegang lebih dulu, sebelum kuncinya diserahkan

Data ini **bukan milik DPMD**. Ia dibaca dari `astadesa.rmlabs.id` memakai token
`super_admin` bernama `core-dashboard-dpmd` yang diterbitkan untuk Core Dashboard
DPMD. Menyalurkannya ke instansi lain — khususnya baris per-keluarga — adalah
keputusan berbagi-pakai data, bukan sekadar menyalakan endpoint. **Izin pemilik
data ASTA DESA perlu dipegang** sebelum kunci diserahkan ke pihak Bupati.

Itulah sebabnya kuncinya berdiri sendiri (`ASTADESA_BUPATI_API_KEY`), terpisah
dari `CORE_DASHBOARD_API_KEY`: mencabut akses pihak Bupati cukup dengan
mengosongkan satu variabel lalu menjalankan ulang backend — tanpa menyentuh
akses lain dan tanpa mencabut token ASTA DESA.

### 9.2 Memasang kuncinya

Terbitkan kunci acak, lalu pasang di `.env` server **produksi** (bukan di repo —
`.env` tidak ikut ter-commit):

```bash
openssl rand -hex 32                      # 64 karakter heksadesimal
# lalu di /var/www/backend/.env:
#   ASTADESA_BUPATI_API_KEY=<hasil di atas>
pm2 restart dpmd-backend
```

Selama variabelnya kosong, seluruh endpoint di bawah ini membalas **503** dengan
keterangan bahwa kuncinya belum disetel — bukan 401. Membalas 401 akan membuat
pihak penerima mengira kuncinya salah lalu menagih kunci baru, padahal yang
kurang ada di sisi kita.

Penjaganya juga **menolak kunci contoh**: kurang dari 32 karakter, atau memuat
`secret` / `password` / `replace_with` / `change-this`, dianggap belum diganti.
Pemeriksaannya ada di [`src/utils/apiKey.js`](../src/utils/apiKey.js) dan dipakai
bersama dengan Core Dashboard publik.

### 9.3 Endpoint yang dibuka

Kunci dikirim lewat `X-API-Key`, `X-Core-Dashboard-Key`, atau
`Authorization: Bearer <kunci>` — ketiganya diterima.

| Path | Isi |
| --- | --- |
| `GET /ringkasan` | Total keluarga terdata, rekap per kecamatan & desa, per status, petugas teraktif, tren harian |
| `GET /demografi` | Agregat anggota keluarga: jenis kelamin, piramida usia, pendidikan, hubungan keluarga, disabilitas |
| `GET /sebaran` | Titik koordinat peta + rekap per kecamatan |
| `GET /sensus` | Baris per keluarga; penyaring `kecamatan`, `desa`, `status`, `dari`, `sampai`, `search`, `page`, `per_page` |
| `GET /wilayah/kecamatan` | Daftar nama kecamatan |
| `GET /wilayah/desa?kecamatan=` | Daftar nama desa satu kecamatan |

Membukanya di peramban tanpa kunci menyajikan **halaman petunjuk** berisi daftar
di atas dan contoh `curl`, bukan 401 JSON — yang pertama membuka tautannya
hampir pasti belum tahu harus mengirim header apa.

### 9.4 Yang sengaja TIDAK dibuka

| Endpoint internal | Alasan |
| --- | --- |
| `/sensus/:id` | Membalas ±104 kolom apa adanya: alamat lengkap, tanggal & tempat lahir, nomor telepon, foto rumah, seluruh anggota keluarga. Yang disetujui keluar adalah **baris** per keluarga, bukan berkas keluarganya |
| `/pengguna` | Akun pegawai ASTA DESA beserta email dan NIP — bukan data pendataan |
| `/pesan` | Isi percakapan antar petugas |
| `/segarkan` | Dari luar ini tombol untuk membebani server ASTA DESA, bukan fitur |
| `/demografi/kategori`, `/layer`, `/wilayah/geojson`, `/cuaca`, `/sebaran-peta` | Belum ada yang memintanya. Menambah endpoint nanti mudah; menarik kembali endpoint yang sudah dipakai pihak lain tidak |
| `/demografi/wilayah`, `/sensus/ekspor` | Muatan sekali jalan berukuran megabyte, dan `sensus/ekspor?lengkap=1` membawa NIK serta nomor KK utuh. Keduanya dibuat untuk tombol ekspor di halaman internal, bukan untuk ditarik berulang dari luar |

### 9.5 Pagar pengaman yang dipasang di lapisan luar

Handler-nya **dipakai ulang**, bukan disalin: angka yang dilihat pihak Bupati
harus mustahil berbeda dari angka di Core Dashboard DPMD. Yang ditambahkan hanya
empat lapis di sekelilingnya, di
[`src/routes/astaDesaBupati.routes.js`](../src/routes/astaDesaBupati.routes.js):

1. **NIK & nomor KK selalu disamarkan** (6 digit pertama, sisanya bintang) pada
   kunci apa pun yang cocok pola `nik` / `no_kk` / `nomor_kk`, sedalam apa pun
   strukturnya. Dikerjakan pada respons yang sudah jadi, **tidak** bergantung pada
   penyamaran di hulu: `normalSensus` meneruskan `kk_nik` utuh karena di dalam
   DPMD itu yang dibutuhkan, dan penyamaran di sisi ASTA DESA bisa dicabut kapan
   pun tanpa memberi tahu kita. Keduanya berarti NIK utuh ikut keluar tanpa satu
   pun galat muncul — kebocoran yang tidak berbunyi.
2. **`?force=1` dicabut.** Di jalur internal ia melewati cache untuk sekali tarik.
   Dari luar, satu permintaan ber-`force` memicu penyusuran sampai
   `ASTADESA_MAX_ROWS` baris ke ASTA DESA; aplikasi pihak ketiga yang
   memasangnya di auto-refresh akan menjatuhkan server **orang lain**.
3. **Batas laju 60 permintaan/menit per IP.**
4. **503 bila sambungan ASTA DESA belum disetel**, bukan 200 berisi nol. Di dalam
   DPMD handler-nya toleran (halaman memunculkan petunjuk pemasangan); dari luar
   toleransi yang sama membuat dashboard Bupati memasang "0 keluarga terdata"
   sebagai angka resmi.

### 9.6 Memeriksa saat bermasalah

```bash
# Harus 200 dan berupa HTML (halaman petunjuk)
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' \
  -H 'Accept: text/html' https://dpmd.bogorkab.go.id/api/eksternal/asta-desa/ringkasan

# Tanpa kunci: 401. Kunci belum dipasang di server: 503.
curl -s https://dpmd.bogorkab.go.id/api/eksternal/asta-desa/ringkasan

# Dengan kunci
curl -s -H "X-API-Key: $ASTADESA_BUPATI_API_KEY" \
  https://dpmd.bogorkab.go.id/api/eksternal/asta-desa/ringkasan
```

| Balasan | Artinya |
| --- | --- |
| `503` + "belum dikonfigurasi di server" | `ASTADESA_BUPATI_API_KEY` kosong atau masih berupa kunci contoh |
| `503` + "Sambungan ke sumber data ASTA DESA belum disetel" | Kuncinya benar, tetapi `ASTADESA_IDENTITY`/`ASTADESA_TOKEN` yang kosong |
| `401` | Kunci tidak dikirim atau tidak cocok |
| `429` | Pihak penerima melewati 60 permintaan/menit |

### 9.7 `rincian_siap` — penanda yang WAJIB dibaca pihak penerima

Diverifikasi langsung ke produksi (7 Okt 2026, 191.433 baris sensus): tepat
setelah backend di-restart, `/ringkasan` membalas **200** dengan

```json
{ "total_sensus": 191433, "total_anggota_tercatat": 534881,
  "total_terbaca": 0, "total_desa": null, "berkoordinat": null,
  "rincian_dari": "ringkasan", "rincian_siap": false }
```

dan `/sebaran` membalas `titik: []` dengan `rincian_siap: false`.

Itu **bukan** galat dan bukan "tidak ada data". Rincian yang dihitung dari
seluruh baris baru ada setelah penyusuran ±958 halaman selesai — dan cache-nya
ada di memori proses, jadi **setiap restart backend (termasuk setiap deploy)
mengosongkannya**. Angka pokok (`total_sensus`, `total_anggota_tercatat`) tidak
ikut kosong: keduanya datang dari rekap ringkas ASTA DESA dan selalu terisi.

Konsekuensinya untuk Command Center Bupati: kalau `rincian_siap` tidak dibaca,
papan akan memampang **peta kosong dan grafik bernilai 0** setiap kali DPMD
melakukan deploy — persis jenis kekeliruan yang paling meyakinkan, karena
statusnya 200 dan tidak ada galat apa pun yang muncul.

Pola yang disarankan, dan yang disebut di halaman petunjuk:

| Komponen papan | Sumber | Kapan ditampilkan |
| --- | --- | --- |
| Kartu angka utama | `total_sensus`, `total_anggota_tercatat` | Selalu — keduanya selalu terisi |
| Rekap per kecamatan | `per_kecamatan` | Selalu (terisi di kedua mode; rincian `total_desa`/`berkoordinat` ikut `null` saat `rincian_dari: "ringkasan"`) |
| Peta sebaran, piramida usia, tren harian | `titik`, `piramida`, `tren` | Hanya bila `rincian_siap === true`; selain itu tampilkan keadaan memuat |
| Label "terakhir diperbarui" | `diambil_pada` | Selalu — jangan memakai waktu permintaan sendiri |

### 9.8 `sebagian` + `kurang_terbaca` — rincian tidak lengkap

Penyusuran bisa kehilangan halaman di sisi sumber. Terlihat langsung di log
produksi 7 Okt 2026:

```
[asta-desa] /sensuses: 174352 baris, 956 halaman, 1639 dtk, 84 halaman gagal
[asta-desa] /sensuses: 191446 baris, 958 halaman,  934 dtk
```

Penyusuran pertama kehilangan 84 halaman (±17.000 baris, 9%). `halaman_gagal`
sendiri **tidak dikirim** di respons — ia hanya masuk log. Yang dikirim adalah
akibatnya: `kurang = total_resmi − total_terbaca`, dan bila `kurang` melebihi
**1% dari total (minimal 25 baris)** maka `sebagian: true` menyala, dengan
besarannya di `kurang_terbaca`. Ambang 1% itu longgar dengan sengaja — selama
pendataan berjalan, paginasi OFFSET memang selalu menggeser satu-dua baris.

Jadi kehilangan sebesar itu **tidak lolos diam-diam**, asalkan pihak penerima
membaca `sebagian`. Kalau tidak dibaca, papan akan memampang rekap yang kurang
9% tanpa tanda apa pun — sementara `total_sensus` di kartu utama tetap benar,
sehingga selisihnya justru terlihat seperti kesalahan hitung.

