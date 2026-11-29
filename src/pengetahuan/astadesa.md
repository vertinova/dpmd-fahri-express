# ASTA DESA (Sensus Desa Presisi)

## Apa itu ASTA DESA / ASTA GEODESA dan siapa saja penggunanya
Kata kunci: asta desa, asta geodesa, sensus desa presisi, sensus, pendataan, aplikasi apa ini, peran, petugas, kader, operator desa, kecamatan, super admin, akun
Untuk: semua
ASTA DESA (di layar tertulis ASTA GEODESA) adalah aplikasi pendataan keluarga Kabupaten Bogor. Petugas/kader mengisi kuesioner per keluarga (kepala keluarga, anggota, kondisi rumah, foto, titik lokasi), lalu data diperiksa berjenjang.
Peran di aplikasi:
- Petugas/kader (enumerator, "surveyor"): mengisi dan memperbaiki kuesioner miliknya sendiri.
- Operator desa (verifikator desa): memeriksa, memverifikasi atau menolak kuesioner di desanya, memasang target KK desa dan membaginya ke petugas.
- Verifikator kecamatan: memantau data di kecamatannya (verifikasi tahap akhir ada di desa, kecamatan hanya memantau).
- Super admin: melihat semua data, mengelola akun, memindahkan wilayah, memantau pemakaian.
Dibuka lewat peramban (browser) di HP atau komputer, dan bisa dipasang di layar utama HP seperti aplikasi.
<!-- sumber: app/Providers/Filament/AdminPanelProvider.php, app/Models/User.php, app/Filament/Resources/Sensuses/Pages/ViewSensus.php -->

## Cara masuk (login) ke ASTA GEODESA
Kata kunci: login, masuk, cara masuk, username, kata sandi, password, captcha, verifikasi keamanan, ingat saya, tidak bisa login, halaman login
Untuk: semua
Tautan: /admin/login
1. Buka alamat aplikasi; halaman awal otomatis membawa ke halaman login berjudul "Selamat Datang" ("Masuk untuk melanjutkan pendataan desa.").
2. Isi "Username atau Email" (boleh salah satunya), lalu "Kata Sandi".
3. Baca kode huruf/angka (5 karakter) pada gambar, ketik di kolom "Verifikasi Keamanan". Bila gambar sulit dibaca, tekan "Ganti Kode".
4. Tekan "Masuk". Centang "Ingat saya" bila ingin tetap masuk di HP sendiri.
Akun hanya dibuat oleh admin; tidak ada tombol daftar sendiri. Akun harus punya peran (petugas, operator desa, kecamatan, atau admin) agar bisa masuk panel.
<!-- sumber: app/Filament/Pages/Auth/Login.php, app/Providers/Filament/AdminPanelProvider.php, routes/web.php -->

## Muncul "Kode captcha tidak cocok atau sudah kadaluarsa"
Kata kunci: captcha, kode tidak cocok, kadaluarsa, verifikasi keamanan, gambar kode, ganti kode, login gagal captcha, kode salah
Untuk: semua
Pesan lengkapnya: "Kode captcha tidak cocok atau sudah kadaluarsa. Silakan ganti kode baru."
Cara mengatasi:
1. Tekan "Ganti Kode" di sebelah label "Verifikasi Keamanan", lalu baca kode yang baru.
2. Ketik kode apa adanya (huruf besar/kecil tidak dibedakan, spasi di awal/akhir diabaikan). Kode berisi 5 karakter dan tidak memakai huruf/angka yang mudah tertukar seperti 0, O, 1, I, L.
3. Bila halaman login sudah lama terbuka, muat ulang halaman karena kode lama bisa kedaluwarsa.
4. Pastikan cookie/penyimpanan situs di HP tidak diblokir, karena kode disimpan di sesi peramban.
<!-- sumber: app/Filament/Pages/Auth/Login.php, app/Http/Controllers/CaptchaController.php -->

## Muncul "Username atau kata sandi salah" saat login
Kata kunci: username atau kata sandi salah, tidak bisa login, gagal masuk, password salah, akun tidak dikenal, terlalu banyak percobaan, akun belum ada
Untuk: semua
Pesan ini sengaja tidak menyebut mana yang salah.
Periksa berurutan:
1. Ketik ulang username (tanpa spasi tersasar) dan kata sandi.
2. Pastikan memakai username yang diberikan admin.
3. Bila akun baru atau baru direset, pakai kata sandi awal dari admin, lalu segera ganti lewat "Profil Saya".
4. Bila terlalu sering salah, panel membatasi percobaan; tunggu sebentar baru coba lagi.
5. Bila tetap gagal, minta super admin memeriksa akun dan mereset kata sandi (lihat topik "Lupa kata sandi").
Akun tanpa peran apa pun tidak bisa memakai panel.
<!-- sumber: app/Filament/Pages/Auth/Login.php, app/Models/User.php -->

## Lupa kata sandi, siapa yang mereset?
Kata kunci: lupa sandi, lupa password, reset password, ganti sandi, lupa kata sandi, minta reset, password hilang, tidak bisa masuk
Untuk: petugas/kader, operator desa, kecamatan
Ada dua jalur:
1. Mandiri: di halaman login tekan "Lupa kata sandi?" di atas kolom Kata Sandi, lalu ikuti tautan yang dikirim ke email akun. Catatan: email petugas sering dibuat otomatis dari username, jadi email bisa tidak sampai.
2. Lewat admin (paling andal): hubungi super admin. Hanya super admin yang punya tombol "Reset Password" di menu Users; akun super admin lain tidak ikut direset. Setelah direset, kata sandi kembali ke kata sandi awal yang diberitahukan admin. Masuk dengan kata sandi itu, lalu ganti di "Profil Saya" bagian "Kata sandi".
Operator desa tidak bisa mereset kata sandi petugas.
<!-- sumber: app/Filament/Pages/Auth/Login.php, app/Filament/Resources/Users/Actions/ResetPasswordAction.php, app/Providers/Filament/AdminPanelProvider.php -->

## Siapa yang membuat akun petugas, dan bisakah daftar sendiri?
Kata kunci: buat akun, akun baru, daftar, registrasi, minta akun, petugas baru, tambah petugas, tambah enumerator, akun kader
Untuk: operator desa, super admin
Tidak ada pendaftaran mandiri. Akun petugas (peran "surveyor") dibuat oleh admin/pengelola sistem: lewat menu Users (grup Admin) tombol buat baru, atau diimpor massal oleh tim teknis per desa.
Data akun petugas dan operator desa: username, email, nama, kata sandi, peran, serta Kecamatan dan "Desa / Kelurahan" (wajib untuk petugas dan operator desa; verifikator kecamatan wajib kecamatan). Wilayah ini menentukan desa tempat kuesioner petugas tersimpan dan data yang boleh dilihat.
Petugas baru belum punya jatah target: operator desa perlu membagi ulang target (lihat topik target KK).
Minta akun baru ke operator desa atau super admin; sebutkan nama, nomor WhatsApp, kecamatan dan desa tugas.
<!-- sumber: app/Filament/Resources/Users/Schemas/UserForm.php, app/Console/Commands/BuatEnumerator.php, app/Providers/Filament/AdminPanelProvider.php -->

## Cara mengganti kata sandi sendiri dan aturan kata sandi
Kata kunci: ganti kata sandi, ubah password, sandi baru, aturan sandi, minimal 12 karakter, profil saya, perbarui sandi, password lemah
Untuk: semua
Tautan: /admin/profile
1. Buka menu akun (kanan atas) lalu "Profil Saya", atau di HP petugas: Pengaturan > "Profil Saya".
2. Di bagian "Kata sandi" isi "Kata sandi saat ini", "Kata sandi baru", dan "Konfirmasi kata sandi baru".
3. Tekan "Perbarui", lalu konfirmasi "Ya, Perbarui" pada pertanyaan "Perbarui Kata Sandi?".
Aturan di produksi: minimal 12 karakter, berisi huruf besar dan kecil, angka, serta simbol, dan bukan kata sandi yang pernah bocor di internet. "Kata sandi saat ini" wajib diisi bila mengganti.
<!-- sumber: app/Filament/Pages/Auth/EditProfile.php, app/Providers/AppServiceProvider.php -->

## Mengubah profil; kenapa Kecamatan dan Desa tidak bisa diubah
Kata kunci: profil saya, ubah profil, ganti nama, nomor whatsapp, kecamatan terkunci, desa tidak bisa diganti, wilayah diatur admin, avatar, foto profil, NIP
Untuk: semua
Tautan: /admin/profile
Buka "Profil Saya", bagian "Informasi Pribadi": avatar, username, email, Nama Lengkap, NIP (opsional), No Whatsapp, No. Telepon, Kecamatan, Desa / Kelurahan. Tekan "Update" untuk menyimpan.
Catatan: No Whatsapp dipakai untuk verifikasi, pastikan nomor yang sama.
Untuk petugas, operator desa, dan verifikator kecamatan, isian Kecamatan dan Desa tampil abu-abu dengan keterangan "Wilayah diatur oleh admin." Wilayah menentukan data yang boleh dilihat dan desa tempat data tersimpan, jadi hanya admin yang boleh mengubahnya. Bila petugas pindah desa, minta super admin mengubah wilayah akun.
<!-- sumber: app/Filament/Pages/Auth/EditProfile.php, app/Models/User.php -->

## Memasang ASTA GEODESA di HP seperti aplikasi
Kata kunci: pasang aplikasi, install aplikasi, install sekarang, tambahkan ke layar utama, pwa, ikon di HP, aplikasi di hp, android, iphone, bagikan
Untuk: petugas/kader
Panel web bisa dipasang di HP tanpa toko aplikasi.
- Android/Chrome: di halaman login muncul kartu "Pasang Aplikasi ASTA GEODESA" dengan tombol "Install Sekarang". Tekan, lalu setujui. Bila kartu tidak muncul, pakai menu peramban "Pasang aplikasi"/"Tambahkan ke layar utama".
- iPhone (Safari): ketuk "Bagikan" di bawah layar, pilih "Tambahkan ke Layar Utama".
Setelah terpasang, buka dari ikon di layar utama. Bila sudah terpasang kartunya tidak tampil lagi. Tanpa sinyal, formulir kuesioner tetap bisa dibuka dan diisi (lihat topik "Isi kuesioner tanpa sinyal").
Tampilan petugas di HP: header berlogo dan menu bawah Beranda, Peta, Pesan, Pengaturan.
<!-- sumber: resources/views/filament/enumerator/pasang-aplikasi.blade.php, public/manifest.json, resources/views/filament/enumerator/kerangka.blade.php -->

## Notifikasi HP dan banner "Versi baru tersedia"
Kata kunci: notifikasi, aktifkan notifikasi, push, pesan masuk, versi baru, muat ulang, update aplikasi, tampilan lama, nanti saja
Untuk: petugas/kader
- Di Beranda dan Pesan muncul ajakan "Aktifkan notifikasi: Tahu langsung saat ada pesan atau kuesioner perlu revisi." Tekan "Aktifkan" lalu izinkan notifikasi di HP. Tombol silang menunda; ajakan muncul lagi setelah sekitar 3 hari.
- Notifikasi dikirim untuk pesan baru dan kuesioner yang perlu revisi.
- Banner "Versi baru tersedia: Muat ulang untuk memakai tampilan terbaru." berarti aplikasi sudah diperbarui. Tekan "Muat ulang". Aplikasi yang dibiarkan terbuka berhari-hari perlu dimuat ulang agar formulir terbaru dipakai.
Bila notifikasi tidak muncul, cek izin notifikasi peramban/aplikasi di pengaturan HP.
<!-- sumber: resources/views/filament/enumerator/kerangka.blade.php, app/Http/Controllers/AplikasiWebController.php -->

## Beranda petugas: apa saja yang tampil
Kata kunci: beranda, home, menu pintar sensus, capaian target, statistik, total kuesioner, anggota keluarga, bulan ini, desa tercakup, distribusi kecamatan, riwayat aktivitas, daftar kuesioner
Untuk: petugas/kader
Setelah masuk, petugas melihat "Selamat Datang, Surveyor ASTA GEODESA" dan:
- "Menu Pintar Sensus": kartu "Isi Sensus Baru" (Form Elektronik) dan "Draf Sensus" (jumlah draft tersimpan).
- Kartu merah "N kuesioner perlu revisi" bila ada yang dikembalikan operator desa; ketuk untuk melihat alasannya.
- "Capaian Target Sensus": "Tercapai: X dari Y kuesioner" dengan persen. Bila belum dibagi tertulis "Target belum diatur operator desa."
- Empat kartu: Total Kuesioner, Anggota Keluarga, Bulan Ini, Desa Tercakup.
- "Distribusi Kecamatan" dan "Riwayat Aktivitas" (kuesioner per bulan, 6 bulan terakhir).
- "Daftar Kuesioner Sensus" (20 terbaru) dengan tautan "Lihat semua".
Menu bawah: Beranda, Peta, Pesan, Pengaturan. Di Pengaturan ada "Profil Saya", "Semua Kuesioner Saya", dan "KELUAR SISTEM".
<!-- sumber: app/Filament/Widgets/BerandaEnumerator.php, resources/views/filament/widgets/beranda-enumerator.blade.php, resources/views/filament/pages/pengaturan.blade.php -->

## Mendata keluarga baru (petugas): langkah umum
Kata kunci: mendata keluarga, isi sensus baru, kuesioner baru, form elektronik, tambah data, input kk, cara mengisi, submit, wizard, langkah pendataan
Untuk: petugas/kader
Tautan: /admin/sensuses/create
1. Di Beranda tekan "Isi Sensus Baru" (atau menu Kuesioner lalu tombol buat baru). Judul halaman "Isi Kuesioner Sensus".
2. Isi tahap demi tahap lalu tekan Lanjut: "Lokasi & Waktu Pendataan", "1. Identitas Keluarga", "2. Sandang, Pangan, Papan", "3. Pendidikan & Budaya", "4. Kesehatan", "5. Pekerjaan & Sosial", "6. Kehidupan Sosial", "7. Hukum & HAM", "8 & 9. Lingkungan".
3. Isian bertanda wajib harus diisi sebelum pindah tahap. Draf tersimpan otomatis tiap pindah tahap.
4. Di tahap terakhir tekan "Submit". Kuesioner masuk dengan status "Menunggu Verifikasi Desa".
Wajib: tanggal pendataan, RT, RW, titik GPS pendataan, nama/NIK/tanggal lahir/jenis kelamin/alamat/No. KK kepala keluarga, titik rumah, foto rumah, serta Sumber Air Bersih, Karbohidrat, Protein Hewani, Protein Nabati.
Kecamatan dan desa otomatis terisi dan terkunci sesuai akun.
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php, app/Filament/Resources/Sensuses/Pages/CreateSensus.php -->

## Tahap "Lokasi & Waktu Pendataan": tanggal, wilayah, RT/RW
Kata kunci: lokasi administratif, tanggal pendataan, kecamatan, desa, rt, rw, alamat keluarga, wilayah terkunci, rt/rw salah, rt harus angka
Untuk: petugas/kader
- Tanggal Pendataan terisi hari ini; ubah bila perlu.
- Kecamatan dan Desa/Kelurahan terisi otomatis dari akun dan tidak bisa diganti (data selalu tersimpan di desa akun petugas). Akun yang wilayahnya belum diisi admin masih bisa memilih sendiri.
- Isi RT dan RW sesuai alamat keluarga yang didata, bukan RT/RW tempat tinggal petugas. Tulis angka 1 sampai 999; otomatis menjadi tiga angka (2 menjadi 002).
Pesan galat: "RT wajib diisi.", "RW wajib diisi.", "RT harus berupa angka 1 sampai 999." (juga untuk RW). RT/RW nol (0, 00, 000) ditolak karena tidak ada RT/RW bernomor nol.
Hasil disimpan seragam dalam bentuk "RT 002 / RW 006".
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php, app/Models/Sensus.php -->

## Titik GPS saat pendataan versus titik rumah
Kata kunci: titik gps, koordinat, latitude, longitude, lokasi saya, pilih di peta, titik rumah, titik pendataan, gps tidak muncul, izin lokasi, koordinat rumah
Untuk: petugas/kader
Ada dua titik berbeda:
1. "Titik GPS Saat Pendataan" (tahap pertama): posisi petugas ketika mendata; wajib; tidak tampil di peta. Tekan tombol GPS atau klik peta, atau isi Latitude/Longitude. Saat membuka kuesioner baru, peta mencoba mengambil GPS otomatis.
2. "Koordinat Rumah" (tahap "1. Identitas Keluarga" bagian C): titik rumah keluarga; wajib; inilah yang tampil di Peta dan halaman Lihat. Tidak dibatasi batas desa.
Cara: klik lokasi rumah di peta, tekan tombol "GPS", atau cari tempat di kotak "Cari lokasi" lalu "Cari". Tersedia tampilan "Peta" dan "Satelit".
Batas isian: Latitude -90 sampai 90, Longitude -180 sampai 180 (Kab. Bogor kira-kira lintang -6,9 sampai -6,2 dan bujur 106,4 sampai 107,3).
Bila GPS gagal: nyalakan Lokasi HP (akurasi tinggi), pindah ke tempat terbuka, tekan GPS lagi; bila "Izin lokasi ditolak", izinkan lokasi di pengaturan peramban. Setelah kuesioner tersimpan, titik GPS pendataan tidak bisa diubah di halaman Ubah; yang digeser adalah titik rumah.
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php, resources/views/filament/components/map-picker-rumah.blade.php -->

## Cek NIK kepala keluarga (tombol Cek)
Kata kunci: cek nik, nik ganda, nik sudah terdaftar, nik sudah pernah didata, isi otomatis, data kependudukan, nik 16 digit, tombol cek, nik tidak ditemukan
Untuk: petugas/kader
Di tahap "1. Identitas Keluarga", bagian "A. Kepala Keluarga", ketik NIK 16 angka lalu tekan ikon "Cek" (kaca pembesar) di ujung kolom NIK.
Hasil:
- "NIK ini sudah pernah didata": ditampilkan nama KK, desa, kecamatan, tanggal, dan petugas yang mendata. Tidak memblokir; pastikan bukan keluarga yang sama (bisa jadi memang revisi).
- "NIK belum pernah didata": data kependudukan (nama, tanggal lahir, jenis kelamin, No. KK, alamat, RT/RW, anggota keluarga) diisikan ke isian yang masih kosong; isian yang sudah diketik tidak ditimpa. Periksa kembali sebelum menyimpan.
- "NIK belum pernah didata. Data kependudukannya tidak ditemukan; isi secara manual."
- "NIK belum bisa dicek ke data kependudukan. Isi data secara manual, atau coba lagi nanti." (layanan data kependudukan sedang bermasalah, bukan berarti NIK salah.)
- "NIK harus 16 angka." bila panjang salah.
- "Terlalu sering cek NIK. Coba lagi sebentar lagi." (maksimal 15 cek per menit).
Cukup cek sekali per NIK.
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php, app/Http/Controllers/API/SensusController.php -->

## Mengisi data Kepala Keluarga dan No. Kartu Keluarga
Kata kunci: kepala keluarga, nama kk, nik, no kk, nomor kartu keluarga, 16 digit, tanggal lahir, jenis kelamin, agama, status perkawinan, pendidikan terakhir, disabilitas, alamat lengkap
Untuk: petugas/kader
Tahap "1. Identitas Keluarga", bagian "A. Kepala Keluarga". Wajib: Nama Kepala Keluarga, NIK (16 angka), Tanggal Lahir, Jenis Kelamin (Laki-laki/Perempuan), Alamat Lengkap, dan "No. Kartu Keluarga" (tepat 16 digit). Opsional: Tempat Lahir, Agama, Status Perkawinan (Belum Kawin, Kawin, Cerai Hidup, Cerai Mati), Pendidikan Terakhir, Disabilitas (Tidak, Fisik, Mental, Ganda, Netra, Rungu/Wicara).
Galat dari aplikasi HP: "No. Kartu Keluarga wajib diisi." dan "No. Kartu Keluarga harus 16 digit."
Aturan penting: No. KK/NIK yang sudah tersimpan tidak bisa tertimpa kosong atau nilai bertanda bintang (seperti 320101**********); sistem mempertahankan nilai lama.
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php, app/Http/Controllers/API/SensusController.php, app/Models/Sensus.php -->

## Mengisi Daftar Anggota Keluarga
Kata kunci: anggota keluarga, tambah anggota, hubungan dengan kk, suami istri, anak, orang tua, menantu, cucu, saudara, kepala keluarga muncul di anggota, hapus anggota
Untuk: petugas/kader
Tahap "1. Identitas Keluarga", bagian "B. Daftar Anggota Keluarga". Tambah satu baris per anggota (di HP offline: "+ Tambah Anggota Keluarga").
Tiap baris: nama (wajib bila baris dipakai), Hub. dg KK (Suami/Istri, Anak, Orang tua, Menantu, Cucu, Saudara, Lainnya), L/P, tanggal lahir, pendidikan terakhir, disabilitas.
Jangan memasukkan kepala keluarga sebagai anggota: baris yang namanya sama dengan kepala keluarga otomatis dibuang (pendidikan dan disabilitasnya dipindah ke isian kepala keluarga bila masih kosong). Pengecualian: Anak/Cucu yang lahir 12 tahun atau lebih setelah kepala keluarga tetap disimpan karena bisa saja senama.
Bila memakai tombol Cek NIK, daftar anggota terisi otomatis dari data kependudukan hanya bila daftarnya masih kosong.
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php, app/Models/SensusAnggota.php -->

## Mengunggah Foto Rumah (wajib), batas ukuran dan jumlah
Kata kunci: foto rumah, unggah foto, foto tampak luar, kamera, galeri, ukuran foto, maksimal 5 foto, foto gagal, foto wajib, foto tidak masuk, foto rumah wajib diunggah
Untuk: petugas/kader
Tahap "1. Identitas Keluarga", bagian "C. Koordinat Rumah & Foto": "Foto Rumah Tampak Luar (maks. 5 foto)". Foto rumah wajib untuk menyelesaikan kuesioner.
- Di HP tersedia tombol "Ambil Foto (Kamera)" (didahulukan) dan "Galeri".
- Maksimal 5 foto, tiap foto maksimal sekitar 10 MB, format JPEG/PNG/WebP. Foto otomatis diperkecil (sisi terpanjang 1920 piksel) sebelum diunggah agar hemat kuota; server juga memampatkan foto besar.
- Pesan dari aplikasi HP: "Foto rumah wajib diunggah." Bila ada foto yang gagal terunggah: "Data kuesioner tersimpan, tetapi N foto gagal diunggah. Mohon unggah ulang foto tersebut lewat menu ubah."
- Draf dari aplikasi HP boleh masuk tanpa foto, tetapi akan berstatus "Perlu Revisi" sampai foto dilengkapi lewat menu ubah. Kuesioner tanpa foto rumah tidak bisa diverifikasi.
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php, app/Filament/Forms/FotoSensus.php, config/images.php, app/Http/Controllers/API/SensusController.php -->

## Foto lingkungan dan foto infrastruktur (opsional)
Kata kunci: foto lingkungan, foto infrastruktur, dokumentasi, foto jalan, foto sekitar rumah, catatan lingkungan, maksimal 5
Untuk: petugas/kader
Di tahap "8 & 9. Lingkungan" ada "Foto Lingkungan (maks. 5 foto)" dan "Foto Infrastruktur (maks. 5 foto)". Keduanya opsional; aturan ukuran dan format sama dengan foto rumah (maks. 5 foto, sekitar 10 MB per foto, JPEG/PNG/WebP). Ada juga kotak "Catatan kondisi lingkungan".
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php -->

## Isi tahap 2 sampai 9 kuesioner (ringkasan pertanyaan)
Kata kunci: sandang pangan papan, pendidikan, kesehatan, pekerjaan, bansos, sosial, hukum, ham, lingkungan, pertanyaan kuesioner, isian apa saja, wajib diisi
Untuk: petugas/kader
- 2. Sandang, Pangan, Papan: status kepemilikan rumah, jenis bangunan/atap/lantai/dinding, luas lantai (m2, boleh desimal maks. 2 angka di belakang koma), penerangan, daya listrik, jamban, jumlah kamar, sumber air bersih dan minum, bahan bakar memasak, frekuensi makan, karbohidrat/protein, pakaian, aset rumah tangga. Wajib: Sumber Air Bersih, Karbohidrat, Protein Hewani, Protein Nabati.
- 3. Pendidikan & Budaya: jumlah anak usia sekolah (7-18 th), akses internet, fasilitas pendidikan, bahasa sehari-hari.
- 4. Kesehatan: penyakit kronis, ibu hamil, balita (0-5 th), lansia, jaminan kesehatan, faskes, Posyandu, sampah, cuci tangan.
- 5. Pekerjaan & Sosial: sumber pendapatan, status pekerjaan, pendapatan per bulan, bansos 3 tahun terakhir, BPJS Ketenagakerjaan, DTSEN/DTKS.
- 6. Kehidupan Sosial: organisasi desa, Musyawarah Desa, konflik sosial, kepercayaan pada aparat desa.
- 7. Hukum & HAM: dokumen kependudukan, tanpa KTP/akta, status tanah, sengketa lahan, KDRT.
- 8 & 9. Lingkungan: jalan, transportasi, toilet, drainase, risiko bencana/polusi, lahan pertanian, limbah cair, foto.
Isian jumlah (kamar, anak, balita, lansia) harus bilangan bulat.
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php -->

## Memilih "Lainnya (isi sendiri)" untuk bahan bakar dan sumber pendapatan
Kata kunci: lainnya, isi sendiri, bahan bakar memasak, sumber pendapatan, pekerjaan lainnya, sebutkan, biogas, ojek online
Untuk: petugas/kader
- Bahan Bakar Memasak Utama: pilihan Gas LPG 3kg, Gas LPG 12kg, Minyak Tanah, Kayu Bakar, Listrik, atau "Lainnya (isi sendiri)". Bila Lainnya, kotak "Sebutkan bahan bakar lainnya" wajib diisi (contoh: Biogas, Arang, Briket...), maksimal 255 karakter.
- Sumber Pendapatan Keluarga: Pertanian/Perkebunan, Peternakan/Perikanan, PNS/TNI/Polri, Pegawai Swasta, Buruh Harian, Pedagang/Wiraswasta, Konten Kreator, Pekerja Seni, Tidak Bekerja, atau "Lainnya (isi sendiri)". Bila Lainnya, kotak "Sebutkan pekerjaan/sumber pendapatan lainnya" wajib (contoh: Ojek online, Tukang bangunan...).
Teks yang diketik itulah yang tersimpan.
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusForm.php -->

## Simpan Draf dan melanjutkan draf (Draf Sensus)
Kata kunci: draf, draft, simpan draf, draf sensus, lanjutkan draf, draf tersimpan otomatis, hapus draf, belum selesai mengisi
Untuk: petugas/kader
Tautan: /admin/draf-sensus
- Saat mengisi, tombol "Simpan Draf" ada di bagian atas halaman. Draf juga tersimpan otomatis tiap pindah tahap ("Draf tersimpan otomatis"). Foto ikut tersimpan.
- Buka lagi lewat Beranda kartu "Draf Sensus" (judul halaman "Draf Sensus"). Tiap draf menampilkan nama KK, waktu, jumlah foto dan anggota. Ketuk untuk melanjutkan, tekan ikon tempat sampah untuk menghapus ("Hapus draf ini? Isian dan fotonya ikut terhapus.").
- Setelah kuesioner berhasil dikirim, draf-nya otomatis hilang.
- Draf berjudul "Revisi: ..." adalah perbaikan kuesioner yang dikembalikan, dibuka di formulir Ubah, bukan kuesioner baru.
- Draf yang tersimpan di server tidak ikut hilang bila HP diganti; draf di HP (mode tanpa sinyal) bisa hilang bila data peramban dihapus.
<!-- sumber: app/Filament/Resources/Sensuses/Pages/CreateSensus.php, app/Filament/Pages/DrafSensus.php, resources/views/filament/pages/draf-sensus.blade.php -->

## Mengisi kuesioner tanpa sinyal (mode offline)
Kata kunci: tanpa sinyal, offline, luring, tidak ada internet, isi kuesioner tanpa sinyal, tidak ada sinyal, hutan, daerah blank spot, draf di hp, terunggah otomatis
Untuk: petugas/kader
Syarat: aplikasi sudah dipasang di HP dan pernah dibuka saat ada sinyal.
1. Di Beranda > "Draf Sensus" tekan "Isi kuesioner tanpa sinyal" (atau bila tak ada koneksi, halaman "Tidak ada koneksi internet" punya tombol "Isi Kuesioner (Tanpa Sinyal)").
2. Tekan "+ Isi Kuesioner Baru". Isi langkah demi langkah dengan "Selanjutnya"/"Sebelumnya". Titik GPS bisa diambil tanpa sinyal asal GPS HP aktif ("Ambil Titik GPS").
3. Di langkah terakhir tekan "Simpan Draf". Draf tersimpan di HP dan terunggah otomatis begitu ada sinyal ("N draf dari HP terunggah").
4. Setelah terunggah, buka "Draf Sensus", lengkapi bila ada yang kurang, lalu kirim sebagai kuesioner. Pengiriman kuesioner tetap lewat formulir biasa dengan validasi lengkap; foto rumah wajib.
Bila ada isian wajib yang belum terisi muncul "Draf disimpan. Belum diisi: ...". Kuesioner "Perlu Revisi" juga bisa diperbaiki tanpa sinyal setelah sempat dimuat saat online. Meminta sinkron paling cepat tiap 2 menit.
<!-- sumber: resources/views/offline/kuesioner.blade.php, app/Http/Controllers/IsiOfflineController.php, public/sw.js, public/offline.html -->

## Draf di HP belum terunggah / peringatan "N draf belum terunggah"
Kata kunci: draf belum terunggah, draf hilang, draf menunggu sinyal, belum selesai diisi, memori penuh, gagal menyimpan di hp, sinkron draf
Untuk: petugas/kader
Arti pesan/lencana:
- "Menunggu sinyal untuk diunggah": draf sudah selesai dan akan terunggah otomatis saat online.
- "Belum selesai diisi": draf masih diisi; buka dan selesaikan lewat "Isi kuesioner tanpa sinyal".
- Peringatan "N draf belum terunggah / Draf masih tersimpan di HP ini. Buka "Isi kuesioner tanpa sinyal" saat sinyal bagus.": buka halaman itu saat sinyal baik agar terunggah.
- "Gagal menyimpan di HP. Memori HP mungkin penuh.": kosongkan memori HP.
Draf yang tertahan di HP hilang bila data peramban dihapus, jadi jangan membersihkan data aplikasi sebelum draf terunggah. Aplikasi meminta peramban tidak menghapus draf saat memori penuh. Hapus draf di HP lewat ikon tempat sampah dengan konfirmasi "Hapus draf ini dari HP? Isian dan fotonya ikut terhapus."
<!-- sumber: resources/views/offline/kuesioner.blade.php, resources/views/filament/enumerator/kerangka.blade.php -->

## Peta Titik Saya (tanpa sinyal) dan tombol Posisi saya
Kata kunci: peta titik saya, peta offline, posisi saya, titik rumah yang sudah didata, peta tanpa sinyal, legenda, selesai, menunggu desa, perlu revisi
Untuk: petugas/kader
Di halaman "Isi Kuesioner Sensus" (mode tanpa sinyal) tekan "Peta Titik Saya". Peta menampilkan titik rumah kuesioner milik petugas dengan warna status: Selesai, Menunggu desa, Perlu revisi, dan Draf di HP. Tombol "Posisi saya" menandai posisi saat ini dengan akurasinya; bila belum dapat titik muncul "GPS belum dapat titik. Pastikan GPS HP menyala."
Tanpa sinyal hanya area peta yang pernah dibuka saat ada sinyal yang tampil. Bila muncul "Peta belum tersimpan di HP ini. Buka "Peta Titik Saya" sekali saat ada sinyal.", buka dulu saat online.
<!-- sumber: resources/views/offline/kuesioner.blade.php, app/Http/Controllers/IsiOfflineController.php -->

## Arti status kuesioner (Menunggu, Selesai Verifikasi, Perlu Revisi)
Kata kunci: status, status data, menunggu verifikasi desa, selesai verifikasi, perlu revisi, menunggu desa, pending, verified, ditolak, sudah diverifikasi, arti status
Untuk: semua
- Menunggu Verifikasi Desa (kuning; di kartu HP tertulis "Menunggu Desa"): kuesioner baru masuk atau sudah diperbaiki, menunggu diperiksa operator desa.
- Perlu Revisi (merah): ditolak operator desa atau dikembalikan karena tidak lengkap (misalnya foto rumah atau No. KK belum ada). Alasannya tampil di halaman Lihat dan dikirim lewat Pesan.
- Selesai Verifikasi (hijau): sudah diverifikasi operator desa. Ini tahap akhir; kecamatan hanya memantau. Data terkunci bagi petugas.
- Menunggu Verifikasi Kecamatan: sisa alur lama dua tahap; diperlakukan sama dengan Selesai Verifikasi.
Urutan: petugas mengirim, status Menunggu Verifikasi Desa, operator desa memverifikasi (Selesai Verifikasi) atau menolak (Perlu Revisi); setelah petugas menyimpan perbaikan, status kembali Menunggu Verifikasi Desa. Verifikator kecamatan tidak melihat kolom status.
<!-- sumber: app/Models/Sensus.php, app/Filament/Resources/Sensuses/Tables/SensusesTable.php, app/Filament/Widgets/BerandaEnumerator.php -->

## Kuesioner saya "Perlu Revisi": cara memperbaiki (petugas)
Kata kunci: perlu revisi, dikembalikan, ditolak, alasan penolakan, perbaiki kuesioner, revisi, kuesioner dikembalikan, catatan penolakan, foto belum ada, kembali ke verifikator
Untuk: petugas/kader
1. Lihat pemberitahuan merah di Beranda ("N kuesioner perlu revisi") atau notifikasi HP "Kuesioner perlu revisi". Alasan juga masuk ke menu Pesan dari operator desa.
2. Buka kuesioner (Beranda > kartu merah, atau menu Kuesioner tab "Perlu Revisi"). Bagian "Perlu revisi dari verifikator desa" menampilkan catatan.
3. Tekan Ubah, perbaiki sesuai catatan (mis. foto rumah, titik lokasi, NIK), lalu simpan.
4. Begitu perbaikan tersimpan, status otomatis kembali "Menunggu Verifikasi Desa" untuk diperiksa ulang. Perbaikan yang hanya berupa unggah foto juga mengembalikannya.
Tanpa sinyal: kuesioner Perlu Revisi yang sudah sempat dimuat bisa diperbaiki lewat "Isi kuesioner tanpa sinyal" bagian "Perlu Revisi (N)", lalu terunggah sebagai draf "Revisi: ..." dan digabung ke formulir Ubah saat online; periksa lalu tekan Simpan.
<!-- sumber: app/Models/Sensus.php, app/Filament/Resources/Sensuses/Schemas/SensusInfolist.php, app/Filament/Resources/Sensuses/Pages/EditSensus.php -->

## Mengubah data kuesioner yang sudah dikirim
Kata kunci: ubah data, edit kuesioner, koreksi, salah ketik, perbaiki data, ubah nik, ubah foto, tombol ubah, tidak bisa diubah
Untuk: petugas/kader, operator desa
- Petugas: buka kuesioner miliknya (Kuesioner atau Beranda), tekan Ubah. Hanya kuesioner milik sendiri, dan hanya selama belum diverifikasi.
- Operator desa: boleh mengubah kuesioner di desanya selama berstatus Menunggu Verifikasi Desa. Untuk data yang sudah Selesai Verifikasi, tekan dulu "Batal Verifikasi".
- Yang tidak bisa diubah di halaman Ubah: titik "GPS Saat Pendataan"; kecamatan dan desa terkunci sesuai akun. Titik rumah bisa digeser di tahap "1. Identitas Keluarga" bagian C.
- Panel memberi peringatan bila pindah halaman sebelum menekan Simpan.
- Data lama yang belum punya titik, foto rumah, atau No. KK wajib dilengkapi saat diubah.
Pesan dari aplikasi HP bila ditolak: "Kuesioner sudah diverifikasi operator desa dan tidak bisa diubah lagi. Hubungi operator desa bila ada yang perlu dibetulkan." atau "Anda tidak memiliki hak akses untuk mengubah data ini."
<!-- sumber: app/Policies/SensusPolicy.php, app/Filament/Resources/Sensuses/Pages/EditSensus.php, app/Http/Controllers/API/SensusController.php, app/Providers/Filament/AdminPanelProvider.php -->

## Kenapa kuesioner terkunci dan tidak bisa diubah/dihapus
Kata kunci: terkunci, tidak bisa diubah, tidak bisa dihapus, sudah diverifikasi, tombol ubah hilang, tidak ada tombol hapus, hak akses, minta buka kunci
Untuk: petugas/kader
Begitu operator desa memverifikasi, kuesioner terkunci bagi petugas (tidak bisa diubah maupun dihapus) agar isi yang sudah disetujui tidak berubah diam-diam. Bila ada yang perlu dibetulkan, hubungi operator desa lewat menu Pesan: operator menekan "Batal Verifikasi" (status kembali Menunggu Verifikasi Desa), memperbaiki sendiri, lalu memverifikasi lagi.
Petugas juga hanya bisa membuka kuesioner buatannya sendiri; data petugas lain tidak tampil. Operator desa hanya melihat desanya, verifikator kecamatan hanya kecamatannya. Membuka data wilayah lain ditolak: "Anda tidak memiliki hak akses untuk melihat data wilayah lain."
<!-- sumber: app/Models/Sensus.php, app/Policies/SensusPolicy.php, app/Http/Controllers/API/SensusController.php -->

## Menghapus (mengarsipkan) kuesioner dan memulihkannya
Kata kunci: hapus kuesioner, arsipkan, arsip, pulihkan, kuesioner terhapus, salah input, data ganda, hapus permanen
Untuk: petugas/kader, super admin
Kuesioner tidak pernah dihapus permanen; hanya diarsipkan.
- Di halaman Ubah tekan "Arsipkan" (konfirmasi "Arsipkan kuesioner"; hasil "Kuesioner diarsipkan"). Di daftar, pilih beberapa lalu "Arsipkan terpilih". Kuesioner yang sudah Selesai Verifikasi dilewati untuk petugas.
- Pemulihan hanya oleh super admin/admin: filter "Arsip" (Tanpa arsip, Termasuk arsip, Hanya arsip) lalu tombol "Pulihkan" / "Pulihkan dari arsip" / "Pulihkan terpilih".
- Aplikasi HP: "Data kuesioner berhasil dihapus." (diarsipkan). Ditolak bila sudah diverifikasi ("Kuesioner sudah diverifikasi operator desa dan tidak bisa dihapus.") atau akun verifikator ("Verifikator tidak memiliki hak akses untuk menghapus data.").
Tombol Arsipkan bisa tidak tampil bila akun tidak diberi izin hapus oleh admin.
<!-- sumber: app/Policies/SensusPolicy.php, app/Filament/Resources/Sensuses/Pages/EditSensus.php, app/Filament/Resources/Sensuses/Tables/SensusesTable.php, app/Http/Controllers/API/SensusController.php -->

## Mencari dan menyaring daftar kuesioner
Kata kunci: cari kuesioner, pencarian, filter, saring, cari nik, cari nama kk, tanggal pendataan, rt rw, enumerator, menu kuesioner, daftar kuesioner, tab
Untuk: petugas/kader, operator desa, kecamatan
Tautan: /admin/sensuses
Menu: grup "Sensus Desa" > "Kuesioner" (petugas juga lewat Beranda atau Pengaturan > "Semua Kuesioner Saya").
- Kolom pencarian: "Cari nama KK, NIK, atau desa". Pencarian NIK dicocokkan dari digit awal, jadi beberapa digit depan cukup; teks tanpa angka tidak mencocokkan NIK.
- Tab operator desa: "Perlu Verifikasi", "Perlu Revisi", "Semua Data". Tab petugas: "Semua Data", "Perlu Revisi".
- Filter: Status Data, Enumerator, Nama KK, Filter Desa (verifikator kecamatan), Tanggal Pendataan (Dari/Sampai Tanggal), Filter RT / RW (contoh 001 atau 1), Arsip (admin).
Daftar hanya memuat data dalam cakupan akun. Petugas melihat tampilan kartu satu kolom seperti aplikasi HP; ketuk kartu untuk membuka detail.
Tombol NIK bisa disalin dari kolom NIK.
<!-- sumber: app/Filament/Resources/Sensuses/Tables/SensusesTable.php, app/Filament/Resources/Sensuses/Pages/ListSensuses.php -->

## Halaman detail kuesioner (Lihat) dan Log Aktivitas
Kata kunci: lihat kuesioner, detail kuesioner, log aktivitas, riwayat perubahan, siapa mengubah, tab identitas, hunian pangan, koordinat rumah, dokumentasi
Untuk: semua
Buka dengan ikon/tombol Lihat. Judul untuk petugas "Detail Kuesioner Sensus". Isi dibagi tab: Identitas & Keluarga, Hunian & Pangan, Pendidikan & Budaya, Kehidupan Sosial, Perlindungan Hukum & HAM, Kesehatan, Pekerjaan & Jaminan Sosial, Infrastruktur & Lingkungan. Titik rumah dan foto ada di "Koordinat Rumah & Dokumentasi".
Di atas halaman ada sub-menu Lihat, Ubah, dan "Log Aktivitas" (riwayat pembuatan, perubahan status, verifikasi, penolakan, pembatalan verifikasi, pemindahan wilayah).
Tombol di header sesuai peran: Ubah, "Lanjut Verifikasi", "Tolak", "Batal Verifikasi" (operator desa), "Pindahkan Wilayah" (super admin), "Pulihkan dari arsip" (admin).
<!-- sumber: app/Filament/Resources/Sensuses/Schemas/SensusInfolist.php, app/Filament/Resources/Sensuses/Pages/ViewSensus.php, app/Filament/Resources/Sensuses/Pages/SensusActivities.php -->

## Memverifikasi kuesioner (operator desa): tombol Lanjut Verifikasi
Kata kunci: verifikasi, lanjut verifikasi, verifikator desa, operator desa, setujui, ya verifikasi, memverifikasi data, cara verifikasi, antrean verifikasi
Untuk: operator desa
1. Buka menu Kuesioner, tab "Perlu Verifikasi", pilih data, tekan Lihat dan periksa isi serta foto.
2. Bila perlu, perbaiki lewat Ubah (hanya selama status Menunggu Verifikasi Desa).
3. Tekan "Lanjut Verifikasi", lalu "Ya, Verifikasi" pada "Konfirmasi Verifikasi" ("Verifikasi desa adalah tahap akhir; kecamatan hanya memantau.").
4. Muncul "Verifikasi Berhasil: Status verifikasi data kuesioner berhasil diperbarui." Status menjadi Selesai Verifikasi.
Syarat: kuesioner harus berstatus Menunggu Verifikasi Desa, punya foto rumah, dan target KK desa sudah dipasang serta dibagi ke semua petugas. Bila belum, tombol tidak memverifikasi dan membuka pop-up target (lihat topik target KK).
<!-- sumber: app/Filament/Resources/Sensuses/Pages/ViewSensus.php, app/Support/TargetKk.php -->

## Muncul "Foto rumah belum ada" saat verifikasi
Kata kunci: foto rumah belum ada, tidak bisa diverifikasi, kuesioner tanpa foto, foto hilang, tolak, draf tanpa foto, verifikasi gagal
Untuk: operator desa, petugas/kader
Pesan: "Foto rumah belum ada. Kuesioner tanpa foto rumah tidak bisa diverifikasi. Gunakan "Tolak" agar enumerator melengkapi fotonya."
Kuesioner dari draf aplikasi HP bisa masuk tanpa foto, dan otomatis dikembalikan ke petugas berstatus Perlu Revisi dengan catatan bahwa foto rumah (atau No. KK) tidak ikut terkirim dan harus dilengkapi lewat menu ubah.
- Operator desa: tekan "Tolak", isi alasan, kirim.
- Petugas: buka kuesioner Perlu Revisi, Ubah, unggah foto rumah (Ambil Foto/Galeri), simpan. Status kembali Menunggu Verifikasi Desa.
<!-- sumber: app/Filament/Resources/Sensuses/Pages/ViewSensus.php, app/Models/Sensus.php -->

## Menolak kuesioner dan mengembalikan ke petugas (Tolak)
Kata kunci: tolak, menolak kuesioner, kembalikan ke enumerator, alasan penolakan, perlu revisi, catatan penolakan, kirim revisi
Untuk: operator desa
1. Di halaman Lihat kuesioner berstatus Menunggu Verifikasi Desa, tekan "Tolak" (modal "Tolak & kembalikan ke enumerator").
2. Isi "Alasan penolakan / yang harus diperbaiki" (wajib, maksimal 1000 karakter). Contoh: "Foto rumah belum ada, titik lokasi kosong, NIK kepala keluarga salah."
3. Tekan "Ya, Tolak". Muncul "Kuesioner Dikembalikan"; status menjadi Perlu Revisi.
Alasan dikirim otomatis ke petugas lewat menu Pesan (dan notifikasi HP), berisi nama KK, RT/RW, tanggal input, dan alasan. Setelah petugas menyimpan perbaikan, kuesioner kembali ke antrean "Perlu Verifikasi".
Bila muncul "Kuesioner tidak dapat ditolak: Status data sudah berubah", muat ulang halaman.
<!-- sumber: app/Filament/Resources/Sensuses/Pages/ViewSensus.php, app/Models/Sensus.php -->

## Batal Verifikasi (operator desa)
Kata kunci: batal verifikasi, batalkan verifikasi, salah verifikasi, buka kunci data, ubah data terverifikasi, menunggu verifikasi desa lagi
Untuk: operator desa
Pakai bila data yang sudah Selesai Verifikasi perlu dikoreksi.
1. Buka halaman Lihat kuesioner, tekan "Batal Verifikasi".
2. Konfirmasi "Batalkan Verifikasi Desa" > "Ya, Batalkan". Status kembali "Menunggu Verifikasi Desa" sehingga data bisa diubah lalu diverifikasi ulang.
3. Muncul "Verifikasi Dibatalkan".
Kejadian dicatat di Log Aktivitas. Bila muncul "Verifikasi tidak dapat dibatalkan: Status data sudah berubah", muat ulang halaman karena status sudah diubah pihak lain.
<!-- sumber: app/Filament/Resources/Sensuses/Pages/ViewSensus.php -->

## Memasang target KK desa dan membaginya ke petugas (operator desa)
Kata kunci: target kk, pasang target, atur target, bagi target, bagi rata, pop up target, jatah petugas, rab proposal, simpan & gas, nanti dulu deh
Untuk: operator desa
Pop-up target muncul otomatis saat belum lengkap (juga lewat tombol "Atur target" di kartu "Capaian Target KK").
1. Langkah "1 Target": isi target KK desa untuk tahun berjalan (1 sampai 1.000.000), harus sesuai RAB proposal. Tekan lanjut.
2. Langkah "2 Bagi tim": beri tiap petugas jatahnya; petugas yang tidak turun lapangan boleh 0. Tombol "Bagi rata aja" membagi rata. Total bagian harus sama persis dengan target desa ("Pas banget! Semua udah kebagian").
3. Tekan "Simpan & gas!". Layar "Mantul! Target udah kepasang" muncul; tekan "Sip, lanjut kerja!".
Pesan galat: "Targetnya minimal 1 KK ya, maksimal sejuta. Coba cek lagi angkanya." dan "Jumlah bagian enumerator belum pas sama target desa. Samain dulu, nanti baru bisa disimpan."
"Nanti dulu deh" menutup pop-up selama sesi itu. Bila ada petugas baru, muncul peringatan "Ada enumerator yang belum kebagian target nih"; tekan "Atur sekarang" dan bagi ulang.
<!-- sumber: app/Livewire/IsiTargetKk.php, resources/views/livewire/isi-target-kk.blade.php, app/Support/TargetKk.php, resources/views/filament/widgets/capaian-target.blade.php -->

## Verifikasi tertahan: "Eits, tahan dulu!" (target belum dipasang)
Kata kunci: tombol verifikasi tidak jalan, verifikasi tertahan, eits tahan dulu, target belum dipasang, target belum dibagi, tidak bisa verifikasi, pop up target muncul terus
Untuk: operator desa
Selama target desa belum dipasang dan belum habis terbagi ke semua petugas desa, tombol "Lanjut Verifikasi" tidak memverifikasi apa pun, tetapi membuka pop-up target dengan pesan "Eits, tahan dulu! Verifikasi baru kebuka setelah target desa dipasang dan dibagi ke semua enumerator."
Solusi: pasang target desa, bagi ke semua petugas hingga totalnya sama dengan target, lalu "Simpan & gas!". Tombol verifikasi langsung terbuka ("Tombol verifikasi udah kebuka"). Bila ada akun petugas baru di desa, jatahnya kosong sehingga verifikasi tertahan lagi sampai pembagian diatur ulang.
<!-- sumber: app/Support/TargetKk.php, app/Filament/Resources/Sensuses/Pages/ViewSensus.php, resources/views/livewire/isi-target-kk.blade.php -->

## Desa ditangguhkan: semua akun tidak bisa beraktivitas
Kata kunci: desa ditangguhkan, ditangguhkan, akun tidak bisa dipakai, semua aktivitas dihentikan, target tidak sesuai rab, dibekukan, tidak bisa input, 403
Untuk: operator desa, petugas/kader, super admin
Pesan: "Desa kamu ditangguhkan karena target KK belum sesuai RAB proposal. Semua aktivitas dihentikan sampai operator desa membetulkan targetnya di panel web."
- Efeknya: semua akun desa (operator dan petugas, panel maupun aplikasi HP) hanya bisa membuka Dasbor, profil, dan keluar. Aplikasi HP menerima 403 dengan pesan di atas. Petugas melihat layar "{desa} ditangguhkan" dengan tombol Keluar.
- Pemulihan oleh operator desa: buka pop-up target, betulkan angkanya sesuai RAB, lalu simpan. Angka yang sama ditolak ("Angkanya masih sama. Betulkan dulu targetnya sesuai RAB proposal."). Setelah tersimpan, penangguhan lepas dan semua akun bisa dipakai lagi.
- Hanya super admin yang menangguhkan atau mencabut penangguhan (halaman Rekap Target KK, konfirmasi "Ya, Tangguhkan" / "Ya, Cabut"); mencabut tidak mengubah target.
<!-- sumber: app/Support/TargetKk.php, app/Http/Middleware/TahanDesaDitangguhkan.php, app/Livewire/IsiTargetKk.php, app/Filament/Pages/RekapTargetKk.php -->

## Target saya belum dibagi / "Target belum diatur operator desa" (petugas)
Kata kunci: target belum dibagi, target kamu belum dibagi, capaian target, jatah target, target petugas, persen target, target belum diatur
Untuk: petugas/kader
Jatah target petugas ditentukan operator desa. Bila belum dibagi, Beranda menulis "Target belum diatur operator desa." dan kartu capaian menampilkan "Target kamu belum dibagi: Operator desa belum ngebagi target buat kamu. Colek operator desanya ya...". Hubungi operator desa lewat menu Pesan agar target dibagi.
Capaian = jumlah kuesioner yang diinput petugas pada tahun berjalan dibanding jatahnya, bukan berdasarkan tanggal pendataan yang diketik. Hari dan tahun dihitung menurut waktu WIB.
<!-- sumber: app/Support/TargetKk.php, resources/views/filament/widgets/capaian-target.blade.php, resources/views/filament/widgets/beranda-enumerator.blade.php -->

## Menu Pesan: chat petugas dan operator desa
Kata kunci: pesan, chat, hubungi operator desa, hubungi verifikator, kirim pesan, obrolan, belum dibaca, lampiran, notifikasi pesan
Untuk: petugas/kader, operator desa
Tautan: /admin/pesan
Menu "Pesan" (menu bawah di HP, sidebar di layar lebar; lencana merah = jumlah belum dibaca) hanya untuk petugas dan operator desa.
- Petugas: daftar kontak berjudul "Hubungi verifikator desa" (operator desa di desanya). Operator: "Mulai chat dengan enumerator" (petugas di desanya). Percakapan lama juga tampil.
- Ketik di "Tulis pesan…" (maks. 5000 karakter), kirim. Pesan kosong ditolak: "Tulis pesannya dulu." Tombol "← Semua pesan" kembali ke daftar. Halaman menyegarkan diri tiap 15 detik.
- Bila belum ada percakapan: "Pesan dari verifikator desa, termasuk alasan kuesioner perlu revisi, akan muncul di sini."
- Chat yang sama dipakai aplikasi HP, jadi riwayat saling terlihat.
Akun tanpa isian kecamatan/desa tidak punya daftar kontak desa.
<!-- sumber: app/Filament/Pages/Pesan.php, resources/views/filament/pages/pesan.blade.php, app/Http/Controllers/API/ChatController.php -->

## Dasbor operator desa: angka yang tampil
Kata kunci: dasbor, dashboard, angka dasbor, menunggu verifikasi, total kuesioner, bulan ini, minggu ini, desa tercakup, hasil survei harian, enumerator teratas, kuesioner terbaru, operator desa
Untuk: operator desa
Dasbor desa memuat (sesuai desa akun):
- Kartu: Total Kuesioner ("Data tersimpan di {desa}"), Bulan Ini, Minggu Ini (sejak hari Senin), Desa Tercakup, dan "Menunggu Verifikasi" dengan keterangan "X dari Y sudah diverifikasi".
- "Capaian Target KK {tahun}": persen, Terkumpul, Sisa target, dengan tab Hari ini / Minggu / Bulan / Tahun; tombol "Atur target" dan tautan "Rekap per desa" (bila boleh).
- Kartu progres tiap petugas di desa.
- Grafik "Hasil Survei Harian (Senin - Minggu) - Desa {desa}".
- "10 Enumerator Teratas ({desa})" dengan tautan "Lihat semua enumerator" ke halaman "Hasil Survei per Enumerator" (kolom Nama, Username, Kecamatan, Desa, Kuesioner; tombol "Lihat KK" menampilkan kepala keluarga yang didata petugas itu).
- Tabel "Kuesioner Terbaru" (Tanggal, Kepala Keluarga, NIK, Kecamatan, Desa, RT/RW, Enumerator, Anggota) dengan tautan "Buka daftar kuesioner".
Angka diperbarui otomatis; kartu capaian disimpan sementara sekitar 1 menit, jadi perubahan baru terlihat setelah itu.
<!-- sumber: app/Filament/Widgets/SensusStatsWidget.php, app/Filament/Widgets/CapaianTargetWidget.php, app/Filament/Widgets/SensusPerEnumeratorChart.php, app/Filament/Widgets/SensusRecentTable.php, app/Filament/Pages/HasilEnumerator.php -->

## Dasbor verifikator kecamatan: angka yang tampil
Kata kunci: dasbor kecamatan, dashboard kecamatan, desa tercakup, enumerator aktif, 10 desa teratas, hasil per desa, target kecamatan, rekap target kk, kecamatan memantau
Untuk: kecamatan
Verifikator kecamatan melihat data seluruh desa di kecamatannya (hanya memantau, kolom status tidak ditampilkan):
- Kartu: Total Kuesioner ("Data tersimpan di Kecamatan {nama}"), Bulan Ini, Minggu Ini, Desa Tercakup, dan "Enumerator Aktif" ("Petugas yang datanya sudah masuk").
- "Capaian Target KK {tahun}": jumlah target desa-desa di kecamatan itu. Hanya kuesioner dari desa yang sudah memasang target yang dihitung, supaya persen tidak menyesatkan.
- Grafik "10 Desa Teratas" dengan tautan "Lihat semua desa" ke "Hasil Survei per Desa".
- Halaman "Target KK" (Rekap Target KK {tahun}): target dan capaian tiap desa di kecamatan, diperbarui tiap menit.
- Peta Sebaran terbatas kecamatannya, tabel "Kuesioner Terbaru", dan daftar Kuesioner dengan filter Desa.
Tidak ada grafik harian dan per enumerator untuk verifikator kecamatan.
<!-- sumber: app/Support/CakupanDasbor.php, app/Support/TargetKk.php, app/Filament/Widgets/SensusStatsWidget.php, app/Filament/Pages/RekapTargetKk.php, app/Filament/Pages/HasilWilayah.php -->

## Dasbor dan Rekap Target KK untuk super admin
Kata kunci: dasbor super admin, desa pasang target, rekap target kk, 10 kecamatan teratas, hasil per wilayah, sekabupaten, capaian kabupaten, seluruh kabupaten
Untuk: super admin
Super admin melihat seluruh kabupaten:
- Kartu Total Kuesioner ("Seluruh data yang tersimpan"), Bulan Ini, Minggu Ini, "Kecamatan Tercakup", dan "Desa Pasang Target" (jumlah desa yang sudah memasang target dari seluruh desa, per tahun).
- "Capaian Target KK {tahun}" sekabupaten: jumlah target semua desa yang sudah memasang; kelurahan tidak ikut dijumlah.
- "10 Kecamatan Teratas" dengan tautan "Lihat semua kecamatan" ke "Hasil per Wilayah" (kecamatan, desa/kelurahan, jumlah kuesioner).
- Menu "Target KK" > "Rekap Target KK {tahun}": tabel target dan capaian tiap desa sekabupaten, diperbarui tiap menit, dengan tombol Tangguhkan / Cabut penangguhan per desa.
Capaian dihitung dari kuesioner yang DIINPUT pada tahun berjalan (bukan tanggal pendataan yang diketik), menurut waktu WIB.
<!-- sumber: app/Filament/Widgets/SensusStatsWidget.php, app/Support/TargetKk.php, app/Filament/Pages/RekapTargetKk.php, app/Filament/Pages/HasilWilayah.php -->

## Peta Sebaran (menu Web GIS): cara memakai
Kata kunci: peta sebaran, peta, web gis, layer, filter peta, cari aset, lokasi saya, cetak peta a3, titik rumah di peta, titik tidak muncul, satelit, peta kosong
Untuk: semua
Tautan: /admin/map
Menu "Peta Sebaran" ada di grup "Web GIS" (petugas lewat menu bawah "Peta"). Halaman harus dimuat penuh; bila peta kosong, muat ulang halaman.
- Panel kiri punya tiga tab: Layer (nyalakan/matikan layer peta dan atur transparansi), Info (keterangan titik atau area yang diklik), dan Filter (kecamatan "Semua Kecamatan", tanggal, dan lainnya). Kotak "Cari aset..." mencari di peta.
- Tombol "Temukan Lokasi Saya (GPS)" memusatkan peta ke posisi Anda; "Cetak Peta (A3)" mencetak.
- Isi peta: titik rumah kuesioner (hanya yang punya titik rumah). Petugas melihat titiknya sendiri, operator desa desanya, verifikator kecamatan kecamatannya. Super admin melihat sebaran jumlah per kecamatan. NIK di peta hanya 6 digit awal (sisanya disamarkan).
- Layer "Administrasi Kecamatan" tidak tampil untuk petugas dan operator desa.
Titik tidak muncul biasanya karena titik rumah kosong atau di luar rentang yang wajar (lihat topik "Koordinat salah").
<!-- sumber: app/Filament/Pages/Map.php, resources/views/filament/pages/map.blade.php -->

## Koordinat salah atau titik rumah tidak muncul di peta
Kata kunci: koordinat salah, titik tidak muncul, lat lon tertukar, titik kosong, latitude longitude, titik di luar, peta kosong, koordinat dikosongkan, desimal
Untuk: petugas/kader, operator desa
- Latitude harus -90 sampai 90 dan Longitude -180 sampai 180; pakai titik sebagai desimal (misal -6.5944 dan 106.7892), bukan koma. Jangan memasukkan NIK atau angka bulat tanpa desimal.
- Untuk Kab. Bogor lintang kira-kira -6,9 sampai -6,2 dan bujur 106,4 sampai 107,3. Latitude dan Longitude yang tertukar dikoreksi otomatis bila terkirim dari aplikasi HP.
- Koordinat yang mustahil dikosongkan otomatis agar kuesioner tetap tersimpan; akibatnya kuesioner itu tidak punya titik di peta. Perbaiki lewat Ubah: geser titik di "Koordinat Rumah" atau isi ulang angkanya.
- Bila GPS belum dapat titik: nyalakan Lokasi HP akurasi tinggi, pindah ke tempat terbuka, tekan GPS lagi.
Titik rumah wajib: "Titik koordinat rumah wajib diisi." Titik GPS pendataan wajib: "Titik lokasi wajib diisi. Aktifkan GPS lalu ambil lokasi."
<!-- sumber: app/Http/Controllers/API/SensusController.php, app/Filament/Resources/Sensuses/Schemas/SensusForm.php, catatan-untuk-tim-mobile.md -->

## Batas deliniasi desa untuk titik lokasi
Kata kunci: deliniasi, batas desa, di luar batas desa, titik lokasi ditolak, titik di luar desa, geofence, poligon desa, wilayah boleh diisi, batas wilayah, 100 meter
Untuk: petugas/kader, operator desa, super admin
Aplikasi HP menguji apakah titik lokasi petugas berada di dalam batas "deliniasi" desanya. Deliniasi adalah poligon wilayah yang boleh diisi: batas desa dilebarkan 100 meter, dan untuk desa tertentu digambar lebih lebar; desa bertetangga boleh saling menimpa. Batasnya dipasang tim data di server, jadi berubah tanpa perlu memperbarui aplikasi.
- Formulir web tidak menolak titik: titik rumah "tidak dibatasi wilayah desa" dan titik GPS pendataan tidak diuji terhadap batas desa di server.
- Bila di aplikasi HP titik ditolak padahal masih di dalam desa: periksa akurasi GPS (tempat terbuka, Lokasi akurasi tinggi), tunggu GPS stabil, lalu coba lagi; laporkan ke admin dengan nama desa dan lokasi bila tetap ditolak. Dugaan sementara tim: yang diuji adalah posisi GPS HP, bukan titik yang dipilih di peta (belum dipastikan).
Batas desa untuk peta dan batas deliniasi adalah dua hal berbeda.
<!-- sumber: docs/BATAS-DELINIASI.md, catatan-untuk-tim-mobile.md, app/Filament/Resources/Sensuses/Schemas/SensusForm.php -->

## Kuesioner masuk ke desa/kecamatan yang salah, atau kecamatan tidak dikenal
Kata kunci: desa salah, kecamatan salah, salah wilayah, masuk desa lain, pindahkan wilayah, kecamatan tidak punya desa, cibinong, desa tetangga, wilayah tidak cocok
Untuk: petugas/kader, operator desa, super admin
- Kuesioner petugas selalu disimpan di desa dan kecamatan akun petugas (desa yang dipilih di aplikasi diganti otomatis). Jadi bila desa tugas berubah, minta super admin mengubah wilayah akun.
- Pesan: "Kecamatan {nama} tidak memiliki desa sehingga tidak termasuk wilayah pendataan ASTA DESA." Pendataan hanya untuk kecamatan yang punya desa (Cibinong seluruhnya kelurahan, tidak termasuk).
- Memindahkan kuesioner yang sudah salah masuk hanya oleh super admin: tombol "Pindahkan Wilayah" (baris daftar/halaman Lihat, atau massal). Isi Kecamatan tujuan, Desa / kelurahan tujuan, RT / RW dan Alamat (kosongkan bila tidak berubah), dan "Alasan pemindahan" (wajib, 10 sampai 500 karakter). Status kembali "Menunggu Verifikasi Desa" dan tercatat di Log Aktivitas. Hasil: "Kuesioner dipindahkan".
- Galat: "Wilayah tujuan tidak dikenal" atau "Tidak ada yang dipindahkan: Wilayah tujuan sama dengan wilayah sekarang."
<!-- sumber: app/Models/Sensus.php, app/Filament/Resources/Sensuses/Actions/PindahWilayah.php, app/Http/Controllers/API/SensusController.php -->

## Kuesioner gagal terkirim dari aplikasi HP: arti kode galat
Kata kunci: gagal kirim, gagal, error, aplikasi hp, 422, 429, 503, 500, 401, validasi gagal, sesi habis, server sibuk, terlalu banyak permintaan, upload gagal
Untuk: petugas/kader
- "Validasi gagal: ..." (422): ada isian yang salah atau kurang; pesan menyebut isian pertama yang bermasalah (mis. "No. Kartu Keluarga harus 16 digit.", "Titik koordinat rumah wajib diisi."). Perbaiki isian lalu kirim ulang; jangan terus mengulang tanpa memperbaiki.
- 401 "Kredensial tidak ditemukan.": username atau kata sandi salah, atau sesi habis; masuk ulang.
- 429 (terlalu banyak permintaan): membuka daftar, peta, dan statistik dibatasi 120 per menit per akun; tunggu sebentar, jangan menyegarkan berulang.
- 503: server sedang diperbarui sekitar satu menit; tunggu lalu coba lagi, jangan dianggap sesi habis.
- 500 "Terjadi kesalahan pada server saat menyimpan data.": coba lagi nanti; bila terus berulang hubungi admin dengan nama KK dan jam kejadian.
- 403 "Desa kamu ditangguhkan...": lihat topik desa ditangguhkan.
Bila kuesioner tersimpan tanpa foto atau No. KK: "...BELUM ADA. Kuesioner dikembalikan (Perlu Revisi); lengkapi lewat menu ubah." Isian jumlah wajib bilangan bulat; luas lantai boleh desimal.
<!-- sumber: app/Http/Controllers/API/SensusController.php, app/Http/Controllers/API/Auth/AuthController.php, catatan-untuk-tim-mobile.md, app/Http/Middleware/TahanDesaDitangguhkan.php -->

## "NIK sudah terdaftar" atau keluarga yang sama didata dua kali
Kata kunci: nik sudah terdaftar, nik ganda, data ganda, keluarga sudah didata, duplikat, nik sudah ada, didata petugas lain, nik sudah pernah didata
Untuk: petugas/kader, operator desa
Pesan "NIK ini sudah pernah didata" (web) atau "NIK sudah terdaftar dalam data kuesioner." (aplikasi HP) berisi nama KK, desa, kecamatan, tanggal, dan petugas yang sudah mendata. Sistem hanya memperingatkan, tidak memblokir; mungkin ini memang perbaikan.
- Petugas: pastikan keluarganya sama atau bukan. Bila sama dan sudah didata petugas lain, jangan input lagi; hubungi operator desa lewat Pesan.
- Operator desa: cari NIK di Kuesioner (kolom pencarian, beberapa digit awal cukup) untuk memastikan; data ganda bisa diarsipkan oleh pemiliknya, atau minta super admin. NIK yang sudah tersimpan tidak bisa tertimpa kosong.
Hanya NIK 16 digit yang bisa dicek.
<!-- sumber: app/Http/Controllers/API/SensusController.php, app/Filament/Resources/Sensuses/Schemas/SensusForm.php, app/Filament/Resources/Sensuses/Tables/SensusesTable.php -->

## Super admin: mengelola akun (menu Users), masuk sebagai, hapus, ekspor
Kata kunci: kelola akun, menu users, buat akun, hapus akun, masuk sebagai, impersonate, reset password massal, export excel, export pdf, daftar akun, roles, peran
Untuk: super admin
Tautan: /admin/users
Menu "Users" (grup Admin) berisi daftar akun dengan pencarian, filter Role, dan filter wilayah (Kecamatan, Desa).
- Buat/ubah akun: tab Details (username, email, nama, WhatsApp, telepon, kata sandi, Kecamatan, Desa) dan tab Roles. Kecamatan wajib untuk petugas, operator desa, dan verifikator kecamatan; Desa wajib untuk petugas dan operator desa. Kata sandi kosong saat ubah = tidak berubah.
- "Reset Password": satu akun (konfirmasi "Ya, reset") atau massal lewat pilihan baris; akun super admin dilewati.
- "Masuk sebagai user ini" / "Masuk sebagai": melihat tampilan akun petugas/operator; tidak bisa untuk sesama super admin.
- "Export" > "Export Excel" atau "Export PDF" untuk daftar akun sesuai filter; PDF dibatasi 1000 akun ("Data terlalu banyak untuk PDF"), persempit filter atau pakai Excel.
Di panel tidak ada ekspor data kuesioner; ekspor yang ada hanya daftar akun.
<!-- sumber: app/Filament/Resources/Users/Tables/UsersTable.php, app/Filament/Resources/Users/Schemas/UserForm.php, app/Filament/Resources/Users/Pages/ListUsers.php, app/Filament/Resources/Users/Actions/ResetPasswordAction.php -->

## Super admin: Pemakaian Aplikasi petugas
Kata kunci: pemakaian aplikasi, pakai web atau hp, sudah pindah ke web, masih aplikasi hp, tidak aktif 7 hari, terpasang, pantau petugas, monitor pemakaian
Untuk: super admin
Tautan: /admin/pemakaian-aplikasi
Menu "Pemakaian Aplikasi" (grup Admin; judul "Pemakaian Aplikasi Enumerator") memantau apakah petugas sudah memakai versi web. Kolom: Enumerator, Desa, Status, "Aplikasi HP terakhir", "Web terakhir", dan "Terpasang" (pernah dibuka dari ikon layar utama). Dihitung dari 7 hari terakhir.
Status: "Sudah pindah ke web", "Pakai keduanya", "Masih aplikasi HP", "Tidak aktif 7 hari". Bisa disaring dengan filter Status. Hanya super admin yang melihat halaman ini.
<!-- sumber: app/Filament/Pages/PemakaianAplikasi.php, app/Http/Controllers/AplikasiWebController.php -->

## Hak akses per peran: siapa boleh apa
Kata kunci: hak akses, peran, role, izin, akses ditolak, 403, tidak punya akses, menu tidak muncul, siapa boleh, kenapa menu hilang
Untuk: semua
- Petugas: hanya kuesioner buatannya; Beranda, Draf Sensus, Peta, Pesan, Pengaturan. Tidak bisa mengubah atau menghapus yang sudah diverifikasi.
- Operator desa: kuesioner di desanya; verifikasi, tolak, batal verifikasi; target KK desa; Pesan; dasbor desa.
- Verifikator kecamatan: memantau kuesioner dan peta di kecamatannya, rekap target per desa; tidak memverifikasi.
- Super admin: semua data; kelola akun; pindahkan wilayah; pulihkan arsip; tangguhkan desa; Pemakaian Aplikasi.
Akun tanpa peran panel tidak bisa masuk. Menu yang tidak muncul biasanya karena peran tidak mengizinkan; hak lain (peran admin, pengelola, pengawas, pemantau) diatur super admin lewat menu Roles. Membuka data wilayah lain ditolak ("Anda tidak memiliki hak akses ...", halaman 403). Hubungi super admin bila peran perlu diubah.
<!-- sumber: app/Models/User.php, app/Policies/SensusPolicy.php, app/Support/Wilayah.php, app/Support/CakupanDasbor.php -->

