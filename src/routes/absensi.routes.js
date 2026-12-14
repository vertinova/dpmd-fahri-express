const express = require('express');
const absensiController = require('../controllers/absensi.controller');
const lhkp = require('../controllers/lhkpPerangkat.controller');
const attendanceAwardService = require('../services/attendanceAward.service');
const prisma = require('../config/prisma');
const { auth, checkAbsensiAdmin, requireSuperadmin } = require('../middlewares/auth');
const { catatAbsenDitolak } = require('../middlewares/catatAbsenDitolak');
const { sembunyikanFotoPresensi } = require('../middlewares/sembunyikanFotoPresensi');

/**
 * Absensi Routes — satu mesin, dua kelompok.
 *   'pegawai'        -> /api/absensi            (Sekretariat mengelola)
 *   'perangkat_desa' -> /api/absensi-perangkat  (Bidang Pemerintahan Desa mengelola)
 * Kelompok dibaca controller dari req.kelompokAbsensi.
 */
module.exports = (kelompok) => {
const router = express.Router();
const perangkat = kelompok === 'perangkat_desa';

router.use((req, res, next) => {
  req.kelompokAbsensi = kelompok;
  next();
});

// Foto presensi pegawai di halaman admin hanya untuk superadmin.
if (!perangkat) router.use('/admin', sembunyikanFotoPresensi);

// Kelompok perangkat desa: rute swalayan hanya untuk akun perangkat_desa.
const hanyaPerangkat = (req, res, next) => {
  if (req.user?.role !== 'perangkat_desa') {
    return res.status(403).json({ success: false, message: 'Hanya untuk akun perangkat desa' });
  }
  next();
};
const swalayan = perangkat ? [auth, hanyaPerangkat] : [auth];

// Pegawai routes (self-service)
router.get('/check-eligible', ...swalayan, absensiController.checkEligible);
router.get('/today', ...swalayan, absensiController.getToday);
router.get('/history', ...swalayan, absensiController.getHistory);
router.get('/menit-kerja', ...swalayan, absensiController.getMenitKerja);
router.post('/clock-in', ...swalayan, catatAbsenDitolak('masuk'), absensiController.clockIn);
router.post('/clock-out', ...swalayan, catatAbsenDitolak('keluar'), absensiController.clockOut);
router.post('/izin', ...swalayan, absensiController.submitIzin);
router.post('/register-device', ...swalayan, absensiController.registerDevice);
if (perangkat) {
router.post('/surat', ...swalayan, absensiController.unggahSurat);
router.get('/cuti', ...swalayan, absensiController.daftarCutiSaya);
router.post('/cuti', ...swalayan, absensiController.ajukanCuti);
router.get('/lhkp', ...swalayan, lhkp.lhkpSaya);
router.post('/lhkp/kegiatan', ...swalayan, lhkp.tambahKegiatan);
router.put('/lhkp/kegiatan/:id', ...swalayan, lhkp.ubahKegiatan);
router.delete('/lhkp/kegiatan/:id', ...swalayan, lhkp.hapusKegiatan);
router.post('/lhkp/kirim', ...swalayan, lhkp.kirimLhkp);
router.get('/leaderboard', ...swalayan, absensiController.getLeaderboard);
router.post('/lhkp/batal', ...swalayan, lhkp.batalkanLhkp);
// Aparatur aktif sedesa yang berulang tahun hari ini (bentuk data = /pegawai/birthdays/today).
router.get('/ulang-tahun', ...swalayan, async (req, res) => {
  try {
    if (!req.user.desa_id) return res.json({ success: true, data: [] });
    const now = new Date();
    // Tanggal taksiran impor Dapur Desa (1 Januari) bukan tanggal lahir asli, jadi dilewati.
    const rows = await prisma.$queryRaw`
      SELECT id, nama_lengkap, jabatan, tanggal_lahir, file_pas_foto
      FROM aparatur_desa
      WHERE desa_id = ${BigInt(req.user.desa_id)}
        AND status = 'Aktif'
        AND tanggal_lahir_taksiran = false
        AND EXTRACT(MONTH FROM tanggal_lahir) = ${now.getMonth() + 1}
        AND EXTRACT(DAY FROM tanggal_lahir) = ${now.getDate()}
      ORDER BY nama_lengkap
    `;
    res.json({
      success: true,
      data: rows.map((a) => ({
        id: a.id,
        nama: a.nama_lengkap,
        jabatan: a.jabatan || '-',
        avatar: a.file_pas_foto ? `/uploads/aparatur_desa_files/${a.file_pas_foto}` : null,
        tanggal_lahir: a.tanggal_lahir,
      })),
    });
  } catch (error) {
    console.error('[Ulang tahun perangkat] Gagal:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil data ulang tahun' });
  }
});
}
router.get('/success-messages', ...swalayan, absensiController.getSuccessMessages);
if (!perangkat) {
router.delete('/remove-device', auth, absensiController.removeDevice);
router.get('/leaderboard', auth, absensiController.getLeaderboard);
router.get('/weekly-awards/latest', auth, async (req, res) => {
  try {
    const award = await attendanceAwardService.getLatest();
    res.json({ success: true, data: award });
  } catch (error) {
    console.error('[Attendance Award] Failed to get latest award:', error);
    res.status(500).json({
      success: false,
      message: 'Gagal mengambil penghargaan absensi mingguan',
    });
  }
});
}

// Admin routes: superadmin + bidang Sekretariat
// Edit/delete rekap harian records: superadmin only
router.get('/admin/dashboard-hari-ini', auth, checkAbsensiAdmin, absensiController.getDashboardHariIni);
router.get('/admin/rekap-pegawai', auth, checkAbsensiAdmin, absensiController.getRekapPegawai);
router.get('/admin/history/:userId', auth, checkAbsensiAdmin, absensiController.getHistoryPerUser);
router.get('/admin/rekap', auth, checkAbsensiAdmin, absensiController.getRekapAdmin);
router.get('/admin/menit-kerja', auth, checkAbsensiAdmin, absensiController.getAdminMenitKerja);
router.get('/admin/pegawai-absensi', auth, checkAbsensiAdmin, absensiController.getPegawaiAbsensi);
router.get('/admin/presensi-kosong', auth, checkAbsensiAdmin, absensiController.getMissingAttendance);
router.get('/admin/settings', auth, checkAbsensiAdmin, absensiController.getSettings);
router.put('/admin/settings', auth, checkAbsensiAdmin, absensiController.updateSettings);
router.get('/admin/ditolak', auth, checkAbsensiAdmin, absensiController.daftarDitolakAdmin);

// Khusus perangkat desa: desa yang belum punya titik kantor & reset akun.
// Didaftarkan sebelum '/admin/:id' agar tidak tertangkap sebagai id absensi.
if (perangkat) {
router.get('/admin/desa-tanpa-koordinat', auth, checkAbsensiAdmin, absensiController.getDesaTanpaKoordinat);
router.get('/admin/lokasi-desa', auth, checkAbsensiAdmin, absensiController.getLokasiDesa);
router.put('/admin/lokasi-desa/:desaId', auth, checkAbsensiAdmin, absensiController.setLokasiDesa);
router.post('/admin/reset-akun/:userId', auth, checkAbsensiAdmin, absensiController.resetAkunPerangkat);
router.get('/admin/leaderboard', auth, checkAbsensiAdmin, absensiController.getLeaderboard);
router.get('/admin/cuti', auth, checkAbsensiAdmin, absensiController.daftarCutiAdmin);
router.post('/admin/cuti/:id/putuskan', auth, checkAbsensiAdmin, absensiController.putuskanCuti);
router.get('/admin/lhkp', auth, checkAbsensiAdmin, lhkp.daftarAdmin);
router.get('/admin/lhkp/semua', auth, checkAbsensiAdmin, lhkp.semuaAdmin);
router.post('/admin/lhkp/teruskan', auth, checkAbsensiAdmin, lhkp.teruskanAdmin);
router.get('/admin/lhkp/:id', auth, checkAbsensiAdmin, lhkp.detailAdmin);
router.post('/admin/lhkp/:id/putuskan', auth, checkAbsensiAdmin, lhkp.putuskanAdmin);
router.post('/admin/lhkp/:id/batal', auth, checkAbsensiAdmin, lhkp.batalkanAdmin);
}

// Titik lokasi khusus absen reguler — khusus superadmin.
// Didaftarkan sebelum '/admin/:id' agar tidak tertangkap sebagai id absensi.
if (!perangkat) {
router.get('/admin/lokasi-khusus', auth, checkAbsensiAdmin, requireSuperadmin, absensiController.getLokasiKhusus);
router.post('/admin/lokasi-khusus', auth, checkAbsensiAdmin, requireSuperadmin, absensiController.createLokasiKhusus);
router.put('/admin/lokasi-khusus/:id', auth, checkAbsensiAdmin, requireSuperadmin, absensiController.updateLokasiKhusus);
router.delete('/admin/lokasi-khusus/:id', auth, checkAbsensiAdmin, requireSuperadmin, absensiController.deleteLokasiKhusus);
router.get('/admin/gaya-foto', auth, checkAbsensiAdmin, requireSuperadmin, absensiController.getGayaFoto);
router.put('/admin/gaya-foto', auth, checkAbsensiAdmin, requireSuperadmin, absensiController.setGayaFoto);
}
router.put('/admin/set-device/:userId', auth, checkAbsensiAdmin, absensiController.adminSetDevice);
router.post('/admin/manual', auth, checkAbsensiAdmin, absensiController.adminCreateAbsensi);
// Perangkat desa: Bidang Pemdes boleh mengoreksi jam masuk/pulang (req.hanyaJam); ubah lain tetap superadmin.
// Operator desa tidak sampai ke sini: rute ini tidak ada di RUTE_OPERATOR_DESA_TULIS.
const ubahAbsensi = perangkat
  ? (req, res, next) => { if (req.user.role !== 'superadmin') req.hanyaJam = true; next(); }
  : requireSuperadmin;
router.put('/admin/:id', auth, checkAbsensiAdmin, ubahAbsensi, absensiController.adminUpdateAbsensi);
router.delete('/admin/:id', auth, checkAbsensiAdmin, requireSuperadmin, absensiController.adminDeleteAbsensi);
router.get('/admin/success-messages', auth, checkAbsensiAdmin, absensiController.getAdminSuccessMessages);
router.put('/admin/success-messages/:type', auth, checkAbsensiAdmin, absensiController.updateSuccessMessage);
router.get('/admin/reminder-templates', auth, checkAbsensiAdmin, absensiController.getReminderTemplates);
router.put('/admin/reminder-templates/:type', auth, checkAbsensiAdmin, absensiController.updateReminderTemplate);
router.post('/admin/test-reminder/:type', auth, checkAbsensiAdmin, absensiController.testReminderNotification);
if (!perangkat) {
router.post('/admin/weekly-awards/announce', auth, checkAbsensiAdmin, async (req, res) => {
  try {
    const result = await attendanceAwardService.announceWeeklyAwards();
    const serializableResult = {
      ...result,
      award: result.award ? { ...result.award, id: Number(result.award.id) } : null,
    };
    res.json({ success: true, data: serializableResult });
  } catch (error) {
    console.error('[Attendance Award] Failed to announce award:', error);
    res.status(500).json({
      success: false,
      message: 'Gagal mengumumkan penghargaan absensi mingguan',
    });
  }
});

}

return router;
};
