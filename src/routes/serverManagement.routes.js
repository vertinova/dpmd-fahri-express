/**
 * Routes Manajemen Server.
 * Base path: /api/superadmin/server
 *
 * HANYA superadmin: halaman ini bisa me-restart aplikasi, memblokir IP,
 * menghapus berkas, dan membaca log sistem.
 */

const express = require('express');
const router = express.Router();
const c = require('../controllers/serverManagement.controller');
const { auth, checkRole } = require('../middlewares/auth');

router.use(auth, checkRole('superadmin'));

router.get('/overview', c.overview);
router.get('/history', c.history);
router.get('/alerts', c.alerts);

router.get('/apps', c.apps);
router.post('/apps/pm2/:name/:action', c.pm2Action);
router.get('/apps/pm2/:name/logs', c.pm2Logs);
router.post('/monitors/check', c.checkMonitors);
router.put('/monitors', c.saveMonitors);

router.get('/database', c.database);

router.get('/storage', c.storage);
router.get('/storage/cleanup', c.cleanupPreview);
router.post('/storage/cleanup', c.cleanup);

router.get('/security/summary', c.securitySummary);
router.get('/security/events', c.securityEvents);
router.delete('/security/events', c.clearEvents);
router.get('/security/blocklist', c.blocklist);
router.post('/security/blocklist', c.blockIp);
router.post('/security/blocklist/bulk', c.blockBulk);
router.get('/security/geo', c.securityGeo);
router.get('/security/timeline', c.securityTimeline);
router.get('/security/heatmap', c.securityHeatmap);
router.get('/security/aturan/riwayat', c.securityAturanRiwayat);
router.post('/security/analisis/:ip', c.securityAnalisis);
router.get('/security/laporan', c.laporanKeamanan);
router.get('/security/laporan/arsip', c.laporanArsip);
router.get('/security/laporan/arsip/:nama', c.laporanArsipUnduh);
router.get('/audit', c.audit);
router.get('/security/rantai/:ip', c.securityRantai);
router.get('/security/catatan', c.listCatatan);
router.post('/security/catatan', c.tambahCatatan);
router.delete('/security/catatan/:id', c.hapusCatatan);
router.get('/security/geo/:ip', c.geoLookup);
router.delete('/security/blocklist', c.unblockIp); // CIDR lewat ?ip=
router.delete('/security/blocklist/:ip', c.unblockIp);

router.get('/traffic', c.traffic);
router.post('/traffic/reset', c.resetTraffic);

router.get('/logs/sources', c.logSources);
router.get('/logs', c.logs);

router.get('/proxmox/hosts', c.pveHosts);
router.get('/proxmox/status', c.pveStatus);
router.get('/proxmox/overview', c.pveOverview);
router.get('/proxmox/tasks', c.pveTasks);
router.get('/proxmox/rrd/:vmid', c.pveRrd);
router.get('/proxmox/guests/:vmid', c.pveGuest);
router.post('/proxmox/guests/:vmid/power/:action', c.pvePower);
router.post('/proxmox/guests/:vmid/resize', c.pveResize);
router.put('/proxmox/guests/:vmid/resources', c.pveResources);

router.get('/backups', c.backups);
router.post('/backups/mysql', c.backupMysql);
router.post('/backups/volume/delete', c.deleteBackupVolume);
router.post('/backups/:vmid/snapshots', c.createSnapshot);
router.post('/backups/:vmid/snapshots/:name/rollback', c.rollbackSnapshot);
router.delete('/backups/:vmid/snapshots/:name', c.deleteSnapshot);
router.post('/backups/:vmid/vzdump', c.createVzdump);

router.get('/deploy', c.deployStatus);
router.post('/deploy/fetch', c.deployFetch);
router.post('/deploy/:repo/redeploy', c.redeploy);
router.post('/deploy/:repo/rollback', c.deployRollback);

router.get('/journal', c.journal);
router.get('/posture', c.posture);
router.get('/notifications/recipients', c.notificationRecipients);
router.get('/notifications/users', c.notificationUsers);
router.post('/notifications/test', c.testNotification);
router.post('/notifications/wa/uji', c.testWa);

router.get('/soc/ringkasan', c.socRingkasan);
router.get('/soc/insiden', c.socDaftar);
router.get('/soc/insiden/:id', c.socDetail);
router.patch('/soc/insiden/:id', c.socUbahStatus);
router.post('/soc/insiden/:id/catatan', c.socCatatan);
router.post('/soc/insiden/:id/tindakan', c.socTindakan);
router.post('/soc/insiden/:id/analisis', c.socAnalisis);
router.get('/soc/insiden/:id/dokumentasi', c.socDokumentasi);

router.get('/config', c.getConfig);
router.put('/config', c.saveConfig);

module.exports = router;
