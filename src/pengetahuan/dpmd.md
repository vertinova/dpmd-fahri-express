# Sistem Informasi DPMD Kabupaten Bogor

## Bagaimana alur Bantuan Keuangan (Bankeu) dari desa sampai DPMD?
Kata kunci: bankeu, bantuan keuangan, alur bankeu, proposal bankeu, spked, tahapan, verifikasi, dinas terkait, kecamatan, dpmd, status proposal, siapa yang memeriksa
Untuk: semua
Alur proposal Bantuan Keuangan TA 2026 (dan 2027):
1. Desa mengunggah proposal PDF per kegiatan, lalu mengunggah Surat Pengantar dan Surat Permohonan dan mengirimkannya ke Kecamatan.
2. Desa menekan "Kirim Semua ke Dinas Terkait" (pengajuan awal hanya bisa 1 kali).
3. Dinas Terkait (sesuai jenis kegiatan) memeriksa. Jika disetujui, proposal diteruskan ke Kecamatan. Jika perlu revisi atau ditolak, kembali ke desa.
4. Kecamatan memeriksa (ada tim verifikasi), membuat Berita Acara dan Surat Pengantar Kecamatan, lalu menekan kirim ke DPMD. Jika perlu revisi atau ditolak, kembali ke desa.
5. DPMD (bidang SPKED) memberi persetujuan akhir. Disetujui DPMD = proposal selesai. Jika perlu revisi atau ditolak, kembali ke desa.
Menu desa: Bantuan Keuangan, pilih TA 2026, tab Pengajuan. Pantau di tab Tracking.
Bila ragu soal status, buka tab Tracking: di sana terlihat tahap Desa, Dinas Terkait, Kecamatan, DPMD.
<!-- sumber: be/src/controllers/bankeuProposal.controller.js, dinasVerification.controller.js, bankeuVerification.controller.js, dpmdVerification.controller.js; fe/src/pages/desa/bankeu/DesaBankeuPage.jsx -->

## Di mana menu Bantuan Keuangan dan tahun anggaran mana yang tersedia?
Kata kunci: menu bankeu, bantuan keuangan di mana, tahun anggaran, TA 2025, TA 2026, TA 2027, tab pengajuan, tracking, penyaluran, lpj, tidak ada menu bankeu
Untuk: desa
Tautan: /desa/bankeu
Buka menu "Bantuan Keuangan" di sidebar (bagian Bantuan Keuangan), lalu pilih tahun anggaran:
- TA 2025: tab Proposal dan LPJ (proposal diunggah langsung ke DPMD).
- TA 2026: tab Pengajuan, Tracking, Bankeu Perubahan, Penyaluran T1 & T2, dan LPJ.
- TA 2027: tab Pengajuan dan Tracking.
Tiap tahun punya proposal terpisah, tidak tercampur. Tombol panah kiri untuk kembali ke pilihan tahun.
Jika menu atau tab tidak muncul, akun Anda belum diberi izin fitur "Bantuan Keuangan" (atau "Bankeu Perubahan") oleh Admin Desa. Minta Admin Desa mengaktifkan di menu Manajemen Akun.
<!-- sumber: fe/src/pages/desa/bankeu/DesaBankeuPage.jsx, fe/src/layouts/DesaLayout.jsx, fe/src/constants/desaPermissions.js -->

## Mengunggah proposal Bantuan Keuangan (desa)
Kata kunci: upload proposal, unggah proposal, bankeu, tambah proposal, pilih program, infrastruktur, non infrastruktur, judul kegiatan, anggaran usulan, file pdf proposal, cover proposal
Untuk: desa
Tautan: /desa/bankeu
1. Menu Bantuan Keuangan, pilih TA 2026, tab Pengajuan.
2. Pilih kelompok Infrastruktur atau Non-Infrastruktur, lalu "Pilih Program Infrastruktur" / "Pilih Program Non-Infrastruktur" dan "Pilih Judul Kegiatan".
3. Isi Nama Kegiatan, Volume, Lokasi, dan Anggaran Usulan (semuanya wajib).
4. Pilih file proposal, lalu unggah.
Syarat: berkas harus PDF, maksimal 10 MB. Anggaran usulan maksimal Rp 1.500.000.000 (1,5 miliar) per proposal.
Template dan contoh dokumen ada di tombol "Download Format Dokumen" (Cover Proposal dan Template Dokumen Desa).
Sebelum dikirim, proposal masih bisa diedit atau diganti file-nya. Proposal yang sudah dikirim tidak bisa diedit atau dihapus.
Pesan yang sering muncul: "Silakan pilih file PDF terlebih dahulu", "File harus berformat PDF", "Ukuran file maksimal 10MB", "Nama kegiatan wajib diisi terlebih dahulu", "Total Anggaran Melebihi Batas".
<!-- sumber: fe/src/pages/desa/bankeu/BankeuProposalPage.jsx; be/src/controllers/bankeuProposal.controller.js -->

## Mengunggah Surat Pengantar dan Surat Permohonan proposal Bankeu
Kata kunci: surat pengantar, surat permohonan, dokumen pendukung proposal, surat belum dikirim, kirim surat ke kecamatan, upload surat bankeu, surat desa, surat kecamatan, upload surat, surat pengantar desa
Untuk: desa
Tautan: /desa/bankeu
Sebelum proposal bisa dikirim ke Dinas Terkait, desa wajib mengirim dua surat ke Kecamatan:
1. Di tab Pengajuan, cari bagian "Dokumen Pendukung Proposal".
2. Unggah "Surat Pengantar Proposal" dan "Surat Permohonan Proposal" (PDF, maksimal 5 MB per surat).
3. Tekan tombol kirim surat; konfirmasi "Kirim Surat ke Kecamatan?" lalu "Ya, Kirim Surat".
Status surat: Belum Dikirim, Dikirim ke Kecamatan, Menunggu Review Kecamatan, Surat Disetujui Kecamatan, Surat Ditolak Kecamatan / Perlu Revisi.
Pesan galat: "Surat Belum Dikirim" (kedua surat belum dikirim ke Kecamatan), "Upload kedua surat (Pengantar & Permohonan) terlebih dahulu sebelum mengirim ke Kecamatan", "Surat Pengantar dan Surat Permohonan harus diupload terlebih dahulu".
Kecamatan juga baru bisa meneruskan proposal ke DPMD bila kedua surat desa ini sudah ada.
<!-- sumber: be/src/controllers/desaBankeuSurat.controller.js; fe/src/pages/desa/bankeu/BankeuProposalPage.jsx -->

## Mengirim proposal Bankeu ke Dinas Terkait (pengajuan awal)
Kata kunci: kirim proposal, kirim ke dinas, kirim semua ke dinas terkait, submit bankeu, konfirmasi pengiriman, tidak bisa dikirim, hanya 1 kali, kirim bankeu, kirim proposal bankeu, proposal tidak terkirim
Untuk: desa
Tautan: /desa/bankeu
1. Pastikan semua kegiatan yang diajukan sudah diunggah dan kedua surat sudah dikirim ke Kecamatan.
2. Di tab Pengajuan tekan "Kirim Semua ke Dinas Terkait" (atau tombol kirim per proposal).
3. Pada "Konfirmasi Pengiriman" baca peringatan, lalu "Ya, Saya Yakin & Kirim!".
Penting: pengiriman awal ke Dinas Terkait hanya bisa dilakukan 1 kali untuk proposal yang sama. Setelah dikirim, proposal dikunci sampai dikembalikan untuk revisi.
Galat yang mungkin muncul:
- "Pengajuan saat ini ditutup oleh DPMD. Silakan hubungi DPMD untuk informasi lebih lanjut." (lihat topik pengajuan ditutup)
- "Tidak ada proposal yang perlu dikirim" (semua sudah terkirim atau belum ada proposal).
- "Jaringan Lemah": kirim ditolak aplikasi saat sinyal buruk; coba lagi saat koneksi stabil.
<!-- sumber: be/src/controllers/bankeuProposal.controller.js (submitToDinasTerkait); fe BankeuProposalPage.jsx -->

## Kenapa muncul "Pengajuan Ditutup" di Bankeu atau Bankeu Perubahan?
Kata kunci: pengajuan ditutup, tidak bisa kirim, jadwal pengajuan, dibuka kapan, tutup oleh dpmd, bankeu ditutup, jadwal bankeu, buka kembali pengajuan
Untuk: desa
Pesan: "Pengajuan saat ini ditutup oleh DPMD. Silakan hubungi DPMD untuk informasi lebih lanjut." (untuk Bankeu Perubahan: "Pengajuan Bankeu Perubahan saat ini ditutup oleh DPMD.").
Artinya DPMD sedang menutup pengiriman untuk tahun anggaran tersebut. DPMD dapat mengatur buka/tutup per tahun anggaran, bahkan dengan jadwal hari dan jam tertentu (waktu Jakarta). Jadwal pastinya diatur DPMD dan tidak tetap, jadi tidak ada tanggal tenggat yang berlaku umum. Hubungi DPMD (bidang SPKED) atau tanyakan lewat menu Pesan untuk jadwal berikutnya.
Kecamatan juga punya pengaturan sendiri untuk pengiriman ke DPMD: "Pengiriman ke DPMD saat ini ditutup. Silakan hubungi DPMD untuk informasi lebih lanjut."
Khusus desa yang sudah punya proposal berjalan: DPMD dapat membuka kembali akses unggah proposal baru untuk satu desa tanpa memengaruhi proposal yang sudah berjalan.
<!-- sumber: be/src/controllers/appSettings.controller.js (evaluateBankeuSchedule), bankeuProposal.controller.js, dpmdVerification.controller.js (reopen) -->

## Apa arti status proposal Bankeu (Menunggu, Di Dinas, Revisi, Ditolak, Disetujui)?
Kata kunci: status proposal, arti status, menunggu verifikasi, perlu revisi, ditolak dinas, revisi kecamatan, di kecamatan, disetujui, troubleshoot dpmd, belum dikirim, tracking
Untuk: desa
Tautan: /desa/bankeu
Status di tab Tracking dan Pengajuan:
- Belum Dikirim: proposal sudah diunggah tapi belum dikirim.
- Dikirim ke Dinas / Di Dinas: sedang diperiksa Dinas Terkait.
- Di Kecamatan: lolos Dinas, sedang diperiksa Kecamatan.
- Disetujui Kecamatan: Kecamatan setuju, menunggu Kecamatan mengirim ke DPMD.
- Diterima DPMD: Kecamatan sudah mengirim ke DPMD; di layar desa tahap ini ditandai selesai. DPMD masih dapat menyetujui atau mengembalikan proposal.
- Revisi Dinas / Revisi Kecamatan / Perlu Revisi: harus diperbaiki sesuai catatan, lalu unggah ulang dan kirim ulang.
- Ditolak Dinas / Ditolak Kecamatan: ditolak, perlu diperbaiki dan diunggah ulang.
- Troubleshoot DPMD: DPMD mengembalikan proposal dengan catatan khusus agar diperbaiki desa.
- Disetujui DPMD: persetujuan akhir (final).
Pada tampilan verifikator, "Perlu Revisi" dipakai untuk revisi maupun tolak.
<!-- sumber: fe/src/pages/desa/bankeu/BankeuTrackingTab.jsx, be/prisma/schema.prisma (status proposal), controllers verifikasi -->

## Proposal Bankeu dikembalikan (revisi atau ditolak), bagaimana memperbaiki dan mengirim ulang?
Kata kunci: revisi proposal, ditolak, upload ulang, kirim ulang, perbaiki proposal, catatan verifikator, bandingkan, kirim ulang ke dinas, kirim ulang ke kecamatan, dikembalikan
Untuk: desa
Tautan: /desa/bankeu
1. Buka tab Pengajuan atau Tracking, baca catatan dari Dinas, Kecamatan, atau DPMD pada proposal tersebut. Untuk revisi, percakapan juga dibuat otomatis di menu Pesan.
2. Pada kartu proposal bagian "Upload Ulang Proposal" (ada label Dari DINAS, Dari KECAMATAN, atau TROUBLESHOOT DPMD), unggah PDF perbaikan (boleh ubah nama kegiatan dan anggaran).
3. Tekan "Kirim Ulang Semua ke Dinas Terkait" atau "Kirim Ulang Semua ke Kecamatan", lalu "Ya, Kirim Ulang!".
Tujuan kirim ulang tergantung asal pengembalian: ditolak Kecamatan kembali langsung ke Kecamatan; ditolak Dinas atau DPMD kembali ke Dinas Terkait dan diperiksa dari awal.
Galat: "Tidak ada proposal revisi yang perlu dikirim ulang. Upload ulang proposal yang ditolak terlebih dahulu." artinya PDF perbaikan belum diunggah ulang. "Hanya proposal dengan status revisi atau ditolak yang dapat diupdate".
<!-- sumber: be/src/controllers/bankeuProposal.controller.js (resubmitProposal, updateProposal) -->

## Pesan galat saat mengunggah, mengedit, atau menghapus proposal Bankeu
Kata kunci: gagal upload proposal, error upload, proposal tidak bisa dihapus, tidak bisa diedit, file terlalu besar, anggaran melebihi batas, proposal tidak ditemukan, gagal kirim proposal, error bankeu, file pdf tidak bisa diupload
Untuk: desa
Tautan: /desa/bankeu
- "Minimal 1 kegiatan dan judul proposal wajib diisi": pilih kegiatan dan isi judul.
- "File proposal wajib diupload": belum memilih PDF.
- "Hanya file PDF yang diperbolehkan untuk proposal": ganti ke PDF. Ukuran maksimal 10 MB; kompres bila lebih.
- "Anggaran usulan tidak boleh lebih dari Rp 1.500.000.000": turunkan nominal.
- "Proposal yang sudah dikirim ke Kecamatan atau Dinas tidak dapat diedit": yang sudah terkirim terkunci, tunggu hasil verifikasi.
- "Proposal yang sudah dikirim tidak dapat dihapus": setelah terkirim hanya bisa diunggah ulang bila dikembalikan.
- "Proposal yang sudah diverifikasi tidak dapat dihapus".
- "Anda tidak memiliki akses untuk mengupdate proposal ini": proposal milik desa lain atau akun tidak berizin.
- "Tidak Bisa Dihapus: Minimal harus ada 1 kegiatan dalam proposal".
Jika terus gagal, periksa sinyal; jika muncul "Jaringan Lemah" tunggu koneksi stabil.
<!-- sumber: be/src/controllers/bankeuProposal.controller.js; fe BankeuProposalPage.jsx -->

## Bagaimana memantau posisi proposal Bankeu (Tracking)?
Kata kunci: tracking bankeu, pantau proposal, posisi proposal, sudah sampai mana, status tracking, catatan verifikator, riwayat, status proposal saya, proposal sudah dicek belum, lacak proposal
Untuk: desa
Tautan: /desa/bankeu
Buka Bantuan Keuangan, pilih TA, lalu tab "Tracking". Tampil garis tahapan Desa, Dinas Terkait, Kecamatan, DPMD untuk tiap proposal, lengkap dengan status tiap tahap (Selesai, Sedang Diproses, Perlu Revisi, Ditolak, Menunggu) dan catatan dari pemeriksa. Ada juga status dua surat (Pengantar dan Permohonan): sudah diunggah atau belum, dan hasil review Kecamatan.
Filter status tersedia untuk menyaring proposal. Bila catatan revisi muncul, ikuti topik "Proposal dikembalikan".
<!-- sumber: fe/src/pages/desa/bankeu/BankeuTrackingTab.jsx -->

## Di mana melihat penyaluran Bantuan Keuangan Tahap 1 dan Tahap 2?
Kata kunci: penyaluran, pencairan, tahap 1, tahap 2, T1 T2, realisasi bankeu, dana cair, dicairkan, sudah cair belum
Untuk: desa
Tautan: /desa/bankeu
Menu Bantuan Keuangan, pilih TA 2026, tab "Penyaluran T1 & T2". Tampil kartu Tahap 1 dan Tahap 2 berisi status (mis. Dicairkan) dan realisasi dalam rupiah, serta total realisasi.
Datanya diunggah oleh DPMD (Bidang SPKED), bukan diisi desa. Bila tertulis "Data penyaluran TA 2026 belum diunggah DPMD" atau "Belum ada data penyaluran", berarti DPMD belum memasukkan data; tanyakan ke DPMD. Desa tidak dapat mengubah data ini.
<!-- sumber: fe/src/pages/desa/bankeu/DesaBankeuPenyaluranTab.jsx -->

## Bagaimana proposal dan LPJ Bantuan Keuangan TA 2025?
Kata kunci: bankeu 2025, TA 2025, proposal 2025, lpj 2025, unggah ke dpmd 2025, bankeu 2025 upload, proposal tahun 2025, lpj tahun 2025, bankeu tahun lalu, unggah proposal 2025
Untuk: desa
Tautan: /desa/bankeu
Pilih TA 2025 di menu Bantuan Keuangan. Ada dua tab: "Proposal" dan "LPJ". Berkas TA 2025 diunggah langsung ke DPMD tanpa tahapan Dinas dan Kecamatan, dan tanpa status persetujuan untuk proposalnya. Unggah PDF (hingga 10 berkas sekali unggah). Khusus LPJ TA 2025, tidak diwajibkan link video dan tidak ada bagian STS (itu mulai TA 2026).
<!-- sumber: fe/src/pages/desa/bankeu/DesaBankeuPage.jsx, DesaBankeuLpjPage.jsx -->

## Dinas Terkait: cara memverifikasi proposal Bankeu dan kenapa tidak bisa menyetujui
Kata kunci: dinas terkait, verifikasi dinas, verifikator, setujui proposal, perlu revisi, tanda tangan, profil saya, konfigurasi dinas, belum diberikan akses desa, data belum lengkap
Untuk: dinas terkait
Tautan: /dinas/bankeu
1. Menu "Verifikasi Bankeu": daftar proposal desa yang masuk ke dinas Anda.
2. Buka proposal, isi checklist/kuesioner verifikasi, lalu pilih "Setujui" atau tandai "Perlu Revisi" dengan catatan.
3. Setujui: proposal diteruskan ke Kecamatan (file proposal disimpan sebagai acuan). Revisi atau tolak: kembali ke desa, desa harus mengunggah ulang.
Syarat menyetujui: Data Diri (Nama dan Jabatan) dan Tanda Tangan Digital sudah dilengkapi di menu "Profil Saya", dan data PIC dinas lengkap di menu "Konfigurasi". Bila belum, muncul "Data Belum Lengkap" atau "Konfigurasi Dinas Belum Lengkap" dengan tombol "Ke Halaman Profil" / "Ke Halaman Konfigurasi".
Pesan lain: "Anda belum diberikan akses ke desa manapun. Hubungi admin dinas untuk mendapatkan akses." (admin dinas mengatur akses desa lewat "Kelola Verifikator"); "Anda tidak memiliki akses untuk memverifikasi proposal dari desa ini".
Saat jaringan lemah, aksi verifikasi diblokir sementara.
<!-- sumber: be/src/controllers/dinasVerification.controller.js; fe/src/pages/dinas/DinasVerificationPage.jsx, layouts/DinasLayout.jsx -->

## Kecamatan: cara memverifikasi proposal Bankeu desa dan mengirim ke DPMD
Kata kunci: kecamatan bankeu, verifikasi kecamatan, tim verifikasi, quisioner, berita acara, surat pengantar kecamatan, kirim ke dpmd, nomor surat, tanggal merah, batalkan persetujuan
Untuk: kecamatan
Tautan: /kecamatan/bankeu
Menu "Bantuan Keuangan" (bagian Verifikasi) kecamatan, pilih TA lalu desa.
1. Lengkapi "Tim Verifikasi" kecamatan (jabatan dan nama wajib; ketua tim hanya satu) dan pengaturan kop/tanda tangan.
2. Periksa tiap proposal yang sudah lolos Dinas: Setujui, Revisi, atau Tolak (revisi/tolak kembali ke desa dengan catatan). "Batalkan Persetujuan" hanya bisa sebelum dikirim ke DPMD.
3. Isi Quisioner tim, lalu Generate Berita Acara (tanggal tidak boleh tanggal merah) dan Generate Surat Pengantar (Nomor Surat wajib diisi).
4. Setelah semua proposal desa selesai direview, tekan "Kirim ke DPMD" lalu "Ya, Kirim ke DPMD".
Galat umum: "Masih ada N proposal yang belum direview", "belum memiliki Berita Acara", "belum memiliki Surat Pengantar", "Desa belum mengunggah Surat Pengantar Desa / Surat Permohonan Desa" (hubungi desa), "Pengiriman ke DPMD saat ini ditutup".
<!-- sumber: be/src/controllers/bankeuVerification.controller.js; fe/src/pages/kecamatan/bankeu/* -->

## DPMD (SPKED): persetujuan akhir proposal Bankeu, revisi dokumen kecamatan, troubleshoot
Kata kunci: dpmd bankeu, spked, persetujuan akhir, final approval, revisi dokumen kecamatan, troubleshoot revisi, buka kembali pengajuan, hapus proposal, edit detail proposal
Untuk: pegawai DPMD
Pegawai SPKED memeriksa proposal yang dikirim Kecamatan di halaman Verifikasi Bankeu DPMD. Pilihan tindakan:
- Setujui: persetujuan akhir DPMD.
- Revisi/Tolak: proposal kembali ke desa, semua status Dinas dan Kecamatan di-reset, desa harus mengajukan dari awal.
- Revisi dokumen kecamatan: hanya Surat Pengantar dan Berita Acara dikembalikan ke Kecamatan untuk dibuat ulang; status persetujuan Kecamatan tetap.
- Troubleshoot revisi: mengembalikan proposal dari tahap mana pun ke desa untuk diperbaiki dengan catatan wajib ("Catatan/alasan troubleshoot wajib diisi"). Hanya pegawai SPKED, kepala bidang, ketua tim, kepala dinas, dan superadmin.
- Buka kembali pengajuan satu desa, hapus proposal/surat desa, dan edit detail proposal (anggaran maks Rp 1.500.000.000).
Galat: "Proposal belum disetujui oleh Kecamatan".
<!-- sumber: be/src/routes/dpmdVerification.routes.js, controllers/dpmdVerification.controller.js -->

## Apa itu Berita Acara dan Surat Pengantar Kecamatan pada proposal Bankeu?
Kata kunci: berita acara, berita acara verifikasi, surat pengantar kecamatan, generate berita acara, revisi berita acara, qr berita acara, tanggal berita acara, ba kecamatan, sp kecamatan, dokumen kecamatan
Untuk: kecamatan
Berita Acara adalah dokumen hasil verifikasi proposal desa yang dibuat (generate) oleh Kecamatan di sistem, memuat tim verifikasi dan tanda tangan. Surat Pengantar Kecamatan adalah surat dari kecamatan ke DPMD. Keduanya wajib ada untuk setiap proposal yang disetujui sebelum dikirim ke DPMD.
Aturan: tanggal Berita Acara tidak boleh jatuh pada tanggal merah ("Tanggal Berita Acara tidak boleh jatuh pada tanggal merah ... Silakan pilih hari kerja."). Nomor Surat wajib diisi.
Bila DPMD meminta "revisi dokumen kecamatan", Berita Acara dan Surat Pengantar lama dikosongkan sehingga kecamatan harus membuat ulang lalu mengirim lagi ke DPMD.
Desa tidak membuat dokumen ini; desa hanya perlu memastikan Surat Pengantar dan Surat Permohonan desa sudah diunggah.
<!-- sumber: be/src/controllers/bankeuVerification.controller.js (generateBeritaAcaraDesa), dpmdVerification.controller.js -->

## Bagaimana alur Bantuan Keuangan Perubahan (Bankeu Perubahan)?
Kata kunci: bankeu perubahan, perubahan, proposal perubahan, kegiatan wajib, pilihan infrastruktur, non infrastruktur, desa kecamatan dpmd, alur perubahan
Untuk: semua
Bankeu Perubahan TA 2026 punya alur lebih pendek dari Bankeu biasa: Desa, lalu Kecamatan, lalu DPMD (tanpa Dinas Terkait).
1. Desa mengunggah proposal di menu Bantuan Keuangan, TA 2026, tab "Bankeu Perubahan", sub tab Pengajuan.
2. Desa menekan "Kirim N ke Kecamatan".
3. Kecamatan memeriksa (Setujui, Revisi, atau Tolak). Revisi/tolak kembali ke desa. Setujui hanya bisa bila Berita Acara dan Surat Pengantar Kecamatan sudah dibuat.
4. Kecamatan mengirim ke DPMD (wajib ada Quisioner, Berita Acara, dan Surat Pengantar tiap proposal).
5. DPMD menyetujui Surat Pengantar dan Berita Acara, atau meminta kecamatan merevisinya.
Menu desa hanya muncul bila akun punya izin "Bankeu Perubahan".
<!-- sumber: be/src/controllers/bankeuPerubahanProposal.controller.js, bankeuPerubahanVerification.controller.js, bankeuPerubahanDpmd.controller.js -->

## Mengunggah dan mengirim proposal Bankeu Perubahan (desa)
Kata kunci: upload proposal perubahan, kirim ke kecamatan, draft, kategori kegiatan, wajib, pilihan, tambah proposal perubahan, hapus proposal perubahan
Untuk: desa
Tautan: /desa/bankeu-perubahan
1. Menu Bantuan Keuangan, pilih TA 2026, tab "Bankeu Perubahan", sub tab "Pengajuan".
2. Pilih kategori: Wajib, Pilihan Infrastruktur, atau Pilihan Non-Infrastruktur, lalu tekan "Tambah Proposal ... Baru".
3. Pilih kegiatan, isi judul proposal dan "Isi Detail Proposal", unggah PDF (maksimal 10 MB), anggaran maksimal Rp 1.500.000.000. Satu kegiatan boleh lebih dari satu proposal bila lokasi berbeda.
4. Proposal berstatus Draft. Tekan "Kirim N ke Kecamatan" lalu "Ya, kirim". Setelah terkirim tidak bisa diedit penuh atau dihapus.
Galat: "Judul proposal wajib diisi", "File proposal (PDF) wajib diupload", "File harus berformat PDF", "Ukuran file maksimal 10MB", "Pengajuan Bankeu Perubahan saat ini ditutup oleh DPMD.", "Tidak ada proposal perubahan yang perlu dikirim ke kecamatan", "Proposal sudah dikirim, tidak dapat dihapus".
<!-- sumber: fe/src/pages/desa/bankeu-perubahan/BankeuPerubahanProposalPage.jsx; be/src/controllers/bankeuPerubahanProposal.controller.js -->

## Proposal Bankeu Perubahan dikembalikan (revisi), bagaimana kirim ulang?
Kata kunci: revisi perubahan, kirim ulang revisi, dikembalikan untuk revisi, revisi kecamatan, revisi dpmd, upload ulang pdf perubahan, versi proposal, perbaikan proposal perubahan, tombol kirim ulang tidak aktif
Untuk: desa
Tautan: /desa/bankeu-perubahan
Proposal yang dikembalikan tampil dengan label "Revisi Kecamatan", "Revisi DPMD", atau "Dikembalikan untuk Revisi", dan muncul popup "Ada kegiatan yang perlu direvisi" berisi catatan. Tombol "Perbaiki Sekarang" ke daftar proposal, "Lihat Tracking" ke pelacakan.
1. Buka proposal yang ditandai, baca catatan pemeriksa (versi PDF beranotasi dari Kecamatan juga tersimpan sebagai riwayat revisi).
2. Unggah ulang PDF perbaikan; semua versi lama tetap tersimpan.
3. Tekan "Kirim Ulang Revisi (siap/total)", lalu "Ya, kirim ulang".
Tombol kirim ulang baru aktif setelah PDF diunggah ulang. Pesan: "Belum bisa kirim ulang. Upload ulang (perbaiki) PDF proposal yang direvisi terlebih dahulu, lalu kirim ulang." Pesan "Proposal tidak dapat diupdate pada status saat ini" berarti proposal sedang diperiksa dan terkunci.
<!-- sumber: be/src/controllers/bankeuPerubahanProposal.controller.js (resubmitProposal), fe DesaBankeuPerubahanPage.jsx -->

## Arti status dan tracking Bankeu Perubahan
Kata kunci: status perubahan, tracking perubahan, draft, kec pending, dpmd pending, selesai diverifikasi, lolos verifikasi kecamatan, menunggu, sedang diperiksa
Untuk: desa
Tautan: /desa/bankeu-perubahan
Label pada kartu proposal: Draft (belum dikirim), Revisi Kecamatan, Revisi DPMD, atau "Kec: pending/approved/rejected/revision" dan "DPMD: pending/approved/revision" setelah terkirim. Di sub tab Tracking: Menunggu, Sedang diperiksa, Disetujui, Ditolak, Perlu revisi, Belum diterima; dan keterangan "Lolos verifikasi Kecamatan" serta "Selesai diverifikasi".
Perbedaan penting: revisi dari DPMD pada Bankeu Perubahan umumnya menyangkut Surat Pengantar dan Berita Acara kecamatan (kembali ke kecamatan, bukan ke desa), kecuali DPMD melakukan troubleshoot yang mengembalikan proposal ke desa.
<!-- sumber: fe/src/pages/desa/bankeu-perubahan/BankeuPerubahanTrackingTab.jsx; be/src/controllers/bankeuPerubahanDpmd.controller.js -->

## Mengunggah LPJ Bantuan Keuangan (TA 2026)
Kata kunci: lpj bankeu, lpj bantuan keuangan, upload lpj, unggah lpj, laporan pertanggungjawaban, lpj 2026, file lpj, ukuran lpj
Untuk: desa
Tautan: /desa/bankeu
1. Menu Bantuan Keuangan, pilih TA 2026, tab "LPJ".
2. Lengkapi dahulu link video wajib (lihat topik video LPJ). Tanpa itu LPJ tidak bisa diunggah.
3. Pilih berkas PDF (maksimal 100 MB per file, maksimal 10 file sekali unggah), isi catatan bila perlu, tekan "Upload N File LPJ".
Status LPJ: Menunggu Verifikasi, Disetujui, Ditolak, Perlu Revisi. LPJ diperiksa DPMD (bidang SPKED); catatan dan chat revisi muncul di halaman ini dan menu Pesan. LPJ yang sudah Disetujui tidak bisa dihapus; yang lain bisa dihapus lalu diunggah ulang.
Galat: "File LPJ harus diupload. Pilih minimal satu file PDF.", "Upload gagal: Ukuran file terlalu besar. Maksimal 100 MB per file. Silakan kompres file PDF terlebih dahulu.", "Upload gagal: Format file tidak didukung. Hanya file PDF yang diperbolehkan.", "Maksimal 10 file per upload", "LPJ yang sudah disetujui tidak dapat dihapus", "Sesi login telah berakhir".
<!-- sumber: be/src/controllers/bankeuLpj.controller.js; fe/src/pages/desa/bankeu/DesaBankeuLpjPage.jsx -->

## Link video wajib LPJ Bankeu: Dayeuh Pajajaran dan Infrastruktur
Kata kunci: video lpj, link video, dayeuh pajajaran, video infrastruktur, simpan link video, minimal 3 link, youtube, video wajib
Untuk: desa
Tautan: /desa/bankeu
Mulai TA 2026, sebelum mengunggah LPJ desa wajib mengisi link video di tab LPJ:
- Video Dayeuh Pajajaran: minimal 3, maksimal 10 link.
- Video Infrastruktur: minimal 3, maksimal 10 link.
Link harus berbeda satu sama lain, diawali http:// atau https:// (contoh https://youtube.com/...), maksimal 500 karakter. Tekan "Simpan Link Video".
Pesan galat: "Lengkapi minimal 3 link video Dayeuh Pajajaran dan 3 link video Infrastruktur sebelum mengunggah LPJ.", "Video Dayeuh Pajajaran: minimal 3 link berbeda", "link tidak valid: ...", "link harus diawali http:// atau https://".
Pastikan video bisa dibuka (tidak dikunci privat). Bagian video tidak berlaku untuk LPJ TA 2025.
<!-- sumber: be/src/utils/lpjVideo.js, bankeuLpj.controller.js; fe/src/pages/desa/bankeu/LpjVideoLinks.jsx -->

## Bukti STS pengembalian dana pada LPJ Bankeu
Kata kunci: sts, surat tanda setor, pengembalian dana, sisa dana, kas daerah, setor, bukti setor, nominal disetor, tanggal setor
Untuk: desa
Tautan: /desa/bankeu
Di tab LPJ TA 2026 ada bagian "Bukti STS Pengembalian Dana" (Opsional). Isi bila ada sisa dana Bantuan Keuangan yang dikembalikan ke Kas Daerah:
1. Isi "Nominal disetor" (angka rupiah lebih dari 0) dan "Tanggal setor".
2. Pilih berkas bukti STS (PDF, maksimal 10 MB), lalu unggah. Bukti bisa dihapus bila salah ("Hapus bukti STS?").
Galat: "File bukti STS wajib diunggah (PDF, maks. 10 MB)", "Nominal setor wajib diisi (angka rupiah lebih dari 0)", "Tanggal setor tidak valid", "Tanggal setor tidak boleh di masa depan", "File STS harus berformat PDF".
Tidak mengunggah STS tidak menghalangi LPJ.
<!-- sumber: be/src/controllers/bankeuLpj.controller.js, be/src/utils/bankeuSts.js; fe/src/pages/desa/bankeu/LpjSts.jsx -->

## LPJ ditolak atau perlu revisi, apa yang harus dilakukan?
Kata kunci: lpj ditolak, lpj revisi, perbaiki lpj, catatan lpj, kenapa lpj ditolak, status lpj, upload ulang lpj, lpj disetujui
Untuk: desa
Tautan: /desa/bankeu
Buka tab LPJ (atau menu LPJ Bantuan Provinsi). Pada berkas LPJ tampil status dan catatan dari DPMD (wajib diisi DPMD saat menolak atau meminta revisi). "Ditolak" dan "Perlu Revisi" artinya berkas harus diperbaiki: hapus berkas lama (bila masih diizinkan) dan unggah berkas baru yang sudah diperbaiki sesuai catatan, lalu tunggu "Menunggu Verifikasi" berubah jadi "Disetujui".
Bila ada percakapan revisi, balas lewat menu Pesan. LPJ "Disetujui" terkunci dan tidak bisa dihapus.
Pesan DPMD saat menolak: "Catatan wajib diisi untuk penolakan atau revisi".
<!-- sumber: be/src/controllers/bankeuLpj.controller.js (verifyLpj); fe DesaBankeuLpjPage.jsx -->

## Siapa yang memeriksa LPJ Bantuan Keuangan di DPMD?
Kata kunci: verifikasi lpj, dpmd lpj, monitoring lpj, setujui lpj, hapus lpj desa, lpj per kecamatan, siapa cek lpj, lpj diperiksa siapa, spked lpj, status lpj dpmd
Untuk: pegawai DPMD
Halaman LPJ Bankeu di DPMD (monitoring, bidang SPKED) bisa dibuka oleh kepala dinas, sarana prasarana, pegawai, kepala bidang, ketua tim, dan superadmin. Tindakan: Setujui, Tolak, atau Revisi (catatan wajib untuk tolak/revisi) serta hapus LPJ desa. Revisi otomatis membuka percakapan dengan operator desa pengunggah.
<!-- sumber: be/src/routes/dpmdBankeuLpj.routes.js -->

## LPJ Bankeu Perubahan: apa yang tersedia untuk desa?
Kata kunci: lpj perubahan, lpj bankeu perubahan, laporan pertanggungjawaban perubahan, upload lpj perubahan, lpj bankeu perubahan di mana, menu lpj perubahan, lpj tahap perubahan, laporan perubahan
Untuk: desa
Menurut kode, backend menyediakan unggah LPJ Bankeu Perubahan (PDF, maksimal 100 MB per file, hingga 10 file; status Pending, Verified, Rejected, Revision; LPJ terverifikasi tidak bisa dihapus; DPMD memverifikasi). Namun di layar desa saat ini sub tab Bankeu Perubahan hanya berisi "Pengajuan" dan "Tracking"; tidak ada tab LPJ khusus perubahan. Tab "LPJ" TA 2026 dipakai untuk LPJ Bantuan Keuangan. Jika pengguna bertanya di mana LPJ perubahan, arahkan bertanya ke DPMD (bidang SPKED) lewat menu Pesan atau Helpdesk.
<!-- sumber: be/src/routes/bankeuPerubahanLpj.routes.js; fe/src/pages/desa/bankeu-perubahan/DesaBankeuPerubahanPage.jsx -->

## LPJ Bantuan Provinsi: cara mengunggah
Kata kunci: lpj bantuan provinsi, bantuan provinsi, bankeu provinsi, upload lpj provinsi, menu lpj bantuan provinsi, banprov, lpj provinsi, bantuan keuangan provinsi, laporan bantuan provinsi, unggah lpj provinsi
Untuk: desa
Tautan: /desa/bantuan-provinsi-lpj
Menu "LPJ Bantuan Provinsi" (bagian Bantuan Keuangan di sidebar). Muncul bila akun punya izin "LPJ Bantuan Provinsi".
1. Pilih berkas PDF (maksimal 100 MB per file, hingga 10 file).
2. Isi catatan bila perlu, tekan "Upload ... LPJ".
3. DPMD memeriksa: Menunggu Verifikasi, Disetujui, Ditolak, atau Perlu Revisi, dengan catatan. LPJ disetujui tidak bisa dihapus.
Tidak ada kewajiban video atau STS pada LPJ Bantuan Provinsi.
Galat: "File LPJ harus diupload. Pilih minimal satu file PDF.", "LPJ yang sudah disetujui tidak dapat dihapus", "Desa tidak terkait dengan kecamatan manapun" (data desa belum lengkap, hubungi DPMD).
<!-- sumber: be/src/controllers/bantuanProvinsiLpj.controller.js; fe/src/pages/desa/bantuan-provinsi/DesaBantuanProvinsiLpjPage.jsx -->

## Data ADD, DD, BHPRD: apa yang tampil di aplikasi dan dari mana datanya?
Kata kunci: add, alokasi dana desa, dd, dana desa, bhprd, bagi hasil pajak, realisasi keuangan, pencairan dd, pencairan add, lpj add, lpj dd, data keuangan desa
Untuk: desa
Di Dashboard desa ada kartu "Realisasi Keuangan 2025": ADD 2025, BHPRD 2025, DD 2025, dan Bankeu 2025. Isinya jumlah realisasi (rupiah) dan status pencairan, atau tulisan "Belum ada data pencairan" bila belum ada. BHPRD, DD, dan Bankeu ditampilkan per tahap (mis. "2/3 tahap memiliki data pencairan").
Data ini hanya untuk dilihat: diunggah dan dikelola oleh DPMD (bidang KKD), bukan diisi atau diubah desa. Bila angka belum tampil atau tampak keliru, tanyakan ke DPMD.
Aplikasi ini tidak memiliki fitur unggah LPJ untuk ADD maupun DD. LPJ yang tersedia hanya LPJ Bantuan Keuangan, LPJ Bantuan Provinsi, dan laporan keuangan BUMDes. Untuk pelaporan ADD/DD, tanyakan ke DPMD.
<!-- sumber: fe/src/pages/desa/DesaDashboardPage.jsx; be/src/controllers/dashboard/desa.dashboard.controller.js; be/src/routes/add.routes.js, dd-*.routes.js, bhprd*.routes.js -->

## Bagaimana cara login ke aplikasi DPMD?
Kata kunci: login, masuk, cara masuk, tidak bisa login, password salah, email atau nipd, terlalu banyak percobaan login, ingat saya, akun terkunci
Untuk: semua
Tautan: /login
1. Buka dpmd.bogorkab.go.id lalu halaman Masuk.
2. Isi kolom "Email atau NIPD" dan "Password", tekan "Masuk". Perangkat desa memakai NIPD; akun lain memakai email. Centang "Ingat saya" hanya mengisi ulang email di peramban biasa.
3. Karena semua akun wajib verifikasi 2 langkah, setelah sandi benar akan diminta kode 6 digit (lihat topik 2FA).
Pesan yang sering muncul:
- "Email salah atau tidak ditemukan" / "Password salah" / "NIPD atau kata sandi salah".
- "Terlalu banyak percobaan login. Silakan coba lagi dalam N menit." Batas 5 kali salah dalam 5 menit; tunggu lalu coba lagi.
- "Akun Anda dinonaktifkan. Hubungi admin." Akun dimatikan oleh pengelola akun Anda.
- Bila akun masih memakai sandi bawaan, muncul popup "Ganti Password Wajib" yang tidak bisa ditutup (sandi baru minimal 8 karakter, tidak boleh sama dengan sandi bawaan).
Tidak ada tombol "lupa sandi" mandiri; lihat topik lupa sandi.
<!-- sumber: fe/src/pages/LoginPage.jsx; be/src/controllers/auth.controller.js; be/src/middlewares/loginRateLimit.js -->

## Apa itu verifikasi 2 langkah (2FA) dan bagaimana memasangnya?
Kata kunci: 2fa, otp, google authenticator, totp, kode 6 digit, verifikasi 2 langkah, scan qr, pasang authenticator, kode verifikasi, authenticator
Untuk: semua
Semua akun (desa, kecamatan, dinas, pegawai DPMD) wajib verifikasi 2 langkah dengan aplikasi authenticator.
Pemasangan pertama kali (setelah login dengan sandi benar):
1. Pasang Google Authenticator di HP (Microsoft Authenticator juga bisa).
2. Di aplikasi ketuk + lalu Pindai kode QR yang tampil di layar. Bila tidak bisa memindai, pilih "Tidak bisa memindai? Masukkan kunci manual".
3. Masukkan kode 6 digit yang muncul di aplikasi, tekan verifikasi.
Login berikutnya: cukup masukkan kode 6 digit terbaru dari aplikasi.
Penting untuk akun yang dipakai beberapa orang: pindai QR yang sama di HP setiap pemakai saat pemasangan, karena QR hanya muncul sekali.
Batas: sesi verifikasi berlaku 10 menit; salah kode 5 kali memaksa login ulang.
Pesan: "Kode salah. Sisa percobaan N.", "Sesi verifikasi berakhir. Silakan login ulang.", "Terlalu banyak kode salah. Silakan login ulang." Pastikan jam HP otomatis (waktu tidak tepat membuat kode ditolak).
<!-- sumber: be/src/services/duaLangkah.service.js, be/src/controllers/auth.controller.js; fe/src/components/login/LangkahDuaFaktor.jsx -->

## HP hilang atau diganti, bagaimana masuk lagi dengan 2FA?
Kata kunci: hp hilang, ganti hp, reset 2fa, kode authenticator hilang, tidak bisa masuk 2fa, kode cadangan, authenticator terhapus, pindah hp
Untuk: semua
Layar kode 2FA menyatakan: "HP hilang atau ganti? Hubungi superadmin untuk mereset verifikasi 2 langkah." Hanya superadmin yang dapat mereset 2FA (menu manajemen pengguna, tombol "Reset 2FA"). Setelah direset, pada login berikutnya pengguna memindai QR baru. Tidak ada kode cadangan mandiri.
Langkah: hubungi DPMD (superadmin) lewat WhatsApp atau Helpdesk, sebutkan nama akun dan jelaskan keadaannya; admin akan memastikan pemilik akun sebelum mereset. Untuk akun perangkat desa, Bidang Pemerintahan Desa dapat mereset akun (sandi kembali awal, HP dilepas, 2FA direset).
<!-- sumber: fe/src/components/login/LangkahDuaFaktor.jsx; be/src/routes/user.routes.js (reset 2fa superadmin); be/src/controllers/absensi.controller.js (resetAkunPerangkat) -->

## Lupa sandi atau sandi diganti: siapa yang mereset?
Kata kunci: lupa sandi, lupa password, reset password, ganti password, ubah password, minta sandi baru, tidak bisa masuk, sandi default, siapa reset akun
Untuk: semua
Aplikasi tidak punya tombol "lupa sandi" mandiri. Yang mereset:
- Akun operator desa: Admin Desa desa itu (menu Manajemen Akun, Edit, isi Password baru; kosongkan bila tidak diganti, minimal 6 karakter), atau staf DPMD bidang terkait.
- Akun Admin Desa dan akun lain tingkat desa: staf DPMD.
- Akun operator kecamatan: akun utama kecamatan (menu Akun Operator) atau DPMD.
- Akun perangkat desa (NIPD): Bidang Pemerintahan Desa DPMD.
- Akun pegawai DPMD dan dinas: superadmin/admin DPMD.
Mengganti sandi sendiri (tahu sandi lama): menu Pengaturan, tab "Ubah Password" (isi password saat ini, password baru minimal 6 karakter, konfirmasi).
Setelah sandi disetel ulang ke sandi bawaan, saat login akan muncul "Ganti Password Wajib".
<!-- sumber: be/src/routes/desaAdmin.routes.js, kecamatanAdmin.routes.js, bidangAkunDesa.routes.js, user.routes.js; fe/src/pages/desa/DesaSettings.jsx -->

## Admin Desa: cara membuat dan mengatur akun operator desa
Kata kunci: admin desa, manajemen akun, buat akun operator, tambah operator, izin akses fitur, nonaktifkan akun, akun desa, hak akses, operator desa
Untuk: desa
Tautan: /admin-desa/akun
Akun Admin Desa mengelola akun tingkat desa lewat menu "Manajemen Akun" (/admin-desa/akun):
1. Tekan tombol tambah akun. Isi Nama (nama asli, bukan "Admin Desa ..."), Email, Password (minimal 6 karakter), bagian/jabatan, dan nomor HP.
2. Centang izin fitur yang boleh dipakai operator: Profil Desa, Produk Hukum, BUMDes, Kelembagaan, Aparatur Desa, Bantuan Keuangan, Bankeu Perubahan, LPJ Bantuan Provinsi, Kerja Sama Desa, Pesan.
3. Simpan. Menu yang tidak diizinkan tidak muncul di akun operator.
Akun bisa diedit, diubah izinnya, atau dinonaktifkan ("Nonaktifkan akun ini?"). Akun nonaktif tidak bisa masuk.
Admin Desa baru wajib melengkapi identitas (nama asli petugas, jabatan, nomor HP, contoh 081234567890) sebelum bisa beraktivitas.
Pesan: "Nama wajib diisi", "Email wajib diisi", "Password minimal 6 karakter", "Akun tidak ditemukan di desa Anda".
<!-- sumber: fe/src/pages/admin-desa/ManajemenAkunPage.jsx; be/src/controllers/desaAdmin.controller.js; be/src/config/desaProfile.js; fe/src/constants/desaPermissions.js -->

## Menu atau fitur tidak muncul di akun desa, kenapa?
Kata kunci: menu tidak ada, menu hilang, tidak ada akses, akses ditolak, forbidden, hak akses, izin fitur, tidak bisa buka halaman, 403
Untuk: desa
Menu di akun desa mengikuti izin yang dicentang Admin Desa. Menu yang tidak diizinkan disembunyikan sepenuhnya, dan membukanya langsung ditolak. Menu bisa muncul: Dashboard, Profil Desa, Produk Hukum, Aparatur Desa, Kelembagaan, BUMDES, Katalog Produk BUMDes, Kerja Sama Desa, Bantuan Keuangan, LPJ Bantuan Provinsi, Pesan, Jelajah 3D, Pengaturan. Dashboard dan Pengaturan selalu ada.
Solusi: minta Admin Desa membuka Manajemen Akun dan mencentang izin yang dibutuhkan untuk akun Anda. Bila tidak ada Admin Desa yang bisa dihubungi, minta DPMD. Setelah izin diubah, sesi lama akan meminta masuk ulang ("Hak akses akun Anda telah diperbarui. Silakan login kembali.").
<!-- sumber: fe/src/layouts/DesaLayout.jsx; fe/src/constants/desaPermissions.js; be/src/controllers/auth.controller.js -->

## Aparatur desa: cara menambah dan memperbarui data perangkat desa
Kata kunci: aparatur desa, perangkat desa, tambah aparatur, kades, sekdes, kaur, kadus, nik, pas foto, ktp, sk pengangkatan, verifikasi aparatur, dapur desa
Untuk: desa
Tautan: /desa/aparatur-desa
Menu "Aparatur Desa" (bagian Data Desa).
1. Tekan "Tambah Aparatur" (atau "Tambah Manual").
2. Isi biodata: nama lengkap, NIK (16 digit sesuai KTP), nomor WhatsApp (contoh 081234567890), tempat dan tanggal lahir, jenis kelamin, jabatan (pilih dari daftar; jabatan Kadus perlu nomor dusun, mis. "Kadus I"), SK pengangkatan, dan seterusnya.
3. Unggah berkas: pas foto, KTP, SK terakhir (wajib untuk verifikasi), serta KK, akta, ijazah, BPJS (opsional). Format PDF, JPG, atau PNG, maksimal 2 MB per berkas.
4. Simpan. Data lalu diverifikasi Bidang Pemerintahan Desa DPMD.
Status aktif/nonaktif ditentukan DPMD, bukan desa. Bila data lama dari arsip "Dapur Desa" muncul, desa memutuskan menggunakan arsip tersebut atau data desa.
Pesan: "NIK harus 16 digit sesuai KTP", "Nomor WhatsApp wajib diisi", "NIK ini sudah terdaftar pada aparatur aktif di desa lain... hubungi Bidang Pemerintahan Desa", "Jabatan belum lengkap: ... Pilih jabatan dari daftar lalu simpan lagi", "Ukuran berkas terlalu besar (maks. 2 MB per berkas)".
<!-- sumber: be/src/controllers/aparatur-desa.controller.js, be/src/utils/aparaturIdentitas.js; fe/src/pages/desa/aparatur-desa/*; be/src/middlewares/upload.js -->

## NIPD perangkat desa: apa itu dan kapan terbit?
Kata kunci: nipd, nomor induk perangkat desa, nipd belum terbit, verifikasi aparatur, terverifikasi, ditolak verifikasi, nipd tidak ada, nipd kapan keluar, nomor nipd, status aparatur
Untuk: desa
NIPD diterbitkan otomatis oleh sistem, tidak bisa diisi atau diubah desa. NIPD hanya terbit untuk jabatan tertentu (jabatan berkode) setelah SEMUA persyaratan terpenuhi dan dinyatakan sesuai oleh verifikator Bidang Pemerintahan Desa: biodata (termasuk tanggal lahir dan jenis kelamin), jabatan dan SK pengangkatan, SK terakhir, KTP, KK, akta kelahiran, ijazah terakhir, serta data BPJS.
Status verifikasi: belum diperiksa, Terverifikasi, atau Ditolak. Bila ditolak, catatan verifikator menyebut item yang tidak sesuai atau berkas wajib yang belum diunggah; perbaiki lalu simpan ulang. Peringatan "Verifikasi ditolak" juga muncul di Dashboard desa dengan catatan.
Mengubah data inti (biodata, jabatan, berkas) menggugurkan verifikasi item itu dan perlu diperiksa ulang; mengganti pas foto tidak menggugurkan verifikasi.
Bila pesan "NIPD belum diterbitkan" muncul saat presensi, berarti verifikasi belum lengkap.
<!-- sumber: be/src/utils/aparaturNipd.js; be/src/controllers/aparatur-desa.controller.js; fe/src/components/desa/PeringatanVerifikasiDitolak.jsx -->

## Presensi perangkat desa: cara login dengan NIPD dan memasang aplikasi (PWA)
Kata kunci: presensi perangkat desa, absen kades, absen perangkat, login nipd, pwa, pasang aplikasi, install aplikasi dpmd, absen di hp, tambah ke layar utama, absensi, absensi online, iphone, ios, apple, app store, appstore, play store, safari, tidak bisa instal, tidak otomatis terinstal
Untuk: desa
Tautan: /presensi-desa
Presensi perangkat desa hanya lewat aplikasi (PWA) di HP, tidak bisa lewat laptop/PC.
Aplikasi ini TIDAK diunduh dari Play Store atau App Store: dipasang langsung dari peramban, jadi bisa di Android maupun iPhone. Di iPhone tidak muncul tombol "Install" otomatis; pasang manual lewat Safari (langkah 2).
1. Buka alamat dpmd.bogorkab.go.id di HP (Chrome untuk Android, Safari untuk iPhone). Di laptop, halaman menampilkan QR untuk dipindai dengan HP.
2. Pasang aplikasi: Android tekan "Install" atau menu Instal aplikasi/Tambahkan ke layar utama; iPhone tekan Bagikan lalu "Tambah ke Layar Utama".
3. Buka aplikasi DPMD dari layar utama, masuk dengan NIPD dan sandi, lalu kode 2FA.
4. Ambil presensi masuk dan pulang.
Syarat akun: data aparatur berstatus Aktif, sudah Terverifikasi, dan NIPD sudah terbit. Pesan bila belum: "Akun belum terhubung ke data aparatur desa", "Data aparatur tidak berstatus Aktif", "Data aparatur belum diverifikasi Bidang Pemerintahan Desa", "NIPD belum diterbitkan".
<!-- sumber: fe/src/pages/perangkat-desa/PresensiPerangkatDesaPage.jsx; be/src/controllers/absensi.controller.js -->

## Aturan presensi perangkat desa dan pesan galat
Kata kunci: absen masuk, absen pulang, selfie, gps, radius kantor desa, titik kantor desa, terlalu jauh, perangkat belum terdaftar, hari libur, lokasi kantor belum diisi
Untuk: desa
Presensi perangkat desa hanya mode Hadir di kantor desa dengan selfie dan GPS aktif. Lokasi acuan adalah titik kantor desa di menu Profil Desa; jarak yang diizinkan (radius) bawaannya 200 meter.
Pesan galat:
- "Lokasi kantor desa belum diatur. Minta operator Aparatur Desa di desa Anda mengatur lokasi kantor desa terlebih dahulu." (operator Aparatur Desa otomatis boleh membuka Profil Desa untuk mengisi titik kantor).
- "Anda berada N meter dari Kantor Desa ... Absensi reguler hanya bisa dilakukan dalam radius N meter dari titik tersebut."
- "Foto selfie wajib diambil", "Lokasi GPS wajib diaktifkan".
- "Absensi belum dibuka. Jam buka absensi: ..." / "Absensi sudah ditutup. Jam tutup absensi: ..." (jam diatur admin; bawaan sistem buka 06.00, tutup 17.00, jam masuk 08.00 dengan toleransi 15 menit).
- "Hari ini libur (...). Presensi tidak dibuka."
- HP yang dipakai login otomatis didaftarkan menggantikan HP lama; perangkat desa tidak perlu minta reset ke Pemdes saat ganti HP.
- Perangkat desa tidak punya WFH/WFA. Izin/sakit hanya untuk hari ini dan boleh melampirkan surat (foto/PDF, maks. 3 MB). Izin/sakit lebih dari 2 hari kerja berturut-turut tanpa surat tercatat ALFA mulai hari ke-3; mengunggah surat di riwayat memulihkan hari-hari itu.
- "Anda sudah melakukan absen masuk hari ini", "Anda belum melakukan absen masuk hari ini", "Anda sudah melakukan absen keluar hari ini".
<!-- sumber: be/src/controllers/absensi.controller.js -->

## Presensi pegawai DPMD: mode hadir, dinas luar, WFH, WFA, izin
Kata kunci: presensi pegawai, absen pegawai, absen masuk, absen pulang, dinas luar, wfh, wfa, izin sakit cuti, riwayat presensi, terlambat
Untuk: pegawai DPMD
Menu "Presensi" (tombol utama di bawah) di halaman pegawai.
- Absen Masuk / Absen Pulang: mode Hadir di kantor, wajib selfie dan GPS aktif, dalam radius kantor.
- Dinas Luar: wajib isi tujuan dinas.
- WFH dan WFA: diajukan sebagai mode kerja, perlu keterangan.
- Izin / Sakit / Cuti: lewat tombol "Izin / Sakit / Cuti". Hanya satu kali absensi per hari ("Anda sudah submit ... hari ini. Hanya bisa 1x absensi per hari.").
Tab Riwayat menampilkan rekap kehadiran. Keterlambatan dihitung dari jam masuk yang diatur admin. Pesan galat sama dengan presensi perangkat desa (perangkat belum terdaftar, terlalu jauh dari kantor, absensi belum dibuka/sudah ditutup). Pegawai yang tidak wajib presensi tidak melihat tombol Presensi.
Bila lupa presensi, admin presensi dapat mengisikan secara manual (tidak untuk tanggal yang akan datang).
<!-- sumber: fe/src/pages/pegawai/AbsensiPage.jsx; be/src/controllers/absensi.controller.js -->

## Perjalanan dinas (Perjadin) pegawai: membuat kegiatan perjadin
Kata kunci: perjadin, perjalanan dinas, kegiatan perjadin, nomor sp, surat perintah, pegawai perjadin, simpan kegiatan, rekap perjadin
Untuk: pegawai DPMD
Menu Perjadin (menu pegawai/Sekretariat). Tombol "Simpan Kegiatan" membuat kegiatan baru dengan isian wajib: Nama kegiatan, Nomor SP, Tanggal mulai, Tanggal selesai, Lokasi, serta pilih minimal 1 bidang ("Pilih Bidang") dan minimal 1 pegawai per bidang ("Minimal 1 pegawai harus dipilih"). Bidang lain bisa ditambah dengan "Tambah Bidang Lain". Kegiatan bisa diedit ("Update Kegiatan") dan dihapus, dan ada halaman detail serta ekspor rekap.
Pesan server: "Field wajib: nama_kegiatan, nomor_sp, tanggal_mulai, tanggal_selesai, lokasi", "Minimal 1 bidang harus dipilih".
<!-- sumber: be/src/controllers/perjadin.controller.js; fe/src/pages/pegawai/perjadin/PerjadinForm.jsx -->

## Kelembagaan desa: RW, RT, Posyandu, LPM, PKK, Karang Taruna, Satlinmas
Kata kunci: kelembagaan, rw, rt, posyandu, lpm, pkk, karang taruna, satlinmas, bentuk lembaga, tambah rw, tambah rt, lembaga lainnya, sk pembentukan
Untuk: desa
Tautan: /desa/kelembagaan
Menu "Kelembagaan" (Data Desa) menampilkan kartu RW, RT, Posyandu, Karang Taruna, LPM, PKK, Satlinmas, dan Lembaga Lainnya.
- RW, RT, Posyandu: buka daftarnya lalu tambah data (RT bisa ditambah langsung dari RW).
- Karang Taruna, LPM, PKK, Satlinmas: satu per desa (Lembaga Lainnya boleh lebih dari satu, tombol "Tambah Lembaga Lainnya"); tekan "Bentuk ...", baca "Ketentuan pembentukan", pilih Perdes atau Perkades yang masih berlaku sebagai dasar hukum, lalu "Oke, Bentuk". Unggah dulu dokumennya di menu Produk Hukum bila belum ada.
- Setelah dibentuk, tambahkan pengurus beserta SK-nya. Pengurus wajib terhubung ke SK ("Produk hukum (SK) wajib dipilih untuk menambah pengurus").
Lembaga bisa dinonaktifkan dengan memilih alasan dan mengisi keterangan.
Pesan: "Nama lembaga wajib diisi", "Produk hukum wajib dipilih untuk membuat lembaga".
<!-- sumber: fe/src/pages/desa/kelembagaan/KelembagaanDesaPage.jsx; be/src/controllers/kelembagaan/* -->

## Status verifikasi kelembagaan dan cara mengajukan ulang bila ditolak
Kata kunci: verifikasi kelembagaan, ditolak, menunggu verifikasi, terverifikasi, ajukan ulang verifikasi, sk belum terhubung, belum ada pengurus, catatan verifikator
Untuk: desa
Tautan: /desa/kelembagaan
Status lembaga dan pengurus: Menunggu verifikasi, Terverifikasi, atau Ditolak. Keterangan tambahan: "SK belum terhubung" dan "Belum ada pengurus" artinya lengkapi dahulu SK dan pengurus.
Verifikasi dilakukan verifikator Bidang PMD DPMD. Bila Ditolak, buka lembaga/pengurus tersebut, baca catatan (daftar alasan dan keterangan), perbaiki datanya, lalu tekan Ajukan Ulang Verifikasi dan konfirmasi "Ya, Ajukan Ulang". Status kembali "Menunggu verifikasi".
Pesan: "Hanya ... dengan status "ditolak" yang dapat diajukan ulang". Peringatan lembaga/pengurus ditolak juga muncul di Dashboard desa.
Perubahan produk hukum yang sudah dipakai data terverifikasi tidak bisa mengganti file PDF-nya: unggah SK perubahan lalu kaitkan ulang.
<!-- sumber: be/src/controllers/kelembagaan/base.controller.js; fe/src/components/kelembagaan/KelembagaanDetailPage.jsx; be/src/controllers/produkHukum.controller.js -->

## BUMDes: cara mengisi data BUM Desa dan mengunggah dokumen
Kata kunci: bumdes, bum desa, data bumdes, upload dokumen bumdes, profil bumdes, anggaran dasar, art, program kerja, laporan keuangan bumdes, nib, badan hukum
Untuk: desa
Tautan: /desa/bumdes
Menu "BUMDES" (Data Desa). Satu desa satu data BUMDes (kelurahan tidak dapat memiliki BUM Desa: "Kelurahan tidak dapat memiliki BUM Desa").
1. Isi identitas: Nama BUMDes (wajib "Nama BUMDes harus diisi"), status Aktif/Tidak Aktif, tahun pendirian, NIB, badan hukum, dan seterusnya.
2. Pilih dokumen dasar hukum Perdes dan SK dari daftar Produk Hukum desa (unggah dulu di menu Produk Hukum; bila belum ada muncul "Pastikan Anda sudah mengupload Perdes dan SK di menu Produk Hukum").
3. Unggah dokumen: Profil BUM Desa, Berita Acara, Anggaran Dasar (AD), Anggaran Rumah Tangga (ART), Program Kerja (maks 5 MB per berkas; format PDF, Word, Excel, atau gambar), dan laporan keuangan tahunan 2021 sampai 2024 (maks 100 MB).
4. Tekan simpan. "Ukuran file maksimal N MB" muncul bila berkas terlalu besar.
Data bisa dihapus ("Hapus Data BUMDES?") dan tidak bisa dikembalikan. Katalog Produk BUMDes menampilkan produk dan wisata desa (Produk Desa, Wisata Desa).
<!-- sumber: fe/src/pages/desa/bumdes/BumdesDesaPage.jsx; be/src/controllers/bumdes.controller.js; be/src/middlewares/upload.js -->

## BUM Desa Bersama (BUMDesma)
Kata kunci: bum desa bersama, bumdesma, bumdes bersama, anggota bumdesma, bumdes antar desa, bumdesma desa, bum desa bersama menu, bumdes gabungan, bumdes bersama ada tidak, anggota bum desa bersama
Untuk: semua
Dari kode yang berjalan saat ini tidak ditemukan menu atau halaman khusus BUM Desa Bersama untuk desa maupun kecamatan; hanya ada data BUMDes per desa. Jangan menjawab dengan langkah rinci. Arahkan pengguna bertanya ke DPMD (Bidang SPKED) lewat Pesan atau Helpdesk.
<!-- sumber: be/src/controllers/bumdes.controller.js, fe/src/pages/desa/bumdes (tidak ada fitur Bersama) -->

## Produk hukum desa: mengunggah Perdes, Perkades, dan SK
Kata kunci: produk hukum, perdes, perkades, sk kades, sk camat, unggah perdes, tambah produk hukum, status berlaku dicabut, nomor tahun, file pdf
Untuk: desa
Tautan: /desa/produk-hukum
Menu "Produk Hukum" (Data Desa) memuat Perdes, Perkades, SK Kades, dan SK Camat.
1. Tekan "Tambah Produk Hukum".
2. Isi semua isian wajib: judul, nomor, tahun, jenis (Peraturan Desa, Peraturan Kepala Desa, Keputusan Kepala Desa, Keputusan Camat), tempat penetapan, tanggal penetapan, status peraturan.
3. Unggah file PDF (maksimal 10 MB), simpan.
Status: Berlaku atau Dicabut (bisa diubah dari detail). Dokumen ini dipakai sebagai dasar hukum di Kelembagaan, Aparatur Desa, BUMDes, dan Kerja Sama.
Pesan: "Semua field wajib harus diisi", "File PDF harus diupload", "File harus berformat PDF", "Hanya file PDF yang diperbolehkan", dan "File PDF tidak dapat diganti karena produk hukum ini menjadi dasar ... data yang sudah terverifikasi. Unggah produk hukum baru (SK perubahan) lalu kaitkan ulang."
<!-- sumber: be/src/controllers/produkHukum.controller.js; be/src/middlewares/upload.js; fe/src/pages/desa/produk-hukum/ProdukHukum.jsx -->

## Kerja Sama Desa: Perdes payung dan mencatat kerja sama
Kata kunci: kerja sama desa, kerjasama, perdes kerja sama, antar desa, pihak ketiga, mou, permakades, sk bkd, mitra, perjanjian kerja sama
Untuk: desa
Tautan: /desa/kerjasama
Menu "Kerja Sama Desa" (Data Desa).
1. Pertama, daftarkan Perdes payung kerja sama (sekali saja): tekan "Unggah Perdes", isi nomor, tahun, tanggal penetapan, pilih berkas PDF (maks 10 MB). Bila Perdes sudah ada di Produk Hukum, cukup tautkan. Tanpa Perdes, status tertulis "Perdes belum ada".
2. Lalu tambah kerja sama: pilih jenis (Antar Desa atau Pihak Ketiga), bidang (Penyelenggaraan Pemerintahan, Pelaksanaan Pembangunan, Pembinaan Kemasyarakatan, Pemberdayaan Masyarakat), mitra, tahun, tanggal mulai dan selesai.
3. Unggah dokumen: Antar Desa = Peraturan Bersama Kepala Desa dan SK Badan Kerja Sama Desa; Pihak Ketiga = Perjanjian Kerja Sama/MoU. Data boleh disimpan dulu, berkas menyusul.
Pesan: "Mitra kerja sama wajib diisi", "Jenis kerja sama wajib dipilih", "Bidang kerja sama wajib dipilih", "Tanggal selesai mendahului tanggal mulai", "Ukuran maksimal 10MB.".
<!-- sumber: be/src/config/kerjasamaDesa.js; be/src/controllers/kerjasamaDesa.controller.js; fe/src/pages/desa/kerjasama/KerjasamaDesaPage.jsx -->

## Profil desa: mengisi data desa dan titik kantor
Kata kunci: profil desa, data desa, titik kantor desa, koordinat, latitude longitude, foto kantor desa, sejarah desa, potensi desa, jumlah penduduk, peta
Untuk: desa
Tautan: /desa/profil-desa
Menu "Profil Desa" (Data Desa). Isi informasi dasar, kontak dan jejak digital, wilayah dan demografi (jumlah penduduk, luas wilayah, jarak ke kecamatan), sejarah desa, potensi desa, lalu tentukan lokasi kantor desa dengan mengklik peta (Latitude dan Longitude terisi) dan unggah foto kantor (JPG/PNG maksimal 2 MB).
Tekan "Simpan Perubahan"; "Batal dan Kembali" untuk membatalkan. Penanda Kelengkapan menunjukkan persentase data terisi.
Titik kantor penting: dipakai presensi perangkat desa untuk memeriksa jarak. Tanpa titik kantor muncul "Koordinat kantor desa belum diisi".
Pesan: "Terjadi kesalahan saat menyimpan: ...", "Silakan periksa kembali data yang Anda masukkan.", "Hanya file JPG, JPEG, dan PNG yang diperbolehkan untuk foto kantor desa".
<!-- sumber: fe/src/pages/desa/ProfilDesaPage.jsx; be/src/controllers/profil-desa.controller.js; be/src/middlewares/upload.js -->

## Helpdesk dan tiket bantuan: cara bertanya dan melacak tiket
Kata kunci: helpdesk, tiket, buat tiket, tanya dpmd, bantuan, cek tiket, tiket saya, kode tiket, chatbot, hubungi petugas
Untuk: semua
Tombol "Tanya DPMD" (melayang di pojok layar) membuka asisten helpdesk.
1. Ketik pertanyaan; asisten menjawab dari daftar FAQ.
2. Bila belum terjawab, buat tiket: "Buat Tiket Bantuan", pilih Kategori (penanggung jawab Kecamatan, Bidang DPMD, atau DPMD), isi pesan, pilih kecamatan dan desa bila diminta, lalu "Kirim Tiket". Tamu mengisi nama dan nomor WhatsApp (contoh 081234567890).
3. Pantau di "Tiket Saya" (setelah login) atau "Cek Tiket" (tamu: masukkan kode tiket seperti HD-261102-A1B2C3 dan nomor WhatsApp).
Status tiket: Menunggu, Diproses, Dijawab, Selesai. Balasan petugas muncul di Tiket Saya dan notifikasi; Anda bisa membalas dan memberi penilaian bintang. Petugas kecamatan dan DPMD mengelola di menu Helpdesk.
Pesan: "Isi pertanyaan wajib diisi", "Nama wajib diisi", "Nomor WhatsApp tidak valid. Contoh: 081234567890".
<!-- sumber: fe/src/components/helpdesk/HelpdeskWidget.jsx, ikonHelpdesk.js; be/src/controllers/helpdesk.controller.js -->

## Gema: asisten AI di aplikasi web, siapa yang bisa memakai?
Kata kunci: gema, asisten ai, chatbot gema, tanya data, asisten suara, gema dpmd, core dashboard gema, gema untuk desa, apakah desa bisa pakai gema, ai dpmd
Untuk: pegawai DPMD
Gema adalah asisten tanya-jawab data (teks dan suara) di menu "Gema" pada Core Dashboard. Hanya akun internal DPMD (kepala dinas, sekretaris, kepala bidang, ketua tim, bendahara, pegawai, superadmin) yang dapat memakainya; akun desa dan kecamatan tidak punya akses. Gema menjawab dari basis data (mis. rapor desa, daftar BUMDes, aparatur, produk hukum, keuangan, LPJ, posisi bankeu) dan bersifat membaca data. Tindakan tertentu butuh konfirmasi, dan menyetel ulang sandi lewat Gema hanya untuk Kepala Dinas, Sekretaris Dinas, atau Super Admin.
Pesan: "Tidak ada yang ditanyakan", "Gema sedang bermasalah, coba lagi."
Operator desa yang butuh bantuan memakai Helpdesk ("Tanya DPMD") atau menu Pesan.
<!-- sumber: be/src/routes/gema.routes.js; be/src/controllers/gema.controller.js; fe/src/pages/core-dashboard/GemaPage.jsx -->

## Pesan (chat): berkirim pesan dengan DPMD, kecamatan, dan dinas terkait
Kata kunci: pesan, chat, percakapan, kirim pesan, chat dengan dpmd, chat revisi, lampiran chat, pesan belum dibaca, kirim file
Untuk: semua
Menu "Pesan" (di sidebar desa, kecamatan, dan Admin Desa; muncul bila akun diizinkan). Tersedia daftar percakapan, "Cari percakapan...", mulai chat baru dari kontak, kirim file (gambar, PDF, Word, Excel, zip; maksimal 10 MB), reaksi, dan hapus percakapan. Angka merah pada menu menunjukkan pesan belum dibaca.
Chat otomatis dibuat bila verifikator meminta revisi proposal Bankeu atau LPJ, berisi catatannya; balas dari situ.
Pesan: "Tidak bisa chat dengan diri sendiri", "Percakapan tidak ditemukan", "Konten pesan diperlukan".
<!-- sumber: be/src/routes/messaging.routes.js; fe/src/pages/messaging/MessagingPage.jsx; fe/src/layouts/DesaLayout.jsx -->

## Notifikasi: notifikasi push dan banner pembaruan aplikasi
Kata kunci: notifikasi, push notification, izinkan notifikasi, notifikasi tidak muncul, banner update, versi baru, nanti saja, pwa, pasang aplikasi
Untuk: semua
Aplikasi meminta izin notifikasi peramban sekitar satu detik setelah dibuka. Pilih "Izinkan" agar balasan tiket, pesan, dan pengumuman masuk sebagai notifikasi. Bila pernah menolak, izin harus diaktifkan lagi lewat pengaturan situs di peramban (ikon gembok di alamat). Notifikasi push tidak aktif bila peramban tidak mendukung.
Saat ada versi baru, muncul banner di bagian bawah "Versi baru tersedia" dengan tombol perbarui dan "Nanti saja"; memperbarui memuat ulang halaman, jadi simpan pekerjaan dulu.
Di HP, pasang aplikasi ke layar utama (menu peramban: Instal aplikasi atau Tambah ke Layar Utama) agar notifikasi lebih andal.
<!-- sumber: fe/src/components/PushNotificationInitializer.jsx, UpdateNotificationModal.jsx, NotificationSettings.jsx -->

## Unduhan dan ekspor apa yang tersedia untuk desa?
Kata kunci: unduh, download, ekspor, export, template, format dokumen, cetak, download proposal, download lpj, rekap, laporan excel
Untuk: desa
Yang bisa diunduh akun desa:
- Template dan contoh dokumen proposal Bankeu: tombol "Download Format Dokumen" (Cover Proposal dan Template Dokumen Desa) di tab Pengajuan.
- Berkas yang sudah Anda unggah (proposal, LPJ, produk hukum, dokumen BUMDes, kerja sama): tombol "Lihat / Download" atau ikon unduh pada berkas.
- Berkas hasil dokumen resmi kecamatan seperti Berita Acara dibuat di sisi kecamatan.
Desa tidak punya fitur ekspor rekap Excel massal; ekspor BUMDes dan kelembagaan hanya untuk staf DPMD. Untuk rekap data desa, minta ke DPMD.
<!-- sumber: fe/src/pages/desa/bankeu/BankeuProposalPage.jsx, DesaBankeuLpjPage.jsx; be/src/routes/bumdesEkspor.routes.js -->

## Dashboard desa: apa saja yang tampil dan peringatan di dalamnya?
Kata kunci: dashboard desa, beranda desa, kelengkapan data, perlu aksi, peringatan, ringkasan, status modul, lengkapi profil desa, realisasi
Untuk: desa
Tautan: /desa/dashboard
Dashboard (selalu tersedia) menampilkan: kelengkapan profil, ringkasan tiap modul yang diizinkan (Profil Desa, Produk Hukum, Aparatur Desa, Kelembagaan, BUMDes, Bantuan Keuangan, dst.) dengan lencana seperti "Perlu aksi", "Terpantau", "Siap diajukan", "Belum ada"; daftar "yang perlu dikerjakan" (mis. "Lengkapi profil desa", "Tindak lanjuti proposal Bankeu", "Input aparatur desa"), peringatan "Verifikasi ditolak" dari Bidang PMD beserta catatannya, dan kartu Realisasi Keuangan 2025. Akun yang hanya memegang BUMDes melihat Katalog Produk BUMDes sebagai berandanya.
<!-- sumber: fe/src/pages/desa/DesaDashboardPage.jsx -->

## Surat Pengantar atau Surat Permohonan ditolak Kecamatan, apa yang harus dilakukan?
Kata kunci: surat ditolak kecamatan, surat pengantar ditolak, surat permohonan ditolak, upload ulang surat, review surat, catatan kecamatan, surat hilang, surat desa ditolak, surat dihapus sistem, kirim ulang surat
Untuk: desa
Tautan: /desa/bankeu
Kecamatan me-review kedua surat desa dengan tombol "Setujui Surat Desa?" atau "Tolak Surat Desa?" (catatan wajib bila ditolak). Pada tab Pengajuan atau Tracking status surat tampil: Menunggu Review Kecamatan, Surat Disetujui Kecamatan, atau Surat Ditolak Kecamatan beserta catatan.
Bila ditolak, sistem menghapus kedua berkas surat sehingga desa wajib mengunggah ulang keduanya (Surat Pengantar dan Surat Permohonan, PDF maksimal 5 MB), lalu mengirim lagi ke Kecamatan ("Kirim Surat ke Kecamatan?" lalu "Ya, Kirim Surat"). Status review kembali ke Menunggu.
Pesan: "Surat sudah dikirim ke Kecamatan" (sudah terkirim, tunggu review), "Belum ada surat yang diupload", "Surat Pengantar dan Surat Permohonan harus diupload terlebih dahulu". Surat yang sudah di-review ("Surat sudah di-approved sebelumnya") tidak bisa direview dua kali oleh Kecamatan.
<!-- sumber: be/src/controllers/kecamatanBankeuSurat.controller.js, desaBankeuSurat.controller.js; fe/src/pages/kecamatan/bankeu/BankeuVerificationPage.jsx -->

## Kecamatan: operator kecamatan dan menu verifikasi
Kata kunci: akun operator kecamatan, operator kecamatan, menu kecamatan, bantuan keuangan kecamatan, bankeu perubahan kecamatan, kelembagaan kecamatan, helpdesk kecamatan, akun utama kecamatan
Untuk: kecamatan
Menu kecamatan: Dashboard; Verifikasi (Bantuan Keuangan, Bankeu Perubahan, Kelembagaan); Pemantauan (Aparatur Desa dan BUMDes, hanya lihat); Komunikasi (Pesan, Helpdesk); Akun (Akun Operator). Menu Bantuan Keuangan dan Bankeu Perubahan muncul bila akun diberi izin fiturnya.
"Akun Operator" hanya untuk akun utama kecamatan: membuat, mengubah, dan menonaktifkan operator. Akun operator yang dinonaktifkan melihat pesan "Akun operator Anda sudah dinonaktifkan. Hubungi akun utama kecamatan." Lupa sandi operator: minta akun utama kecamatan; lupa sandi akun utama: hubungi DPMD.
<!-- sumber: fe/src/layouts/KecamatanLayout.jsx; be/src/routes/kecamatanAdmin.routes.js; be/src/controllers/auth.controller.js -->
