# FORBASI

## Mendaftar akun baru di FORBASI
Kata kunci: daftar akun, registrasi, buat akun, bikin akun, sign up, daftar forbasi, daftar klub, daftar pelatih, daftar juri, daftar penyelenggara, username sudah terdaftar, email sudah terdaftar
Untuk: semua
Tautan: /register
1. Buka https://forbasi.or.id lalu klik "Daftar" (atau buka halaman /register).
2. Langkah 1 "Akun": isi Username (tanpa spasi, minimal 3 karakter), Email, Password (minimal 6 karakter), Konfirmasi password. Klik "Lanjut Pilih Role".
3. Langkah 2 "Role": pilih salah satu: "Klub / Anggota" (pengajuan KTA dan kegiatan klub), "Penyelenggara" (pengajuan perizinan event), "Pelatih" (akun lisensi pelatih), atau "Juri" (akun lisensi juri). Klik tombol "Buat Akun ... & Masuk".
4. Setelah berhasil, Anda langsung masuk. Detail akun bisa dilengkapi setelah login.
Pesan galat yang sering muncul:
- "Username sudah terdaftar": pilih username lain (username dicek di seluruh jenis akun).
- "Email sudah terdaftar": email itu sudah dipakai akun lain; satu email untuk satu akun.
- "Format email tidak valid", "Password dan konfirmasi tidak cocok", "Password minimal 6 karakter", "Username tidak boleh mengandung spasi".
Akun Pengcab (cabang), Pengprov/Pengda (provinsi), dan PB tidak didaftarkan sendiri lewat halaman ini; akun itu dibuat oleh pengurus di atasnya/admin.
<!-- sumber: backend/src/controllers/authController.js, frontend/src/pages/auth/Login.jsx -->

## Login ke akun FORBASI dan masalah login
Kata kunci: login, masuk, tidak bisa login, gagal login, username atau password salah, akun dinonaktifkan, lupa username, tidak bisa masuk, error login, sesi berakhir, kembali ke login
Untuk: semua
Tautan: /login
1. Buka https://forbasi.or.id dan klik "Masuk" (halaman /login).
2. Isi Username dan Password, lalu klik tombol masuk. Muncul "Login berhasil!" lalu Anda diarahkan ke dasbor sesuai peran: klub/anggota ke /anggota, Pengcab ke /pengcab, Pengprov ke /pengda, PB ke /pb, penyelenggara ke /penyelenggara, pelatih/juri ke /license-user.
Pesan galat:
- "Username dan password wajib diisi": ada kolom kosong.
- "Username atau password salah": cek ketikan (huruf besar/kecil). Bila lupa password, pakai "Lupa password".
- "Akun Anda sedang dinonaktifkan. Hubungi PB FORBASI.": akun dikunci oleh PB; hubungi PB lewat Helpdesk/kontak resmi.
- "Akun PB tidak dapat login melalui subdomain regional. Silakan gunakan domain utama.": akun PB hanya boleh masuk lewat situs utama.
- "Akun tidak ditemukan di FORBASI Pusat. Pastikan akun sudah terdaftar.": muncul pada masuk lewat situs regional (SSO) bila akun belum ada di pusat.
Bila sesi habis, sistem meminta login ulang; masuk kembali saja.
<!-- sumber: backend/src/controllers/authController.js, frontend/src/pages/auth/Login.jsx -->

## Lupa password dan cara reset
Kata kunci: lupa password, lupa sandi, reset password, reset sandi, ganti password lupa, link reset, email reset tidak masuk, link reset kedaluwarsa, token reset tidak valid
Untuk: semua
1. Di halaman Masuk klik "Lupa password".
2. Isi Username dan Email akun (harus pasangan yang sama dengan yang terdaftar), lalu kirim.
3. Cek email (juga folder spam). Anda menerima email berjudul "Reset Password FORBASI" berisi tombol "Reset Password". Link berlaku 30 menit dan hanya bisa dipakai sekali.
4. Klik link, isi "Password baru" (minimal 6 karakter) dan "Konfirmasi password", simpan. Lalu login dengan password baru.
Pesan galat:
- "Email tidak terdaftar untuk username tersebut": username dan email tidak cocok.
- "Ditemukan lebih dari satu akun dengan username dan email tersebut. Hubungi admin FORBASI."
- "Gagal mengirim email reset password. Hubungi admin FORBASI." atau "Konfigurasi email reset password belum lengkap...": gangguan pengiriman email, hubungi admin.
- "Link reset password tidak valid atau sudah kedaluwarsa" / "...sudah pernah digunakan": minta link baru.
- "Password dan konfirmasi tidak cocok", "Password minimal 6 karakter".
<!-- sumber: backend/src/controllers/authController.js (forgotPassword, resetPassword), frontend/src/pages/auth/Login.jsx -->

## Mengganti password dan melengkapi profil wajib
Kata kunci: ganti password, ubah password, ganti sandi, password lama salah, password default, wajib ganti password, lengkapi profil, nama pengelola, alamat sekretariat
Untuk: semua
- Ganti password saat sudah login: masukkan password lama dan password baru (minimal 6 karakter). Galat: "Password lama salah", "Password baru minimal 6 karakter", "Password lama dan baru wajib diisi".
- Akun Pengcab dan Pengprov (Pengda) yang dibuat admin memakai password awal bawaan. Selama masih memakai password bawaan, sistem mewajibkan ganti password dulu sebelum bisa memakai fitur lain.
- Akun Pengcab, Pengprov, dan PB juga wajib melengkapi profil sekretariat: Nama Pengelola, Nomor Telepon, dan Alamat Sekretariat. Selama ketiganya kosong, akun belum bisa dipakai penuh. Isi lewat menu "Profil".
<!-- sumber: backend/src/controllers/authController.js (changePassword, mustChangeDefaultPassword), backend/src/utils/profileCompletion.js -->

## Mengajukan KTA (Kartu Tanda Anggota) klub
Kata kunci: ajukan KTA, daftar KTA, bikin KTA, buat KTA, kartu anggota, KTA klub, pengajuan KTA, submit KTA, upload SK, logo klub, cara dapat KTA
Untuk: anggota/klub
Tautan: /anggota/kta/submit
1. Login sebagai klub/anggota (/anggota). Di bilah bawah buka tab "Ajukan" (hanya tampil bila belum ada pengajuan aktif).
2. Isi form: Nama Klub*, Provinsi*, Kota/Kabupaten*, Alamat Sekretariat (maks 45 karakter), Nama Ketua, Nama Sekolah* (bukan sekolah: isi tanda "-"), Nama Pelatih, Nama Manajer, No. HP (hanya angka, mis. 08xxxxxxxxxx).
3. Unggah berkas: "SK Pendirian Klub"* (JPG/PNG/PDF), "Logo Klub"* (JPG/PNG), "AD/ART/SK" (opsional; JPG/PNG/PDF). Maksimal 2 MB per berkas; logo besar dikecilkan otomatis oleh aplikasi sebelum dicek.
4. Klik kirim. Muncul "Pengajuan KTA berhasil dikirim!". Pantau di tab "Tracking".
Pesan galat:
- "Field wajib belum diisi: ..." : lengkapi kolom bertanda *.
- "Anda sudah memiliki pengajuan KTA yang sedang aktif. Tidak dapat mengajukan KTA baru."
- "Alamat sekretariat tidak boleh lebih dari 45 karakter."
- "No. HP hanya boleh berisi angka."
- "File ... terlalu besar ... Maksimal 2MB." atau "Format file tidak didukung. Gunakan JPG, PNG, WebP, atau PDF."
- "Kota/Kabupaten tidak sesuai dengan provinsi. Silakan pilih wilayah ulang."
<!-- sumber: frontend/src/pages/kta/KtaSubmitForm.jsx, backend/src/controllers/ktaController.js (submitApplication), backend/src/middleware/upload.js -->

## Alur verifikasi KTA dan arti status pengajuan
Kata kunci: status KTA, KTA pending, approved pengcab, approved pengda, approved pb, kta terbit, tracking KTA, KTA lama diproses, kapan KTA jadi, tahapan KTA, re-review pengda, diajukan ulang
Untuk: anggota/klub
Pengajuan melewati 3 tingkat berurutan: Pengcab, lalu Pengda (provinsi), lalu PB (pusat). Lihat di tab "Tracking".
- Pending: pengajuan terkirim, menunggu verifikasi Pengcab.
- Approved Pengcab: disetujui Pengcab, diteruskan ke Pengda.
- Approved Pengda: disetujui Pengda, diteruskan ke PB.
- Approved PB: disetujui PB; muncul tagihan iuran. KTA diterbitkan setelah pembayaran lunas.
- KTA Terbit: KTA resmi aktif, bisa dilihat/diunduh.
- Ditolak Pengcab / Ditolak Pengda / Ditolak PB: ditolak di tingkat itu; alasan tampil di tab "Ajukan" di atas form.
- Diajukan Ulang (resubmit ke Pengda) dan Re-review Pengda: berkas yang pernah ditolak sedang diteruskan/ditinjau ulang oleh Pengda.
Lama proses bergantung pada pengurus tiap tingkat; sistem tidak menetapkan batas waktu.
<!-- sumber: backend/src/controllers/ktaController.js (updateStatus), frontend/src/pages/dashboard/AnggotaDashboard.jsx -->

## KTA ditolak: kenapa dan cara mengajukan ulang
Kata kunci: KTA ditolak, rejected, alasan penolakan, ajukan ulang KTA, perbaiki KTA, resubmit, kenapa ditolak, ditolak pengcab, ditolak pengda, ditolak pb
Untuk: anggota/klub
1. Buka tab "Ajukan". Alasan penolakan (dari pengurus yang menolak) tampil di atas form, bertuliskan status seperti "Ditolak Pengcab". Bila kosong tertulis "Tidak ada alasan spesifik."
2. Form sudah terisi data lama. Perbaiki data yang salah dan unggah ulang hanya berkas yang perlu diganti; berkas lama tetap dipakai bila tidak diganti.
3. Kirim lagi. Muncul "Pengajuan ulang KTA berhasil dikirim!". Pengajuan diproses dari awal.
Penolakan di tingkat mana pun (Pengcab, Pengda, PB) boleh diajukan ulang oleh klub. Alasan umum yang perlu dicek: berkas SK/logo tidak jelas, data wilayah salah, nama klub/sekolah tidak sesuai. Alasan pastinya hanya diketahui dari catatan penolak; bila tidak jelas, tanyakan ke Pengcab/Pengda lewat Helpdesk.
<!-- sumber: backend/src/controllers/ktaController.js (RESUBMITTABLE_KTA_STATUSES), frontend/src/pages/dashboard/AnggotaDashboard.jsx -->

## Membayar iuran KTA lewat QRIS
Kata kunci: bayar KTA, iuran KTA, QRIS, bayar QRIS, tagihan KTA, pembayaran KTA, bayar ulang, transaksi kedaluwarsa, biaya admin, berapa biaya KTA, midtrans
Untuk: anggota/klub
1. Setelah status "Approved PB", sistem otomatis membuat tagihan QRIS. Buka tab "Tracking": muncul kotak "Menunggu pembayaran" dengan "Total tagihan".
2. Klik "Bayar QRIS", lalu bayar dengan aplikasi e-wallet/mobile banking yang mendukung QRIS.
3. Setelah "Pembayaran lunas", KTA diterbitkan otomatis ("KTA sedang diterbitkan").
Biaya: iuran KTA mengikuti ketetapan PB (bawaan Rp100.000) ditambah biaya admin QRIS Rp5.500. Total tagihan yang tampil itulah yang dibayar.
Bila tagihan kedaluwarsa (kotak berubah "Transaksi kedaluwarsa", masa berlaku sekitar 23 jam): klik "Bayar Ulang" untuk tagihan baru.
KTA tidak bisa terbit sebelum pembayaran lunas ("KTA tidak dapat diterbitkan sebelum pembayaran lunas"). Bila sudah bayar tetapi belum terbit, tunggu beberapa saat lalu muat ulang; bila tetap belum, buat tiket Helpdesk dengan bukti bayar.
<!-- sumber: backend/src/controllers/ktaController.js, backend/src/utils/ktaPaymentGateway.js, frontend/src/pages/dashboard/AnggotaDashboard.jsx -->

## Melihat, mengunduh KTA, masa berlaku, dan verifikasi keaslian
Kata kunci: unduh KTA, download KTA, lihat KTA, cetak KTA, masa berlaku KTA, KTA habis, barcode KTA, cek keaslian KTA, verifikasi KTA, KTA aktif, KTA kedaluwarsa
Untuk: anggota/klub
- Setelah status "KTA Terbit", klik "Lihat KTA" di dasbor/tab Profil untuk membuka dan mengunduh PDF KTA.
- Masa berlaku: sampai 31 Desember pada tahun KTA diterbitkan (tab Profil menampilkan "Berlaku s.d."). Setelah lewat, status menjadi "Masa aktif habis" dan muncul tombol "Perpanjang KTA".
- Setiap KTA punya kode/barcode unik. Siapa saja dapat memeriksa keaslian di halaman verifikasi (alamat /verify/<kode>) dengan memindai barcode di KTA: tampil nama klub, pelatih, manajer, wilayah, tanggal terbit, dan apakah aktif atau dinonaktifkan beserta alasannya. Kode yang tidak ada menampilkan "KTA tidak ditemukan".
- Badge "KTA Aktif" berarti terbit dan belum kedaluwarsa/dinonaktifkan.
<!-- sumber: backend/src/controllers/ktaController.js (getByBarcode, isExpiredIssuedKta), frontend/src/pages/dashboard/AnggotaDashboard.jsx, frontend/src/pages/public/VerifyKta.jsx -->

## Memperpanjang KTA yang sudah habis masa berlaku
Kata kunci: perpanjang KTA, perpanjangan KTA, KTA expired, KTA habis, renew KTA, KTA tahun baru, ajukan perpanjangan, perpanjang kta klub, kta kadaluarsa
Untuk: anggota/klub
1. Setelah lewat 31 Desember tahun terbit, di bilah bawah tab "Ajukan" berganti menjadi "Perpanjang" (bertanda titik).
2. Buka, baca "Data akan disalin dari KTA terakhir dan langsung masuk ke alur verifikasi", klik "Ajukan Perpanjangan". Muncul "Perpanjangan KTA berhasil diajukan".
3. Perpanjangan tidak perlu verifikasi ulang Pengcab dan Pengda; langsung masuk ke PB (status Approved Pengda), lalu bayar iuran seperti pengajuan biasa.
Galat:
- "KTA masih aktif, belum perlu diperpanjang."
- "Anda masih memiliki pengajuan KTA yang sedang berjalan."
- "Data KTA lama belum lengkap. Update data KTA terlebih dahulu sebelum perpanjangan."
- "Data persetujuan Pengcab/Pengda pada KTA lama tidak lengkap. Hubungi admin untuk perpanjangan."
<!-- sumber: backend/src/controllers/ktaController.js (renewApplication), frontend/src/pages/dashboard/AnggotaDashboard.jsx -->

## Memverifikasi pengajuan KTA (Pengcab, Pengda, PB)
Kata kunci: verifikasi KTA, setujui KTA, tolak KTA, approve KTA, review pengajuan KTA, pengajuan KTA masuk, terbitkan KTA, bukan wilayah pengcab anda, konfigurasi KTA belum lengkap
Untuk: pengcab, pengprov, PB
Menu "Pengajuan KTA" di dasbor masing-masing. Buka pengajuan (Detail KTA), periksa data dan berkas, lalu setujui atau tolak (penolakan wajib alasan lewat kotak "Tolak Pengajuan" > "Alasan Penolakan").
- Pengcab: memproses pengajuan berstatus pending (atau yang ditolak sebelumnya) dari kota/kabupaten wilayahnya; setuju menjadi Approved Pengcab.
- Pengda (Pengprov): memproses pengajuan yang sudah disetujui Pengcab dari provinsinya; setuju menjadi Approved Pengda.
- PB: menyetujui yang sudah disetujui Pengda; setuju menjadi Approved PB, tagihan QRIS dibuat otomatis, lalu KTA terbit setelah lunas.
Syarat sebelum bisa menyetujui: "Konfigurasi KTA" tingkat Anda harus lengkap (nama Ketua Umum dan tanda tangan), kalau tidak muncul "Konfigurasi KTA ... belum lengkap (nama ketua umum & tanda tangan)".
Galat lain: "Pengajuan ini bukan wilayah Pengcab Anda" / "...Pengda Anda" (di luar wilayah), "Transisi status tidak valid" (status pengajuan sudah berubah, muat ulang).
<!-- sumber: backend/src/controllers/ktaController.js (updateStatus), frontend/src/pages/kta/KtaDetail.jsx -->

## Mengatur Konfigurasi KTA (tanda tangan, stempel, iuran)
Kata kunci: konfigurasi KTA, tanda tangan KTA, stempel KTA, nama ketua umum, iuran KTA, nominal iuran, setting KTA, tanda tangan digital, sekretaris pengda, konfigurasi belum lengkap
Untuk: pengcab, pengprov, PB
Menu "Konfigurasi KTA" (bagian bawah menu samping). Wajib diisi sebelum menyetujui pengajuan KTA.
1. Isi "Nama Ketua Umum" (wajib).
2. "Tanda Tangan": gambar langsung di kotak tanda tangan, atau unggah gambar PNG/JPG (maks 5MB). Pratinjau "Preview di KTA" menunjukkan posisi di kartu ("KTA Penuh" / "Perbesar TTD").
3. "Gambar Stempel" (bila ada kolomnya): JPG/PNG maks 2MB. Kosongkan bila tidak ingin mengubah.
4. Khusus PB: "Nominal Iuran KTA" (minimum Rp1.000, bawaan Rp100.000) yang otomatis ditagihkan saat PB menyetujui pengajuan.
5. Khusus Pengprov: "Nama Sekretaris" dan "Tanda Tangan Sekretaris" untuk surat rekomendasi (event dan Kejurnas); tidak dicetak di KTA.
6. Klik "Simpan". Muncul "Konfigurasi KTA berhasil disimpan".
Galat: "Nama Ketua Umum wajib diisi", "Gambar tanda tangan terlebih dahulu", "Format harus PNG atau JPG", "Ukuran file maksimal 5MB".
<!-- sumber: frontend/src/pages/config/KtaConfigPage.jsx, backend/src/controllers/ktaConfigController.js -->

## Menonaktifkan atau mengaktifkan kembali KTA yang sudah terbit
Kata kunci: nonaktifkan KTA, KTA dinonaktifkan, aktifkan kembali KTA, blokir KTA, cabut KTA, KTA tidak aktif, alasan penonaktifan, cabut kta, kta dinonaktifkan pengcab
Untuk: pengcab, pengprov, PB
1. Buka Detail KTA dari menu "KTA Terbit" (atau daftar anggota), lalu pilih tombol nonaktifkan.
2. Isi "Alasan Penonaktifan" (wajib; contoh: "Klub sudah tidak aktif / data tidak valid"), konfirmasi. Muncul "KTA berhasil dinonaktifkan".
3. Untuk mengaktifkan lagi, buka KTA yang sama dan pilih aktifkan kembali: "KTA berhasil diaktifkan kembali".
Hanya KTA berstatus terbit yang bisa dinonaktifkan, dan hanya oleh pengurus yang wilayahnya sesuai ("KTA ini bukan wilayah Anda" bila di luar wilayah). KTA yang dinonaktifkan tampil nonaktif beserta alasannya pada halaman verifikasi publik.
Galat: "Alasan penonaktifan wajib diisi", "Hanya KTA yang sudah terbit yang dapat dinonaktifkan", "KTA ini sudah dinonaktifkan", "KTA ini dalam keadaan aktif".
<!-- sumber: backend/src/controllers/ktaController.js (deactivateKta, reactivateKta), frontend/src/pages/kta/KtaDetail.jsx -->

## Alur Kejurnas secara keseluruhan (siapa melakukan apa)
Kata kunci: kejurnas, kejuaraan nasional, alur kejurnas, cara ikut kejurnas, daftar kejurnas, syarat ikut kejurnas, undangan kejurnas, peserta utama, peserta tambahan, peserta undangan
Untuk: semua
Kejurnas tidak didaftar sendiri oleh klub. Urutannya:
1. PB membuat event dan kategori Kejurnas (biaya, kuota per Pengprov, batas tim per klub). Panitia mengisi info event, jadwal, paket pendukung.
2. Pengprov (Pengda) melengkapi "Berkas Kontingen" lalu mengajukan klub ber-KTA aktif di provinsinya ke kategori tertentu.
3. PB menyetujui atau menolak pengajuan.
4. Klub yang disetujui menerima undangan di tab "Event" (notifikasi "Undangan Kejurnas"), lalu mengisi formulir (pelatih, manajer, 16-18 pembaris, surat) dan membayar lewat QRIS.
5. Klub yang formulirnya lengkap dan sudah lunas langsung resmi menjadi peserta; tidak ada persetujuan PB kedua.
Jenis peserta: Utama (memakai kuota Pengprov), Tambahan (daftar tunggu, ditetapkan PB setelah pendaftaran ditutup), Undangan (diajukan seperti Utama tetapi di luar kuota).
Informasi publik event ada di https://kejurnas.forbasi.or.id (halaman /kejurnas) dan daftar tim di /kejurnas/teams.
<!-- sumber: backend/src/routes/kejurnas.js, backend/src/controllers/kejurnasAlurController.js, backend/src/utils/kejurnasAturan.js -->

## Pengprov: melengkapi Berkas Kontingen sebelum mengajukan klub ke Kejurnas
Kata kunci: berkas kontingen, SK kontingen, berita acara kejurda, status kejurda pengda, rekap nilai kejurda, belum melaksanakan kejurda, maks 3 tim, berkas terkunci, pengda kejurnas
Untuk: pengprov
Tautan: /pengda/kejurnas
Menu "Kejuaraan" > "Kejurnas" di dasbor Pengprov, bagian "Berkas Kontingen".
1. Pilih "Status Kejurda Pengda": "Sudah melaksanakan Kejurda" (kuota Utama mengikuti kategori) atau "Belum melaksanakan Kejurda" (paling banyak 3 tim Utama per kategori).
2. Unggah "Berita Acara Hasil Kejurda" (atau "Berita Acara Seleksi Daerah" bila belum Kejurda)* dan "SK Pengda tentang Anggota Kontingen"*. "Rekapitulasi Nilai Kejurda" opsional. Format JPG/PNG/WebP/PDF, maks 10MB.
3. Klik "Simpan berkas". Muncul "Berkas kontingen tersimpan".
Pengajuan klub tidak bisa dilakukan sebelum ketiganya lengkap: "Lengkapi Berkas Kontingen dulu: status Kejurda Pengda, Berita Acara Hasil Kejurda/Seleksi, dan SK Pengda tentang Anggota Kontingen."
Berkas dikunci setelah batas waktu ubah: "Batas waktu ubah berkas sudah lewat. Berkas Kontingen tidak bisa diubah lagi." Mengubah ke "Belum Kejurda" ditolak bila sudah ada kategori berisi lebih dari 3 tim Utama; batalkan kelebihannya dulu.
<!-- sumber: backend/src/controllers/kejurnasAlurController.js (simpanBerkasPengda), frontend/src/pages/kejurnas/KejurnasPengajuanPanel.jsx -->

## Pengprov: mengajukan klub ke Kejurnas dan membatalkan pengajuan
Kata kunci: ajukan klub kejurnas, pengajuan kejurnas, kuota kejurnas, kuota penuh, klub belum punya KTA aktif, peringkat daerah, batalkan pengajuan, peserta utama tambahan undangan
Untuk: pengprov
Tautan: /pengda/kejurnas
1. Di Kejurnas, pada kategori yang diinginkan klik "Ajukan klub" lalu pilih jenis: "Utama", "Tambahan", atau "Undangan".
2. Cari klub ("Cari nama klub, sekolah, atau kota...") dari provinsi Anda. Isi "Nama tim (opsional)" dan "Catatan untuk PB (opsional)"; untuk Tambahan wajib isi peringkat klub di Kejurda/Seleksi Daerah.
3. Kirim. Pengajuan berstatus menunggu PB.
Syarat dan galat:
- Klub harus punya KTA aktif: "<klub> belum punya KTA aktif".
- "Klub ini bukan dari provinsi Anda".
- "Kuota Peserta Utama ... untuk provinsi Anda sudah penuh (x/y tim). Ajukan sebagai Peserta Tambahan bila masih ada klub lain."
- Satu klub satu tim per kategori kecuali kategori yang membolehkan beberapa tim.
- "Pengajuan klub ke Kejurnas sedang ditutup PB." / "Batas waktu pengajuan klub ke Kejurnas sudah lewat." / "PB belum membuka event Kejurnas."
Pembatalan: tombol "Batalkan" (status menunggu) atau "Hapus" (ditolak). Yang sudah disetujui PB tidak bisa dibatalkan dari sini: "Hubungi PB FORBASI."
<!-- sumber: backend/src/controllers/kejurnasAlurController.js (ajukanKlub, batalkanPengajuan), frontend/src/pages/kejurnas/KejurnasPengajuanPanel.jsx -->

## PB: menyetujui, menolak, menetapkan, atau menarik tim Kejurnas
Kata kunci: setujui tim kejurnas, tolak pengajuan kejurnas, tetapkan peserta tambahan, tarik tim kejurnas, refund kejurnas, pengembalian biaya kejurnas, tandai dikembalikan, sinkron pembayaran kejurnas
Untuk: PB
Tautan: /pb/kejurnas
Menu "Kejuaraan" > "Kejurnas" > daftar tim.
- Setujui: tim menjadi undangan bagi klub. Ditolak bila batas pendaftaran sudah lewat ("Perpanjang batas pendaftaran dulu...") atau klub tidak punya KTA aktif. Peserta Tambahan yang disetujui masuk daftar tunggu.
- Tolak: alasan wajib ("Alasan penolakan wajib diisi"); jatah kuota kembali ke Pengprov, yang diberi notifikasi.
- Tetapkan Peserta Tambahan: hanya setelah pendaftaran ditutup, dan hanya tim yang formulir serta bayarnya lengkap. Bila "tidak ditetapkan" dan sudah bayar, biaya pendaftaran masuk antrean pengembalian.
- Tarik tim yang sudah disetujui: alasan wajib. Bawaannya biaya tidak dikembalikan; PB boleh memilih mengembalikan.
- Tandai "Sudah dikembalikan" setelah PB mentransfer biaya pendaftaran (biaya admin dan layanan QRIS tidak dikembalikan).
- Sinkron ulang pembayaran bila klub sudah bayar tetapi belum tercatat lunas.
<!-- sumber: backend/src/controllers/kejurnasAlurController.js (approveTeam, rejectTeam, tetapkanTambahan, tarikTim, tandaiRefund), backend/src/controllers/kejurnasUndanganController.js -->

## Klub: menerima undangan Kejurnas dan mengisi formulir tim
Kata kunci: undangan kejurnas, formulir kejurnas, isi formulir kejurnas, pembaris, danton, pasukan, cadangan, 16 pembaris, surat rekomendasi, izin orang tua, NISN, NIK, nomor KK, foto atlet, tab Event
Untuk: anggota/klub
1. Setelah PB menyetujui, muncul notifikasi "Undangan Kejurnas". Buka tab "Event" di dasbor klub. Kartu undangan menampilkan langkah 1. Diundang PB, 2. Formulir, 3. Pembayaran (Peserta Tambahan ada 4. Penetapan).
2. Klik "Isi formulir pendaftaran" (atau "Lanjutkan formulir"). Isi Asal sekolah, Pelatih* dan Manajer* (No. HP opsional).
3. Pilih "Pembaris yang diturunkan" dari data atlet klub: tepat 1 Danton dan 15 Pasukan, Cadangan 0-2 (total 16-18). Tiap atlet wajib NISN (10 digit) atau NIK (16 digit), pilih salah satu, plus Nomor KK 16 digit, dan wajib punya foto (diunggah di menu "Atlet"). Latar foto menurut kelas: U13 merah, U16 biru, U19 abu-abu, Umum hijau.
4. Cetak "Surat rekomendasi" dan "Izin orang tua" dari tombol yang tersedia (format Lampiran 2 THB), tanda tangani, lalu unggah. Surat rekomendasi sekolah/klub wajib (JPG/PNG/PDF maks 5MB). Surat izin orang tua/wali wajib bila ada atlet di bawah 18 tahun pada hari lomba (satu berkas, maks 10MB).
5. Klik "Simpan & lanjut bayar". Surat boleh menyusul, tetapi pembayaran menunggu semua lengkap.
<!-- sumber: backend/src/controllers/kejurnasUndanganController.js (simpanFormulir), frontend/src/pages/kejurnas/KejurnasUndanganPanel.jsx -->

## Galat saat mengisi formulir Kejurnas (pembaris, NISN, NIK, KK, surat)
Kata kunci: formulir kejurnas error, pilih 16-18 pembaris, atlet dipilih dua kali, NISN sudah terdaftar, nomor KK 16 digit, nama pelatih wajib, foto atlet belum ada, formulir belum lengkap
Untuk: anggota/klub
Pesan yang sering muncul dan cara mengatasinya:
- "Pilih 16-18 pembaris yang diturunkan di kategori ini.": centang atlet di daftar; tepat 1 Danton dan 15 Pasukan, Cadangan 0-2. 
- "Pilih peran (Danton/Pasukan/Cadangan) untuk <nama>.": tekan salah satu tombol peran pada atlet itu.
- "Isi NISN atau NIK untuk <nama>.", "NISN <nama> harus 10 digit angka.", "NIK <nama> harus 16 digit angka.", "Nomor KK <nama> wajib diisi." / "harus 16 digit angka." (pilih NISN atau NIK, bukan keduanya).
- "NISN/NIK ... sudah terdaftar di kategori ini lewat klub lain (<klub>). Hubungi PB FORBASI bila ini keliru."
- "Nama pelatih wajib diisi." / "Nama manajer wajib diisi."
- "Lengkapi formulir dulu: ..." saat bayar: biasanya foto atlet belum diunggah (menu Atlet), surat rekomendasi belum diunggah, atau surat izin orang tua belum ada.
<!-- sumber: backend/src/controllers/kejurnasUndanganController.js (simpanFormulir, kekuranganFormulir), backend/src/utils/kejurnasAturan.js, backend/src/utils/identitasAtlet.js, frontend/src/pages/kejurnas/KejurnasUndanganPanel.jsx -->

## Membayar pendaftaran Kejurnas lewat QRIS dan arti status bayar
Kata kunci: bayar kejurnas, pembayaran kejurnas, QRIS kejurnas, biaya kejurnas, tagihan kejurnas, sudah bayar belum lunas, resmi peserta, bayar lengkapi formulir dulu, KTA tidak aktif
Untuk: anggota/klub
1. Setelah formulir lengkap, tombol hijau "Bayar Rp ..." aktif di kartu undangan (tab "Event"). Bila formulir belum lengkap tombolnya "Bayar (lengkapi formulir dulu)".
2. Klik tombol, pindai kode QRIS dengan e-wallet atau mobile banking. Nominal = biaya kategori + biaya admin (nominal pasti tertulis di tombol dan di kode QR). Kode QR berlaku sekitar 60 menit; bila habis, buka lagi tombol bayar untuk tagihan baru. Tagihan yang masih berlaku dipakai ulang ("Tagihan sebelumnya masih berlaku").
3. Setelah lunas muncul "Pembayaran lunas - tim Anda resmi peserta Kejurnas" dan lencana "Resmi peserta Kejurnas". Peserta Tambahan baru resmi setelah ditetapkan PB.
Galat:
- "KTA klub ini tidak aktif atau sudah kedaluwarsa. Perpanjang KTA dulu sebelum membayar."
- "Lengkapi formulir dulu: ..." (daftar yang kurang).
- "Batas waktu pendaftaran Kejurnas sudah lewat. Formulir dan pembayaran ditutup."
Sudah bayar tetapi belum lunas: tunggu sebentar lalu buka ulang; bila tetap, hubungi PB (PB dapat menyinkronkan pembayaran).
<!-- sumber: backend/src/controllers/kejurnasUndanganController.js (createPayment), backend/src/utils/kejurnasPaymentGateway.js, frontend/src/pages/kejurnas/KejurnasUndanganPanel.jsx -->

## Batas pendaftaran dan batas ubah personel/berkas Kejurnas
Kata kunci: batas ubah personel, batas pendaftaran kejurnas, edit deadline, ganti atlet kejurnas, ubah pembaris, formulir terkunci, FORM_TERKUNCI, batas waktu sudah lewat, ubah data tim
Untuk: anggota/klub, pengprov, PB
Panitia/PB mengisi tiga batas di info event: "Batas pendaftaran", "Batas ubah personel & berkas", dan "Batas pemesanan paket".
- Sebelum batas pendaftaran: klub bebas mengisi formulir dan membayar; Pengprov bebas mengajukan klub dan mengubah Berkas Kontingen.
- Setelah batas pendaftaran: klub yang belum lunas tidak bisa lagi mengisi formulir maupun membayar ("Batas waktu pendaftaran Kejurnas sudah lewat. Formulir dan pembayaran ditutup."). Pengajuan Pengprov ditutup ("Batas waktu pengajuan klub ke Kejurnas sudah lewat.").
- Klub yang sudah lunas masih boleh mengubah personel (pembaris) dan berkas lewat tombol "Ubah data tim & atlet" sampai "Batas ubah personel & berkas". Bila kolom itu kosong, batasnya sama dengan batas pendaftaran.
- Setelah batas ubah lewat, formulir terkunci ("Batas waktu pendaftaran Kejurnas sudah lewat..."). Hubungi PB FORBASI bila ada kendala.
<!-- sumber: backend/src/controllers/kejurnasUndanganController.js (formulirTerkunci), backend/src/controllers/kejurnasPanitiaController.js, backend/src/controllers/kejurnasAlurController.js -->

## Menolak undangan Kejurnas, ditarik PB, dan pengembalian biaya
Kata kunci: tolak undangan kejurnas, batal ikut kejurnas, mundur kejurnas, ditarik PB, tidak ditetapkan, refund kejurnas, uang kembali kejurnas, biaya dikembalikan, daftar tunggu
Untuk: anggota/klub
- Tolak undangan: di kartu undangan klik "Tolak undangan" (hanya sebelum lunas). Pengprov dan PB diberi tahu dan jatah kuota kembali ke Pengprov. Setelah lunas: "Tim ini sudah lunas dan resmi menjadi peserta. Hubungi PB FORBASI bila batal ikut."
- "Ditarik PB": PB menarik tim yang sudah disetujui (alasan tampil di kartu). Bawaannya biaya pendaftaran tidak dikembalikan bagi yang mundur; PB bisa memilih mengembalikan.
- Peserta Tambahan: berstatus "Daftar tunggu Peserta Tambahan" sampai PB menetapkan setelah pendaftaran ditutup. Jika "Tidak ditetapkan" dan sudah bayar, biaya pendaftaran dikembalikan PB lewat transfer.
- Yang dikembalikan hanya biaya pendaftaran; biaya admin dan layanan pembayaran tidak dikembalikan. Status tampil di kartu: "akan dikembalikan PB FORBASI lewat transfer" lalu "sudah dikembalikan".
<!-- sumber: backend/src/controllers/kejurnasUndanganController.js (tolakUndangan), backend/src/controllers/kejurnasAlurController.js, frontend/src/pages/kejurnas/KejurnasUndanganPanel.jsx -->

## Memesan paket pendukung Kejurnas (travel, hotel, catering, wisata)
Kata kunci: paket kejurnas, pesan hotel kejurnas, paket travel, catering kejurnas, keranjang paket, rencana kejurnas saya, bayar pesanan paket, batalkan pesanan paket, kode pesanan
Untuk: anggota/klub, peserta kejurnas
1. Buka halaman event di /kejurnas (tab "Event" > "Rencanakan Kejurnas Anda"): ada jadwal, peta lokasi, dan paket yang disediakan panitia.
2. Pilih paket, atur jumlah (dan tanggal untuk hotel/paket per malam), masukkan ke keranjang, lalu checkout. Isi nama penanggung jawab dan nomor WhatsApp aktif.
3. Bayar lewat QRIS dari halaman pesanan; setelah lunas pesanan terkonfirmasi otomatis. Pesanan yang belum dibayar bisa dibatalkan ("Pesanan dibatalkan, kuota paket dikembalikan").
Syarat dan galat:
- Hanya akun klub yang punya tim diundang: "Paket hanya untuk klub peserta. Klub Anda belum punya tim yang diundang di Kejurnas ini."
- Ada batas pemesanan (Batas pemesanan paket) dan batas jumlah pesanan belum dibayar: "Masih ada N pesanan yang belum dibayar. Bayar atau batalkan dulu di Rencana Kejurnas Saya."
- "kuotanya sudah habis", "minimal pesan N", "maksimal pesan N per pesanan", "tanggal check-out harus setelah check-in".
- Total yang melewati batas satu transaksi QRIS harus dipecah menjadi beberapa checkout.
<!-- sumber: backend/src/controllers/kejurnasPesananController.js, frontend/src/pages/kejurnas/publik/ -->

## Panitia Kejurnas: mengelola info event, paket, dan pesanan
Kata kunci: panitia kejurnas, role panitia, info event kejurnas, banner kejurnas, galeri, dokumen juknis, tambah paket, kategori paket, pesanan masuk, rekap pesanan, export pesanan, tandai selesai
Untuk: panitia kejurnas (juga PB)
Tautan: /panitia-kejurnas
Login akun panitia lalu buka /panitia-kejurnas (akun PB juga bisa).
- Info event: Nama event, Tahun, Tema, tanggal mulai/selesai, Kota, Venue utama, Alamat, titik venue di peta, Banner (16:9), jadwal per hari, kontak sekretariat, pertanyaan umum (FAQ), serta tiga batas waktu (pendaftaran, ubah personel & berkas, pemesanan paket). Tombol "Simpan"; ada penanda "Ada perubahan belum disimpan".
- Dokumen: unggah juknis/THB dalam format PDF saja (maks 30MB); foto galeri JPG/PNG/WebP (maks 8MB per foto, sampai 12 foto sekali unggah).
- Paket: buat "Kategori paket" lalu "Paket" (harga, kuota, min/maks pesan, tanggal tersedia, foto, sampul).
- Pesanan: pantau daftar pesanan, "cek bayar", tandai selesai, batalkan, beri catatan, lihat rekap dan ekspor untuk vendor.
<!-- sumber: backend/src/routes/kejurnas.js, backend/src/controllers/kejurnasPanitiaController.js, backend/src/middleware/upload.js, frontend/src/pages/kejurnas/panitia/ -->

## PB: membuat event dan kategori Kejurnas
Kata kunci: buat event kejurnas, kategori kejurnas, kuota per pengda, biaya kategori, salin dari kejurda, tutup pendaftaran kejurnas, status event kejurnas, hapus event kejurnas
Untuk: PB
Tautan: /pb/kejurnas
Menu "Kejuaraan" > "Kejurnas" (atau "Kejurnas" di menu PB).
- Event: isi Nama event (wajib), Tahun (2020-2100), tanggal mulai/selesai (selesai tidak boleh sebelum mulai), lokasi, deskripsi, status (Akan Datang, Berlangsung, Selesai, Dibatalkan), dan saklar pendaftaran dibuka/ditutup. Event yang sudah punya tim atau paket tidak bisa dihapus; ubah statusnya menjadi Selesai atau Dibatalkan.
- Nama + tahun event harus unik: "Event dengan nama dan tahun yang sama sudah ada".
- Kategori: nama, jenjang/kelompok, biaya, kuota per Pengprov, maksimal tim per klub. Ada tombol salin kategori dari event Kejurda contoh. Kategori yang sudah dipakai tim tidak bisa dihapus (atur kuota penuh untuk menutupnya).
- Mengubah biaya membatalkan QRIS lama yang belum dibayar; klub diminta membayar dengan nominal baru.
- Tab pantau: daftar tim, ekspor Excel, keuangan, dan rekap "calon peserta" yang diisi Pengprov (survei perkiraan jumlah tim, bukan pendaftaran resmi).
<!-- sumber: backend/src/controllers/kejurnasAlurController.js, backend/src/controllers/kejurnasCalonController.js, backend/src/routes/kejurnas.js -->

## Kejurda: klub Jawa Barat mendaftar sendiri
Kata kunci: kejurda, kejuaraan daerah, daftar kejurda, kejurda jabar, bukti prestasi kejurcab, pendaftaran mandiri, daftar kejurda klub, pilih kategori, nama tim, kuota kategori penuh
Untuk: anggota/klub
Pendaftaran mandiri oleh klub hanya tersedia untuk klub di Jawa Barat. Klub di provinsi lain didaftarkan oleh Pengcab ("Di wilayah lain pendaftaran dilakukan oleh Pengcab").
1. Syarat: klub punya KTA aktif ("Klub Anda belum punya KTA aktif. Terbitkan KTA dulu sebelum mendaftar Kejurda.") dan Pengda Jawa Barat sudah membuka event Kejurda ("Pengda Jawa Barat belum membuka event Kejurda.").
2. Di dasbor klub buka tab "Event" > "Kejurda" dan baca "Persyaratan".
3. Di "Formulir Pendaftaran" pilih minimal satu kategori (maks 10 sekali kirim), isi nama tim (kosong = nama klub), sekolah, pelatih, manajer, jumlah anggota.
4. Unggah "Bukti prestasi Kejurcab" (wajib): sertifikat juara, foto rekapitulasi nilai, atau foto piala.
5. Kirim, lalu bayar. Tiap kategori punya tagihan sendiri.
Galat: "Kategori wajib dipilih", "Bukti prestasi Kejurcab wajib diunggah: ...", "Kuota kategori ... untuk daerah Anda sudah penuh (x/y tim).", "Pendaftaran ditutup - event ... sudah selesai/dibatalkan", "Pendaftaran untuk event ... sedang ditutup oleh Pengda."
<!-- sumber: backend/src/controllers/kejurdaMemberController.js (register), backend/src/utils/kejurdaEventGate.js, frontend/src/pages/kejurda/KejurdaAnggotaPanel.jsx -->

## Kejurda: membayar pendaftaran dan transfer manual
Kata kunci: bayar kejurda, pembayaran kejurda, QRIS kejurda, transfer manual kejurda, bukti transfer, nomor rekening pengda, bayar ulang, batalkan draf kejurda, status bayar kejurda
Untuk: anggota/klub
1. Di "Pendaftaran Saya" klik bayar pada pendaftaran yang tersimpan. Muncul QRIS dengan hitung mundur (sekitar 60 menit). Bila habis, buka lagi untuk tagihan baru.
2. Status bayar: "Belum bayar", "Menunggu bayar", "Lunas", "Gagal", dan "Cek bukti transfer" (bukti sedang diperiksa Pengda).
3. Bila Pengda mengalihkan ke transfer manual, muncul "Nominal", "No. rekening", "Atas nama" tujuan; transfer lalu unggah bukti (foto/PDF maks 5MB). Bukti yang ditolak bertuliskan "Bukti sebelumnya ditolak: ..." dan harus diunggah ulang.
4. Pendaftaran yang belum dibayar boleh dibatalkan sebagai draf ("Draf pendaftaran dibatalkan"). Yang sudah dibayar tidak bisa dibatalkan sendiri: "Hubungi Pengda Jawa Barat."
Galat: "Unggah bukti prestasi Kejurcab dulu sebelum melanjutkan ke pembayaran.", "Pembayaran pendaftaran ini lewat transfer manual ke rekening Pengda. Unggah bukti transfer Anda.", "Pendaftaran ini sudah lunas".
Setelah lunas, Pengda memverifikasi tim ("Menunggu Pengda" -> "Disetujui"/"Ditolak"; alasan penolakan tampil di "Alasan Pengda").
<!-- sumber: backend/src/controllers/kejurdaMemberController.js, backend/src/utils/kejurdaPaymentGateway.js, frontend/src/pages/kejurda/KejurdaAnggotaPanel.jsx -->

## Kejurda: melengkapi Puspresnas setelah disetujui Pengda
Kata kunci: puspresnas, kelengkapan puspresnas, surat rekomendasi pengcab, surat rekomendasi sekolah, atlet diturunkan kejurda, NISN, NIK, KK, simpaskor
Untuk: anggota/klub
Setelah Pengda menyetujui tim, klub diminta mengisi "Kelengkapan Puspresnas" untuk tiap pendaftaran.
1. Buka pendaftaran yang berstatus disetujui, bagian "Kelengkapan Puspresnas".
2. Pilih atlet yang diturunkan pada nomor lomba itu, isi NISN atau NIK (pilih satu) dan Nomor KK 16 digit.
3. Unggah "Surat rekomendasi Pengcab" dan "Surat rekomendasi sekolah/klub".
4. Simpan: "Kelengkapan Puspresnas tersimpan untuk N atlet."
Galat: "Kelengkapan Puspresnas baru bisa diisi setelah pendaftaran disetujui Pengda.", "Pilih dulu atlet yang diturunkan pada nomor lomba ini.", "... wajib diunggah.", "Unggah surat rekomendasi Pengcab dulu".
<!-- sumber: backend/src/controllers/kejurdaMemberController.js (simpanPuspresnas), frontend/src/pages/kejurda/KejurdaAnggotaPanel.jsx -->

## Pengcab: memantau/mendaftarkan tim Kejurda
Kata kunci: kejurda pengcab, daftarkan tim kejurda, pendaftaran klub kejurda, kuota per pengcab, kejurcab, proposal kejurcab, pengcab kejurda jawa barat, daftar tim kejurda pengcab, kejurda luar jabar
Untuk: pengcab
Tautan: /pengcab/kejurda
Menu "Kejuaraan" > "Kejurda" di dasbor Pengcab.
- Di luar Jawa Barat: tab "Daftarkan Tim": pilih klub dari cabang Anda (klub ber-KTA), kategori, nama tim; klik "Kirim Pendaftaran". Pendaftaran menunggu verifikasi Pengda.
- Di Jawa Barat: klub mendaftar sendiri; Pengcab hanya memantau ("Di Jawa Barat pendaftaran Kejurda dilakukan sendiri oleh klub... Pengcab hanya dapat memantau.").
- Tiap kategori punya "Kuota / Pengcab" dan "Maks tim / klub"; bila penuh muncul "Kuota kategori ... sudah penuh (x/y tim)". Status pendaftaran: Menunggu, Disetujui, Ditolak.
- Galat umum: "Pengda belum membuat event Kejurda. Pendaftaran tim belum dapat dibuka.", "Belum ada akun Pengda terdaftar untuk provinsi ini. Hubungi PB FORBASI.", "Pendaftaran ditutup - ...".
Menu "Kejurcab Saya" / "Ajukan Kejurcab" dipakai Pengcab untuk mengajukan proposal Kejurcab ke Pengda (lihat topik perizinan event).
<!-- sumber: backend/src/controllers/kejurdaController.js (registerTeam), frontend/src/pages/kejurda/KejurdaManage.jsx, frontend/src/pages/dashboard/PengcabDashboard.jsx -->

## Pengprov: mengelola Kejurda (event, kategori, verifikasi, saldo, pencairan)
Kata kunci: pengda kejurda, buat event kejurda, kategori kejurda, verifikasi pendaftaran kejurda, setujui kejurda, tolak kejurda, saldo kejurda, pencairan dana kejurda, verifikasi transfer
Untuk: pengprov
Tautan: /pengda/kejurda
Menu "Kejuaraan" > "Kejurda" dengan tab: Pendaftaran, Saldo, Pencairan, Event, Kategori.
- Event: "Nama Event", tanggal, lokasi, deskripsi; status Akan Datang/Berlangsung/Selesai/Dibatalkan; pendaftaran dapat dibuka/ditutup.
- Kategori: "Nama Kategori", "Jenjang", "Kuota / Pengcab", "Maks tim / klub".
- Verifikasi pendaftaran: setujui atau "Tolak Pendaftaran Tim" (alasan wajib). Pendaftaran klub mandiri baru bisa disetujui setelah lunas: "Pendaftaran ini belum lunas. Tunggu pembayaran klub masuk sebelum memverifikasi."
- Transfer manual: alihkan pendaftaran ke transfer (isi nama bank, nama pemilik, nomor rekening tujuan), lalu verifikasi atau tolak bukti transfer (alasan wajib). Bisa dikembalikan ke QRIS bila bukti belum diunggah.
- Saldo dan pencairan: "Saldo" menampilkan dana dari pembayaran QRIS; ajukan "Pencairan" (pilih event, nominal, nama bank, nomor rekening) ke Superadmin; pengajuan yang belum diproses boleh dibatalkan.
<!-- sumber: backend/src/controllers/kejurdaController.js, backend/src/controllers/kejurdaMemberController.js, backend/src/controllers/kejurdaWithdrawalController.js, frontend/src/pages/kejurda/ -->

## Penyelenggara: mengajukan perizinan event
Kata kunci: ajukan event, izin event, perizinan event, penyelenggara event, daftar event, rekomendasi event, surat rekomendasi event, SK PB event, ajukan lomba, penyelenggara lomba PBB
Untuk: penyelenggara
Tautan: /penyelenggara/event/submit
1. Daftar akun dengan role "Penyelenggara" lalu login (dasbor /penyelenggara). Klik ajukan event.
2. Langkah 1 "Detail Event": Nama Event*, Jenis Event, Tanggal Mulai*, Tanggal Selesai* (tidak boleh sebelum mulai), Lokasi*, "Pengda Terkait"* (provinsi lokasi) dan "Pengcab Terkait"* (kota/kabupaten lokasi), Deskripsi, Penyelenggara, Kontak Person. Unggah "Dokumen Surat", "Proposal Kegiatan" (PDF/JPG/PNG), "Poster Event" (JPG/PNG), maks 5MB per berkas.
3. Langkah 2 "Mata Lomba & Jadwal": tambahkan mata lomba (nama wajib diisi).
4. Langkah 3 "Persyaratan Event": A. administratif (surat izin sekolah/instansi, izin keramaian Kepolisian, rekomendasi Dinas Pendidikan/KCD, izin venue, rekomendasi PPI setempat); B. foto prasarana (lapangan min 12x18 m, ibadah, barak, parkir, ruang kesehatan, MCK, sampah, ruang komisi); C. perangkat lomba (fakta integritas komisi, daftar juri PBB & Varfor beserta foto, tim rekap).
5. Kirim: "Pengajuan event berhasil disubmit".
Galat: "Field wajib (nama event, tanggal, lokasi) harus diisi", "Pengda terkait dan Pengcab terkait wajib dipilih", "File ... terlalu besar. Maksimal 5MB."
<!-- sumber: backend/src/controllers/eventController.js (submitEvent), frontend/src/pages/event/EventSubmitForm.jsx -->

## Status dan tahapan persetujuan event penyelenggara
Kata kunci: status event, event ditolak, perbaiki event, ajukan ulang event, menunggu review pengcab, disetujui pengda, disetujui PB, SK event, surat rekomendasi pengcab, event lokal
Untuk: penyelenggara, pengcab, pengprov, PB
Tahapan event penyelenggara: Menunggu Review Pengcab -> Disetujui Pengcab -> Disetujui Pengda -> Disetujui PB.
- Pengcab (menu "Review Event Lokal"): setujui (terbit surat rekomendasi Pengcab) atau tolak dengan alasan. Hanya event di wilayah Pengcab tersebut: "Event ini bukan wilayah Pengcab Anda".
- Pengprov/Pengda (menu "Review Event Lokal"; untuk Jawa Barat menu "Rekomendasi" > "Review Permohonan"): menyetujui event yang sudah disetujui Pengcab; terbit surat rekomendasi Pengda dan event diteruskan ke PB ("Event disetujui oleh Pengda dan diteruskan ke PB").
- PB (menu "Perizinan Event"): persetujuan akhir; terbit SK PB ("Event disetujui oleh PB"). Dokumen dapat diunduh penyelenggara di dasbornya, dan notifikasi dikirim.
- Ditolak: alasan wajib dari penolak. Penyelenggara memperbaiki lewat "Perbaiki"/"Ajukan ulang" (rute /penyelenggara/event/<id>/perbaiki): "Pengajuan berhasil diperbaiki dan diajukan ulang".
Galat: "Event sudah diproses"; "Event belum siap untuk approval admin" (tahap sebelumnya belum selesai).
<!-- sumber: backend/src/controllers/eventController.js, backend/src/routes/event.js, frontend/src/pages/dashboard/PengcabDashboard.jsx -->

## Pengcab: mengajukan Kejurcab (kejuaraan cabang)
Kata kunci: kejurcab, ajukan kejurcab, proposal kejurcab, kejuaraan cabang, kejurcab ditolak, perbaiki kejurcab, maksimal 1 kejurcab per tahun, kejurcab pengcab, izin kejurcab
Untuk: pengcab, pengprov, PB
Tautan: /pengcab/kejurcab/submit
1. Pengcab: menu "Kejuaraan" > "Ajukan Kejurcab" (setelah ada pengajuan menjadi "Kejurcab Saya"). Isi nama, tanggal, lokasi, dan berkas persyaratan seperti pengajuan event.
2. Alur: Pengcab mengajukan -> Pengprov/Pengda menyetujui (terbit surat rekomendasi Pengda) -> PB persetujuan akhir. Pengda melihatnya di "Proposal Kejurcab".
3. Bila ditolak, Pengcab memperbaiki dan mengajukan ulang: "Kejurcab berhasil diperbaiki dan diajukan ulang".
Aturan dan galat:
- Maksimal 1 Kejurcab per tahun: "Anda sudah mengajukan Kejurcab untuk tahun <tahun>. Maksimal 1 kejurcab per tahun."
- "Hanya akun Pengcab yang dapat mengajukan Kejurcab".
- "Wilayah akun Pengcab belum lengkap. Hubungi PB untuk melengkapi provinsi dan kota/kabupaten."
- "Pengda wilayah akun Pengcab belum terdaftar atau belum aktif".
- Pengda: "Kejurcab disetujui oleh Pengda, menunggu approval PB"; "Kejurcab ini bukan wilayah Pengda Anda".
Prestasi Kejurcab dipakai sebagai bukti saat klub Jawa Barat mendaftar Kejurda.
<!-- sumber: backend/src/controllers/eventController.js (submitKejurcab, resubmitKejurcab, pengdaApproveKejurcab), frontend/src/pages/event/KejurcabSubmitForm.jsx -->

## Mengajukan SK Kepengurusan (Pengcab dan Pengprov)
Kata kunci: SK kepengurusan, ajukan SK, SK pengurus, SK pengcab, SK pengda, PAW, pergantian antar waktu, pakta integritas, SK lama, pendataan SK, SK terbit, tanda tangan sekjen
Untuk: pengcab, pengprov, PB
Menu "SK Kepengurusan" di dasbor.
1. Klik ajukan. Isi Nama organisasi, periode (masa bakti 1-10 tahun, otomatis 3 tahun dari tahun mulai), dan daftar pengurus: Dewan Pembina*, Dewan Pengawas*, Pengurus Inti (Ketua, Wakil Ketua, Sekretaris, Bendahara), serta Komite (Koordinator/Anggota). Minimal satu pembina, satu pengawas, satu pengurus. Foto pengurus JPG/PNG (otomatis diperkecil, boleh dilengkapi nanti).
2. Unggah "Pakta Integritas" (PDF, wajib) dan beri catatan bila perlu. Draft yang belum dikirim dapat dipulihkan.
3. Kirim: "Pengajuan SK berhasil dikirim".
Status: Menunggu Verifikasi Pengda (SK Pengcab) -> Diverifikasi Pengda -> Menunggu Approval PB -> SK Terbit; atau Ditolak Pengda/Ditolak PB (alasan wajib; perbaiki lalu kirim ulang). Pengajuan Pengprov langsung ke PB.
PAW (alasan PAW dan Berita Acara Rapat PDF wajib; hanya bila masa bakti SK lama belum berakhir) dan "Pendataan SK lama" untuk SK yang terbit manual (nomor SK, tanggal penetapan, file SK PDF wajib).
Galat: "Nomor SK ... sudah terdaftar di sistem"; "Pengajuan tidak dapat diedit pada tahap ini".
<!-- sumber: backend/src/controllers/skKepengurusanController.js, backend/src/routes/skKepengurusan.js, frontend/src/pages/sk/SkKepengurusanManage.jsx -->

## Mengelola data atlet klub
Kata kunci: tambah atlet, data atlet, atlet klub, foto atlet, kartu atlet, QR atlet, kode atlet, jenis kelamin atlet, hapus atlet, kuota atlet, NISN NIK KK atlet
Untuk: anggota/klub
Tab "Atlet" di dasbor klub (judul "Atlet Klub").
1. Klik tambah. Isi "Nama lengkap *", "Jenis kelamin *", "Tanggal lahir" atau usia (salah satu wajib), foto atlet (JPG/PNG/WebP maks 5MB; disimpan 600x800 dalam WebP).
2. "Identitas Puspresnas": pilih NISN (10 digit) atau NIK (16 digit), dan "Nomor KK" 16 digit. Data ini wajib untuk Kejurnas dan Puspresnas.
3. Simpan: "Atlet berhasil ditambahkan". Edit lewat tombol ubah ("Data atlet diperbarui"); hapus bersifat permanen ("Atlet dihapus").
Tiap atlet mendapat kode unik (format ATL-tahun-...) dan QR; pemindaian membuka halaman verifikasi atlet publik (/verify-atlet/<kode>).
Batas: maksimal 100 atlet per klub ("Kuota atlet klub sudah penuh (maksimal 100 atlet)"). Wilayah klub harus lengkap: "Wilayah klub belum lengkap. Lengkapi provinsi dan kota/kabupaten di profil klub sebelum menambah atlet."
Galat: "Nama atlet wajib diisi", "Isi tanggal lahir atau usia atlet", "Format foto harus JPG, PNG, atau WebP", "NISN harus 10 digit angka", "Nomor KK harus 16 digit angka".
Klub lama mungkin diminta melengkapi jenis kelamin atlet lewat layar "Lengkapi jenis kelamin".
<!-- sumber: backend/src/controllers/atletController.js, frontend/src/pages/atlet/AtletPanel.jsx -->

## Lisensi pelatih dan juri: jenjang dan cara mendaftar
Kata kunci: lisensi pelatih, lisensi juri, daftar lisensi, ajukan lisensi, gelombang lisensi, pelatih muda, pelatih madya, pelatih utama, juri muda, juri madya, register license, akun pelatih
Untuk: pelatih/juri
1. Daftar akun role "Pelatih" atau "Juri" lalu login: dasbor /license-user. Menu: Dashboard, Ajukan Lisensi, Riwayat Pengajuan, Profil.
2. Di "Ajukan Lisensi", pilih "Gelombang Lisensi" yang sedang dibuka PB (bila kosong: "Belum ada gelombang lisensi yang dibuka").
3. Pilih jenjang. Pelatih: Muda (min. 18 th, pengalaman 0-5 th), Madya (min. 25 th, 10 th), Utama (min. 30 th, 15 th). Juri: Muda (min. 22 th, 0-5 th), Madya (min. 26 th, 8 th).
4. Isi Nama Lengkap* (sesuai KTP), No. HP*, Provinsi*, Kota/Kabupaten*, Akomodasi (Tanpa/Dengan Kamar bila berbayar), lalu unggah dokumen sesuai form gelombang (mis. KTP/SIM/Paspor, pas foto 4x6, ijazah, pakta integritas, CV). JPG/PNG/PDF maks 5MB.
5. Kirim: "Pengajuan lisensi berhasil dikirim".
Galat:
- "Anda sudah memiliki pengajuan lisensi Pelatih/Juri aktif." (satu pengajuan per kategori).
- "Anda sudah memiliki riwayat pengajuan lisensi ... Gunakan fitur Ajukan Ulang." (pengajuan sebelumnya ditolak)
- "Kuota untuk jenis lisensi ini sudah penuh", "Jenis lisensi ini tidak dibuka pada gelombang tersebut".
<!-- sumber: backend/src/controllers/licenseController.js (submitApplication), frontend/src/pages/dashboard/LicenseUserDashboard.jsx -->

## Status lisensi, pembayaran, penerbitan, dan sertifikat
Kata kunci: status lisensi, lisensi ditolak, ajukan ulang lisensi, lisensi terbit, sertifikat lisensi, unduh sertifikat, nomor lisensi, berlaku sampai, perbarui data lisensi, bayar lisensi, biaya lisensi
Untuk: pelatih/juri, PB
Status: Pending (terkirim) -> Diproses -> Approved (disetujui, menunggu penerbitan PB) -> Terbit; atau Ditolak.
- PB meninjau di menu "Kelola Lisensi", mengubah status (penolakan wajib alasan), lalu "terbitkan": sistem membuat nomor lisensi, QR, dan sertifikat. Hanya pengajuan Approved yang bisa diterbitkan. Masa berlaku 3 tahun sejak terbit.
- Pemohon melihat "Lisensi Aktif" (Nomor Lisensi, Jenis Lisensi, Tanggal Terbit, Berlaku Sampai) dan mengunduh "Sertifikat Lisensi" di Dashboard.
- Biaya mengikuti gelombang (bisa "Gratis"); gelombang berbayar menampilkan informasi rekening dan "Jumlah Transfer" di form (transfer lalu unggah bukti sesuai petunjuk di form).
- Ditolak: alasan tampil di Riwayat Pengajuan ("Pengajuan ditolak. Silakan ajukan ulang dengan memperbaiki dokumen."). Gunakan "Ajukan ulang"; hanya yang ditolak boleh diajukan ulang.
- Setelah terbit, pemohon dapat "Perbarui Data Lisensi" (nama, HP, provinsi, kota, alamat, pas foto); sertifikat dibuat ulang otomatis.
<!-- sumber: backend/src/controllers/licenseController.js, frontend/src/pages/dashboard/LicenseUserDashboard.jsx, frontend/src/pages/license/ManageLicense.jsx -->

## PB: mengelola gelombang lisensi, form, dan konfigurasi sertifikat
Kata kunci: gelombang lisensi, buat gelombang, form pendaftaran lisensi, kuota lisensi, harga lisensi, konfigurasi lisensi, stempel sertifikat, SK lisensi, tampilkan di landing page, nonaktifkan gelombang
Untuk: PB
Tautan: /pb/license
Menu "Kelola Lisensi" (dan "Konfigurasi" lisensi).
- Buat gelombang: jenis lisensi yang dibuka (pelatih/juri jenjang), kuota, harga dengan/tanpa kamar, jendela pendaftaran, pembatasan domisili. Gelombang yang sudah punya pengajuan tidak bisa dihapus (nonaktifkan saja): "Gelombang tidak bisa dihapus karena sudah ada N pengajuan. Nonaktifkan saja."
- Form pendaftaran per gelombang: field bawaan tidak boleh dihapus (nonaktifkan saja); kode field huruf kecil, angka, garis bawah.
- Sertifikat: unggah stempel (JPG/PNG maks 2MB) dan dokumen SK (PDF maks 10MB; kategori pelatih atau juri). Stempel dan SK memakai gambar/PDF yang valid, kalau tidak ditolak ("Format SK harus PDF.").
- Pengajuan terbit dapat ditampilkan di landing page (hanya approved/issued) dan sertifikat dapat dibuat ulang.
<!-- sumber: backend/src/controllers/licenseController.js, backend/src/routes/license.js, frontend/src/pages/license/ManageLicense.jsx, frontend/src/pages/config/LicenseConfigPage.jsx -->

## Helpdesk: bertanya ke asisten dan membuat tiket bantuan
Kata kunci: helpdesk, bantuan, tiket, buat tiket, hubungi admin, asisten forbasi, chatbot, kode tiket, kendala, komplain, tanya pengurus, tiket bantuan
Untuk: semua
1. Di situs FORBASI, klik gelembung "Ada yang bisa dibantu?" (asisten FORBASI). Pilih topik di "Pilih topik" / "Sering ditanyakan", atau ketik di kolom "Tanya apa saja seputar FORBASI...". Bila sudah login, asisten dapat memakai "Data akun Anda".
2. Bila belum terjawab, klik "Masih butuh bantuan?" lalu "Buat Tiket Bantuan". Isi Kategori, Nama (nama lengkap/nama klub), Nomor WhatsApp (contoh 081234567890), Pertanyaan, dan pilih provinsi serta kab/kota bila diminta. Akun yang login tidak wajib mengisi WhatsApp.
3. Setelah terkirim muncul "Tiket terkirim" dan "Kode tiket Anda" (contoh HD-261031-A1B2C3). Simpan kodenya.
Tiket diarahkan sesuai kategori ke Pengcab (tingkat kab/kota), Pengda (provinsi), atau PB; pengurus yang berwenang menjawab secara tertulis.
Galat: "Isi pertanyaan wajib diisi", "Nama wajib diisi", "Nomor WhatsApp tidak valid. Contoh: 081234567890", "Pilih provinsi dan kab/kota Anda terlebih dahulu", "Terlalu banyak tiket dibuat. Coba lagi nanti." (batas sekitar 6 tiket per jam), "Terlalu banyak pertanyaan. Tunggu beberapa menit lalu coba lagi."
<!-- sumber: backend/src/controllers/helpdeskController.js (buatTiket), backend/src/routes/helpdesk.js, frontend/src/components/helpdesk/HelpdeskWidget.jsx -->

## Helpdesk: memantau dan membalas tiket saya
Kata kunci: cek tiket, status tiket, tiket saya, balas tiket, tiket selesai, kode tiket hilang, lacak tiket, tiket menunggu, tiket dijawab
Untuk: semua
- Akun login: buka "Tiket Saya" di widget helpdesk; semua tiket akun tampil, bisa dibalas lewat kolom "Tulis balasan...".
- Tanpa login: klik "Cek tiket", isi kode tiket (mis. HD-261031-A1B2C3) dan Nomor WhatsApp yang dipakai saat membuat tiket. Tiket yang dibuat di perangkat yang sama juga tampil di "Tiket di perangkat ini".
- Arti status: Menunggu/Baru (belum ditangani), Diproses (sedang ditangani), Dijawab (pengurus sudah membalas, Anda boleh membalas lagi), Selesai (ditutup).
- Tiket Selesai tidak bisa dibalas: "Tiket sudah selesai. Buat tiket baru bila masih ada pertanyaan."
- Galat: "Pesan tidak boleh kosong", "Tiket tidak ditemukan" (kode atau nomor WhatsApp tidak cocok), "Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi."
<!-- sumber: backend/src/routes/helpdesk.js, backend/src/controllers/helpdeskController.js, frontend/src/components/helpdesk/HelpdeskWidget.jsx -->

## Pengurus: mengelola tiket helpdesk (Pengcab, Pengda, PB)
Kata kunci: kelola tiket, balas tiket, teruskan tiket, ubah status tiket, helpdesk admin, FAQ bot, kategori helpdesk, belum terjawab, draf balasan AI, tiket baru
Untuk: pengcab, pengprov, PB
Menu "Helpdesk" di dasbor (ada penanda jumlah tiket baru).
- Cakupan: Pengcab melihat tiket wilayah kab/kota, Pengda provinsi, PB semuanya.
- Buka tiket, balas ("Balasan tidak boleh kosong" bila kosong), ubah status (Baru, Diproses, Dijawab, Selesai), atau "Teruskan" ke tingkat di atasnya ("Tiket sudah berada di PB" bila sudah di PB; pesan "Tiket diteruskan ke <tingkat>").
- Tersedia draf balasan dari asisten AI; bila kuota AI habis muncul "Asisten AI sedang tidak tersedia (kuota habis atau belum diatur). Coba lagi beberapa menit lagi."
- Khusus PB: tab "FAQ", "Kategori & Rute", "Belum Terjawab", "Pengaturan", dan "WhatsApp" untuk mengelola basis pengetahuan bot dan percakapan WhatsApp helpdesk. Galat umum: "Kategori, pertanyaan, dan jawaban wajib diisi", "Slug kategori sudah dipakai", "Nomor WhatsApp PB tidak valid. Contoh: 081234567890".
<!-- sumber: backend/src/routes/helpdesk.js, backend/src/controllers/helpdeskController.js, frontend/src/pages/helpdesk/HelpdeskAdminPage.jsx -->

## Pengcab, Pengprov, PB: melengkapi profil sekretariat dan mengatur akun sendiri
Kata kunci: profil sekretariat, nama pengelola, nomor telepon sekretariat, alamat sekretariat, profil akun, ubah profil, nomor rekening, rekening pengda, ganti password
Untuk: pengcab, pengprov, PB
Menu "Profil" di dasbor.
- Profil sekretariat wajib: "Nama Pengelola" (minimal 3 karakter), "Nomor Telepon" (format nomor yang valid, contoh 081234567890), "Alamat Sekretariat" (minimal 10 karakter). Pesan: "Profil sekretariat berhasil disimpan", "Nama pengelola minimal 3 karakter", "Nomor telepon tidak valid. Contoh: 081234567890", "Alamat sekretariat minimal 10 karakter". Akun belum dapat dipakai penuh sebelum lengkap.
- Nomor rekening untuk pencairan/penerimaan dapat disimpan ("No. Rekening berhasil diperbarui").
- Ganti password: kolom password lama dan baru (minimal 6 karakter); "Password lama salah" bila keliru. Pengcab dan Pengprov yang masih memakai password bawaan wajib menggantinya lebih dulu.
- Logo organisasi tampil dari KTA terakhir.
<!-- sumber: backend/src/controllers/userController.js, backend/src/utils/profileCompletion.js, backend/src/controllers/authController.js -->

## Klub: profil akun, wilayah, dan data yang perlu dilengkapi
Kata kunci: profil klub, lengkapi profil, ubah data klub, email klub, nomor HP klub, wilayah klub, provinsi kota klub, ubah data KTA
Untuk: anggota/klub
- Tab "Profil" menampilkan kartu keanggotaan: "Anggota sejak", "Berlaku s.d.", kontak (Email, Telepon, Alamat), data klub (Provinsi, Kota/Kabupaten, Alamat klub, Sekolah, Ketua, Pelatih, Manajer, Iuran) dan dokumen (SK Pendirian, AD/ART, Logo Klub, Bukti Bayar).
- Provinsi dan Kota/Kabupaten klub menentukan Pengcab/Pengda yang memverifikasi dan harus lengkap sebelum menambah atlet atau mengajukan KTA. Pilih sesuai domisili klub.
- Data KTA yang sudah terbit dapat dikoreksi lewat jendela "Edit Data KTA" (hanya setelah KTA terbit: "Data hanya dapat diubah setelah KTA terbit"). Logo JPG/PNG maks 2MB, dokumen klub PDF/JPG/PNG/WebP maks 2MB, email harus valid dan unik ("Email sudah digunakan"), No. HP hanya angka, alamat sekretariat maksimal 45 karakter. Pengcab, Pengda, dan PB juga dapat membuka jendela ini dan membuat ulang KTA setelah data diubah.
- Untuk perubahan lain (mis. nama klub atau wilayah salah) hubungi Pengcab/Pengda atau buat tiket helpdesk.
<!-- sumber: frontend/src/pages/dashboard/AnggotaDashboard.jsx, backend/src/controllers/ktaController.js (updateApplicationData) -->

## Finance dan penarikan saldo Pengcab/Pengda
Kata kunci: finance, saldo, penarikan saldo, tarik saldo, pencairan, saldo pengcab, saldo pengda, pendapatan KTA, ajukan penarikan, periode penarikan, berita acara pencairan
Untuk: pengcab, pengprov, PB
Menu "Finance" di dasbor Pengcab/Pengda menampilkan pendapatan, saldo, dan riwayat pengajuan penarikan.
1. Pilih periode "Dari" dan "Sampai" (bulan-tahun). Penarikan hanya sampai bulan yang sudah selesai (maksimal 1 bulan sebelum bulan berjalan).
2. Isi Nominal, nama bank, nomor rekening (atas nama), unggah "Dokumen pengajuan" (wajib), catatan opsional.
3. Kirim: "Pengajuan penarikan saldo berhasil dikirim". PB memprosesnya: Diproses (pending) -> Disetujui -> Dicairkan (PB mengunggah bukti transfer dan berita acara) atau Ditolak.
Galat: "Penarikan hanya sampai bulan yang sudah selesai (maks. 1 bulan sebelum bulan berjalan)", "Nominal penarikan melebihi saldo yang bisa diajukan: Rp ...", "Tidak ada saldo yang bisa diajukan untuk periode ini. Seluruh pendapatan sampai bulan tersebut sudah diajukan atau dicairkan.", "Dokumen pengajuan wajib diunggah", "Nama bank dan nomor rekening wajib diisi", "Wilayah akun belum lengkap, tidak dapat mengajukan penarikan".
PB dapat menyesuaikan saldo (penyesuaian tercatat dan dapat dibatalkan) dan menyelesaikan rekap pembayaran dengan bukti transfer.
<!-- sumber: backend/src/controllers/pbPaymentController.js, backend/src/routes/pbPayment.js -->

## PB: mengelola akun, operator, reset password, dan suspend
Kata kunci: kelola akun, reset password pengguna, suspend klub, nonaktifkan pengcab, hapus akun, operator PB, buat akun pengcab, password bawaan, akun dinonaktifkan, daftar pengguna
Untuk: PB, pengcab, pengprov
Menu "Pengguna" dan "Sekretariat" di dasbor PB.
- PB dapat mereset password akun (konfirmasi: "Password <nama> berhasil direset"; password baru minimal 6 karakter), mengaktifkan/menonaktifkan akun Pengcab dan Pengda ("Hanya akun Pengcab dan Pengda yang bisa diaktif/nonaktifkan dari fitur ini."), menghapus akun (ditolak bila masih punya pengajuan KTA: "User memiliki N pengajuan KTA. Hapus pengajuan KTA terlebih dahulu atau suspend user."), dan mereset password akun pelatih/juri.
- Pengcab, Pengda, dan PB dapat men-suspend akun klub di wilayahnya ("Hanya akun anggota yang dapat disuspend.", "Akun ini di luar wilayah Anda.").
- PB dapat membuat akun operator (Username dan nama wajib; password minimal 8 karakter; "Username sudah dipakai"). Operator hanya melihat menu yang diizinkan dan tidak boleh mengelola operator lain ("Operator tidak boleh mengelola operator").
- Pengguna yang lupa password tanpa akses email dapat meminta PB mereset; password hasil reset adalah password bawaan sehingga wajib diganti saat login (Pengcab/Pengda).
<!-- sumber: backend/src/controllers/userController.js, backend/src/routes/users.js -->

## Rapat online (Pengcab, Pengda, PB)
Kata kunci: rapat online, meeting, zoom, video rapat, buat rapat, ID rapat, passcode rapat, undang peserta, host rapat, gabung rapat
Untuk: pengcab, pengprov, PB
Menu "Rapat Online" di dasbor (fitur ini disembunyikan dari tampilan klub/anggota, tetapi halaman rapat /meeting/<nomor> dapat dibuka akun klub, Pengcab, Pengda, PB yang diundang).
1. Buat rapat: isi topik (wajib: "Topik rapat wajib diisi"), peserta undangan, dan opsi lain yang tersedia di form.
2. Bagikan "ID Rapat" dan "Passcode" ke peserta. Host dapat menerima peserta yang menunggu, membisukan peserta, mengunci rapat, mengeluarkan peserta, mengubah atau membatalkan rapat (hanya host).
3. Peserta masuk lewat /meeting/<nomor>.
Galat: "Passcode rapat salah", "Anda tidak diundang ke rapat ini", "Rapat belum dimulai oleh host", "Rapat dikunci oleh host", "Rapat ini sudah berakhir", "Anda telah dikeluarkan dari rapat ini oleh host", "Rapat sedang berlangsung. Akhiri rapat dulu sebelum membatalkannya.", "Layanan video belum dikonfigurasi. Hubungi admin..." (gangguan layanan, hubungi admin).
<!-- sumber: backend/src/controllers/meetingController.js, backend/src/routes/meeting.js, frontend/src/pages/meeting/MeetingRoom.jsx -->

## Pendaftaran Rakernas (Rapat Kerja Nasional)
Kata kunci: rakernas, pendaftaran rakernas, surat mandat, barcode rakernas, check in rakernas, batal rakernas, hadir tidak hadir, daftar rakernas, scan barcode rakernas
Untuk: pengcab, pengprov (perwakilan), PB
1. Buka halaman /rakernas/register ("Pendaftaran Rakernas - Rapat Kerja Nasional FORBASI").
2. Isi Nama, Jabatan, Perwakilan (PENGDA atau PENGCAB), Email, Alamat Sekretariat, No. Telp/WA, Peserta, Konfirmasi Kehadiran (Hadir/Tidak Hadir), dan unggah "Surat Mandat" (PDF/JPG/PNG, maks 4MB).
3. Setelah "Pendaftaran berhasil!" unduh barcode ("Simpan barcode ini untuk masuk ke venue Rakernas"). Barcode dicek panitia saat check-in.
Galat: "Semua field wajib diisi", "Surat Mandat wajib diupload", "Ukuran file maksimal 4MB", "Format file harus JPG, PNG, atau PDF", "Perwakilan harus pengda atau pengcab", "Konfirmasi harus hadir atau tidak_hadir".
PB mengelola daftar peserta (menu "Rakernas"): lihat, batalkan pendaftaran, check-in dengan barcode, hapus.
<!-- sumber: backend/src/controllers/rakernasController.js, frontend/src/pages/rakernas/RakernasRegister.jsx -->

## Penunjukan juri event dan surat tugas juri
Kata kunci: juri event, surat tugas juri, komite juri, tunjuk juri, surat rekomendasi lomba, dokumen lomba dan juri, penunjukan juri, juri pbb
Untuk: penyelenggara, komite juri, PB
Setelah event penyelenggara disetujui, juri ditunjuk oleh Komite Juri.
1. Komite Juri (akun role komite juri, /komite-juri) memilih event dan menunjuk juri yang memenuhi syarat (minimal satu juri: "Minimal satu juri harus ditunjuk"). Hasilnya diteruskan ke PB ("Juri ditunjuk dan diteruskan ke PB").
2. PB (menu "Surat Tugas Juri") menyetujui: terbit "Surat Rekomendasi Lomba dan Surat Tugas Juri". PB dapat mengembalikan ke Komite dengan alasan wajib ("Alasan pengembalian wajib diisi supaya Komite tahu apa yang harus direvisi"). Syarat terbit: tanda tangan Ketua Umum PB sudah diunggah di pengaturan KTA PB.
3. Penyelenggara melihat dokumen di menu "Juri" (halaman "Dokumen Lomba & Juri").
<!-- sumber: backend/src/controllers/juriController.js, backend/src/routes/juri.js, frontend/src/pages/juri/JuriList.jsx -->

## Halaman publik: verifikasi KTA/atlet, katalog, daftar tim Kejurnas
Kata kunci: cek KTA, verifikasi KTA, KTA valid, scan barcode KTA, katalog klub, katalog juri, katalog pelatih, daftar atlet, tim kejurnas disetujui, organisasi pengda pengcab, SK verify
Untuk: semua
Tanpa login:
- Verifikasi KTA: pindai barcode di KTA atau buka /verify/<kode>. Hasil "KTA VALID" menampilkan Nama Klub, Pelatih, Manajer, Provinsi, No. KTA, Diterbitkan; atau "KTA tidak ditemukan". KTA nonaktif ditandai nonaktif beserta alasannya.
- Verifikasi atlet: /verify-atlet/<kode> (dari QR kartu atlet).
- Verifikasi SK Kepengurusan: /sk-kepengurusan/verify/<kode> dari QR di SK.
- Katalog: halaman /katalog/<jenis> untuk Klub Anggota (klub dengan KTA terbit), Atlet FORBASI, Juri Berlisensi, Pelatih Berlisensi.
- Organisasi: halaman /organisasi/<jenis> (mulai dari /organisasi/pengda) menampilkan profil organisasi pengurus daerah.
- Tim Kejurnas yang disetujui: /kejurnas/teams (cari nama klub, filter kategori dan region).
<!-- sumber: frontend/src/App.jsx, frontend/src/pages/public/, backend/src/controllers/ktaController.js (getByBarcode) -->

## Login lewat situs regional (SSO) dan akun Pengda Jawa Barat
Kata kunci: SSO, login jabar, forbasi jabar, login regional, akun jabar, sso-login, vote jabar, rekomendasi jabar
Untuk: pengprov, pengcab, klub
Untuk wilayah Jawa Barat, tersedia sistem regional (jabar.forbasi.or.id) yang terhubung dengan FORBASI pusat. Akun dari regional dapat masuk ke pusat lewat tautan SSO (halaman /sso-login): sistem mencocokkan akun dengan data pusat.
- Bila muncul "Akun tidak ditemukan di FORBASI Pusat. Pastikan akun sudah terdaftar.", akun belum ada di pusat; daftar atau hubungi PB.
- "Token SSO tidak valid atau sudah expired." : ulangi dari situs regional.
- Akun PB tidak bisa login lewat subdomain regional.
Beberapa fitur khusus Jawa Barat: pendaftaran Kejurda mandiri oleh klub, menu "Rekomendasi" (permohonan rekomendasi event) untuk Pengda Jabar, dan pengajuan vote oleh penyelenggara Jabar ("Pengajuan vote hanya untuk penyelenggara Jawa Barat").
<!-- sumber: backend/src/controllers/authController.js (ssoLogin), backend/src/controllers/voteController.js, frontend/src/pages/auth/SSOCallback.jsx -->

## Notifikasi akun dan notifikasi push
Kata kunci: notifikasi, push notification, pemberitahuan, notif tidak muncul, izinkan notifikasi, pengumuman PB, kirim notifikasi, notif forbasi, pemberitahuan masuk
Untuk: semua
- Sistem mengirim pemberitahuan ke akun terkait pada peristiwa penting, misalnya: "Undangan Kejurnas", "Pengajuan Kejurnas disetujui/ditolak", "Surat rekomendasi Pengcab tersedia", "SK PB tersedia", "Pengajuan SK terkirim", "Tiket Helpdesk baru", "Biaya Kejurnas dikembalikan".
- Notifikasi push ke perangkat aktif bila browser/ponsel mengizinkan (pilih Izinkan saat diminta). Bila tidak muncul, cek izin notifikasi di pengaturan browser dan pastikan tidak diblokir.
- PB dapat mengirim pengumuman ke semua pelanggan: menu "Notifikasi" (Judul, Isi Pesan, URL Tujuan opsional) dan melihat statistik (Subscribers, Terkirim, Clicks).
<!-- sumber: backend/src/routes/notifications.js, backend/src/controllers/kejurnasAlurController.js (kabari), frontend/src/pages/notifications/NotificationPanel.jsx -->

## Batas ukuran dan format berkas unggahan
Kata kunci: ukuran file maksimal, format file, file terlalu besar, upload gagal, berkas ditolak, JPG PNG PDF, maksimal 2MB, maksimal 5MB, batas upload, foto terlalu besar
Untuk: semua
Aturan umum: JPG, PNG, WebP, atau PDF (sebagian kolom hanya gambar atau hanya PDF). Pesan galat umum: "Format file tidak didukung. Gunakan JPG, PNG, WebP, atau PDF." dan "<nama berkas> terlalu besar. Ukuran maksimal N MB per file."
Batas ukuran per berkas:
- Pengajuan KTA (SK, logo, AD/ART), konfigurasi KTA/stempel: 2 MB. Logo KTA diperkecil otomatis di browser sebelum dicek.
- Tanda tangan KTA (gambar): maksimal 5 MB, PNG/JPG.
- Lisensi pelatih/juri (dokumen persyaratan): 5 MB; stempel sertifikat 2 MB (JPG/PNG); SK lisensi PDF 10 MB.
- Event penyelenggara dan Kejurcab: 5 MB (JPG, PNG, PDF, DOC, DOCX).
- Atlet: foto maks 5 MB (JPG/PNG/WebP).
- Kejurda (bukti prestasi, rekomendasi, bukti transfer): 5 MB.
- Kejurnas: berkas kontingen dan formulir 10 MB (surat rekomendasi klub maks 5 MB); foto paket/galeri 8 MB (JPG/PNG/WebP); dokumen juknis PDF 30 MB.
- SK Kepengurusan: 10 MB (PDF untuk dokumen, JPG/PNG/WebP untuk foto pengurus).
Di HP, simpan dulu berkas dari WhatsApp/Drive ke memori ponsel lalu pilih ulang bila muncul pesan "tidak bisa dibaca".
<!-- sumber: backend/src/middleware/upload.js, frontend/src/pages/kta/KtaSubmitForm.jsx -->

## Pengajuan KTA tidak muncul di Pengcab/Pengda, atau salah wilayah
Kata kunci: KTA tidak muncul pengcab, bukan wilayah pengcab anda, salah kota, salah provinsi, pengajuan nyasar, pengcab tidak melihat pengajuan, wilayah salah, pindah cabang
Untuk: anggota/klub, pengcab, pengprov
- Pengajuan KTA diarahkan otomatis ke Pengcab yang kota/kabupatennya sama dengan data klub, lalu ke Pengda provinsi yang sama. Pengcab hanya melihat pengajuan dari kota/kabupaten akunnya; Pengda dari provinsinya; PB melihat semuanya.
- Bila pengajuan tidak muncul atau muncul pesan "Pengajuan ini bukan wilayah Pengcab Anda" / "...Pengda Anda", biasanya Provinsi/Kota klub yang dipilih saat mengajukan tidak sama dengan wilayah akun pengurus. Pastikan pilihan Provinsi dan Kota/Kabupaten benar.
- Klub yang salah memilih wilayah dapat mengajukan ulang bila ditolak, atau meminta PB/pengurus memperbaiki lewat helpdesk.
- Pesan saat mengajukan: "Provinsi dan Kota/Kabupaten wajib diisi. Silakan pilih wilayah ulang lalu kirim kembali." dan "Kota/Kabupaten tidak sesuai dengan provinsi. Silakan pilih wilayah ulang."
<!-- sumber: backend/src/controllers/ktaController.js (getApplications, updateStatus, submitApplication) -->

## Statistik dan rekap data di dasbor pengurus
Kata kunci: statistik, jumlah klub, statistik KTA, statistik atlet, grafik anggota, data atlet PB, rekap pengajuan, anggota cabang, KTA terbit
Untuk: pengcab, pengprov, PB
- Menu "Statistik" di dasbor Pengcab, Pengda, dan PB menampilkan grafik dan rekap sesuai wilayah akun (Pengcab: kota/kabupaten, Pengda: provinsi, PB: nasional).
- Menu "Pengajuan KTA" menampilkan hitungan Total Pengajuan, serta jumlah menunggu, disetujui, dan ditolak, dengan penyaring status dan kotak cari nama klub.
- "Anggota Cabang"/"Daftar Anggota" dan "KTA Terbit" menampilkan klub di wilayah beserta status KTA; data dapat diekspor.
- PB memiliki menu "Data Atlet" untuk melihat atlet seluruh klub beserta statistik dan sebarannya.
<!-- sumber: backend/src/routes/statistik.js, backend/src/routes/atlet.js, frontend/src/pages/dashboard/PengcabDashboard.jsx, frontend/src/pages/dashboard/PbDashboard.jsx -->
