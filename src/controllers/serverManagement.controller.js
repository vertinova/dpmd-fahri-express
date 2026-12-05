/**
 * Manajemen Server — superadmin.
 *
 * Satu halaman untuk memantau seluruh isi server: kondisi mesin, aplikasi
 * PM2, layanan sistem, database, storage & kuota, trafik, serangan, dan log.
 * Logika pengambilan data ada di src/services/server*.service.js; controller
 * ini hanya menyusun respons, memvalidasi masukan, dan mencatat jejak audit.
 */

const net = require('net');
const logger = require('../utils/logger');
const ActivityLogger = require('../utils/activityLogger');
const store = require('../services/serverStore.service');
const { selang, gabungTeks } = require('../config/dialek');
const metrics = require('../services/serverMetrics.service');
const alerts = require('../services/serverAlerts.service');
const security = require('../services/serverSecurity.service');
const storage = require('../services/serverStorage.service');
const apps = require('../services/serverApps.service');
const geo = require('../services/serverGeo.service');
// `audit` sudah dipakai untuk fungsi jejak aktivitas di bawah.
const audit_ = require('../services/serverAudit.service');
const { LOG_FILES, SYSTEM_LOGS, CLEANUP_TARGETS, DEFAULT_CONFIG, SERVER_LOCATION, EVENT_TYPES } = require('../config/serverManagement');
const securityAnalis = require('../services/securityAnalis.service');
const laporanKeamanan = require('../services/laporanKeamanan.service');

const LOG_MODULE = 'manajemen_server';

const gagal = (res, error, status = 500) => {
  if (status >= 500) logger.error(`[ServerManagement] ${error.message}`);
  return res.status(status).json({ success: false, message: error.message || String(error) });
};

const audit = (req, action, entityName, description, newValue = null) => {
  ActivityLogger.log({
    userId: BigInt(String(req.user.id)),
    userName: req.user.name,
    userRole: req.user.role,
    module: LOG_MODULE,
    action,
    entityType: 'server',
    entityName,
    description,
    newValue,
    ipAddress: ActivityLogger.getIpFromRequest(req),
    userAgent: ActivityLogger.getUserAgentFromRequest(req),
  }).catch(() => {});
};

const denganBatas = (promise, ms, cadangan) =>
  Promise.race([promise.catch(() => cadangan), new Promise((r) => setTimeout(() => r(cadangan), ms))]);

/* ─────────────────────────── Ringkasan ─────────────────────────── */

exports.overview = async (req, res) => {
  try {
    const latest = metrics.getLatest();
    const [hist, pm2, dbInfo] = await Promise.all([
      metrics.getHistory('1h'),
      denganBatas(apps.getPm2(), 4000, { available: false, processes: [] }),
      denganBatas(apps.getDatabase().then((d) => ({ connected: d.connected, latency_ms: d.latency_ms, size: d.size, connections: d.connections, version: d.version })), 4000, { connected: null }),
    ]);
    const traffic = metrics.getTraffic();
    const kuota = storage.statusKuota();
    const monitors = apps.getMonitorStatus();

    res.json({
      success: true,
      data: {
        server_time: new Date(),
        system: metrics.getSystemInfo(),
        latest,
        history: hist.points.slice(-90),
        alerts: alerts.getActive(),
        alert_history: alerts.getHistory().slice(0, 30),
        apps: {
          pm2_available: pm2.available,
          total: pm2.processes.length,
          online: pm2.processes.filter((p) => p.status === 'online').length,
          processes: pm2.processes.map((p) => ({ name: p.name, status: p.status, cpu: p.cpu, memory: p.memory, restarts: p.restarts, is_self: p.is_self })),
        },
        monitors: monitors.map((m) => ({ name: m.name, url: m.url, up: m.last?.up ?? null, ms: m.last?.ms ?? null, uptime_percent: m.uptime_percent, ssl_days_left: m.ssl?.days_left ?? null })),
        database: dbInfo,
        traffic: { total: traffic.total, rpm: traffic.rpm, p95: traffic.p95, status: traffic.status, since: traffic.since },
        storage_quota: kuota,
      },
    });
  } catch (error) {
    gagal(res, error);
  }
};

exports.history = async (req, res) => {
  try {
    res.json({ success: true, data: await metrics.getHistory(String(req.query.range || '1h')) });
  } catch (error) {
    gagal(res, error);
  }
};

exports.alerts = (req, res) => {
  res.json({ success: true, data: { active: alerts.getActive(), history: alerts.getHistory() } });
};

/* ─────────────────────────── Aplikasi ─────────────────────────── */

exports.apps = async (req, res) => {
  try {
    const [pm2, services, ports] = await Promise.all([apps.getPm2(), apps.getServices(), apps.getPorts()]);
    res.json({ success: true, data: { pm2, services, ports, monitors: apps.getMonitorStatus() } });
  } catch (error) {
    gagal(res, error);
  }
};

exports.pm2Action = async (req, res) => {
  const { name, action } = req.params;
  try {
    const hasil = await apps.pm2Action(name, action);
    audit(req, 'update', name, `PM2 ${action} "${name}" dari Manajemen Server`);
    res.json({ success: true, ...hasil });
  } catch (error) {
    gagal(res, error, 400);
  }
};

exports.pm2Logs = async (req, res) => {
  try {
    const lines = Math.min(1000, Number(req.query.lines) || 200);
    res.json({ success: true, data: await apps.pm2Logs(req.params.name, lines) });
  } catch (error) {
    gagal(res, error, 400);
  }
};

exports.checkMonitors = async (req, res) => {
  try {
    await apps.jalankanMonitor();
    res.json({ success: true, data: apps.getMonitorStatus() });
  } catch (error) {
    gagal(res, error);
  }
};

exports.saveMonitors = async (req, res) => {
  try {
    const masukan = Array.isArray(req.body?.monitors) ? req.body.monitors : null;
    if (!masukan) return gagal(res, new Error('Daftar monitor tidak valid'), 400);
    if (masukan.length > 30) return gagal(res, new Error('Maksimal 30 monitor'), 400);
    const bersih = [];
    for (const m of masukan) {
      const nama = String(m?.name || '').trim().slice(0, 80);
      const url = String(m?.url || '').trim();
      let u;
      try { u = new URL(url); } catch { return gagal(res, new Error(`URL tidak valid: ${url}`), 400); }
      if (!['http:', 'https:'].includes(u.protocol)) return gagal(res, new Error('Hanya URL http/https'), 400);
      bersih.push({ name: nama || u.hostname, url: u.toString() });
    }
    await store.saveConfig({ monitors: bersih }, req.user.id);
    audit(req, 'update', 'monitor', `Memperbarui ${bersih.length} monitor uptime`, bersih);
    apps.jalankanMonitor().catch(() => {});
    res.json({ success: true, data: bersih, message: 'Monitor disimpan' });
  } catch (error) {
    gagal(res, error);
  }
};

/* ─────────────────────────── Database ─────────────────────────── */

exports.database = async (req, res) => {
  try {
    res.json({ success: true, data: await apps.getDatabase() });
  } catch (error) {
    gagal(res, error);
  }
};

/* ─────────────────────────── Storage ─────────────────────────── */

exports.storage = async (req, res) => {
  try {
    const segar = req.query.refresh === '1';
    res.json({ success: true, data: await storage.getStorage({ segar }) });
  } catch (error) {
    gagal(res, error);
  }
};

exports.cleanupPreview = async (req, res) => {
  try {
    res.json({ success: true, data: await storage.previewCleanup() });
  } catch (error) {
    gagal(res, error);
  }
};

exports.cleanup = async (req, res) => {
  try {
    const target = String(req.body?.target || '');
    if (!CLEANUP_TARGETS[target]) return gagal(res, new Error('Target pembersihan tidak dikenal'), 400);
    const hasil = await storage.cleanup(target);
    audit(req, 'delete', target, `Membersihkan ${hasil.label}: ${hasil.files} berkas, ${Math.round(hasil.freed / 1048576)} MB`);
    res.json({ success: true, data: hasil });
  } catch (error) {
    gagal(res, error);
  }
};

/* ─────────────────────────── Keamanan ─────────────────────────── */

exports.securitySummary = async (req, res) => {
  try {
    res.json({ success: true, data: await security.getSummary(String(req.query.range || '24h')) });
  } catch (error) {
    gagal(res, error);
  }
};

exports.securityEvents = async (req, res) => {
  try {
    const { page, limit, type, severity, ip, source, q, range, since_id } = req.query;
    const hasil = await security.listEvents({ page, limit, type, severity, ip, source, q, range, since_id });
    // geo=1: sertakan lokasi dari cache (untuk umpan langsung); yang belum
    // diketahui diantrekan dan muncul di permintaan berikutnya.
    if (req.query.geo === '1') {
      hasil.data = hasil.data.map((e) => {
        const ipBersih = security.bersihkanIp(e.ip_address);
        const g = geo.dariCache(ipBersih);
        if (!g) geo.antre(ipBersih);
        return { ...e, geo: g ? { cc: g.cc, country: g.country, city: g.city, lat: g.lat, lon: g.lon } : null };
      });
    }
    res.json({ success: true, ...hasil });
  } catch (error) {
    gagal(res, error);
  }
};

exports.clearEvents = async (req, res) => {
  try {
    await security.hapusSemuaKejadian();
    audit(req, 'delete', 'security_events', 'Menghapus seluruh jejak kejadian keamanan');
    res.json({ success: true, message: 'Jejak kejadian keamanan dihapus' });
  } catch (error) {
    gagal(res, error);
  }
};

exports.blocklist = async (req, res) => {
  try {
    res.json({ success: true, data: await security.listBlocklist() });
  } catch (error) {
    gagal(res, error);
  }
};

exports.blockIp = async (req, res) => {
  try {
    const mentah = security.bersihkanIp(req.body?.ip);
    const cidr = net.isIP(mentah) ? null : security.parseCidr(mentah);
    if (!net.isIP(mentah) && !cidr) return gagal(res, new Error('Alamat IP atau subnet (CIDR) tidak valid'), 400);
    const ip = cidr ? cidr.teks : mentah;
    if (cidr) {
      if (security.cidrMemuat(cidr.teks, security.bersihkanIp(req.ip))) {
        return gagal(res, new Error('Subnet ini memuat IP Anda sendiri — Anda akan terkunci dari aplikasi.'), 400);
      }
    } else {
      if (ip === security.bersihkanIp(req.ip)) {
        return gagal(res, new Error('Tidak bisa memblokir IP Anda sendiri — Anda akan terkunci dari aplikasi.'), 400);
      }
      if (security.diWhitelist(ip)) return gagal(res, new Error('IP ini ada di whitelist. Hapus dari whitelist dulu.'), 400);
    }
    const menit = req.body?.minutes ? Math.max(1, Math.min(525600, Number(req.body.minutes))) : null;
    const alasan = String(req.body?.reason || 'Diblokir manual oleh superadmin').slice(0, 500);
    let hasil;
    try {
      hasil = await security.blockIp({ ip, reason: alasan, minutes: menit, by: req.user.name || req.user.email });
    } catch (e) {
      return gagal(res, e, 400); // mis. subnet memuat IP tepercaya
    }
    audit(req, 'create', ip, `Memblokir ${cidr ? 'subnet' : 'IP'} ${ip}${menit ? ` selama ${menit} menit` : ' permanen'}: ${alasan}`);
    res.json({ success: true, data: hasil, message: `${cidr ? 'Subnet' : 'IP'} ${ip} diblokir` });
  } catch (error) {
    gagal(res, error);
  }
};

exports.blockBulk = async (req, res) => {
  try {
    const daftar = Array.isArray(req.body?.ips) ? req.body.ips : [];
    if (!daftar.length) return gagal(res, new Error('Daftar IP kosong'), 400);
    if (daftar.length > 200) return gagal(res, new Error('Maksimal 200 IP sekali blokir'), 400);
    const menit = req.body?.minutes ? Math.max(1, Math.min(525600, Number(req.body.minutes))) : null;
    const alasan = String(req.body?.reason || 'Diblokir massal oleh superadmin').slice(0, 500);
    const ipSaya = security.bersihkanIp(req.ip);
    const diblokir = [];
    const dilewati = [];
    for (const mentah of daftar) {
      const ip = security.bersihkanIp(mentah);
      const cidr = net.isIP(ip) ? null : security.parseCidr(ip);
      if (cidr) {
        if (security.cidrMemuat(cidr.teks, ipSaya)) dilewati.push({ ip: cidr.teks, reason: 'Subnet memuat IP Anda' });
        else {
          try {
            await security.blockIp({ ip: cidr.teks, reason: alasan, minutes: menit, by: req.user.name || req.user.email });
            diblokir.push(cidr.teks);
          } catch (e) {
            dilewati.push({ ip: cidr.teks, reason: e.message });
          }
        }
      } else if (!net.isIP(ip)) dilewati.push({ ip, reason: 'IP tidak valid' });
      else if (ip === ipSaya) dilewati.push({ ip, reason: 'IP Anda sendiri' });
      else if (security.diWhitelist(ip)) dilewati.push({ ip, reason: 'Ada di whitelist' });
      else if (security.ipPrivat(ip)) dilewati.push({ ip, reason: 'IP internal/proxy' });
      else {
        await security.blockIp({ ip, reason: alasan, minutes: menit, by: req.user.name || req.user.email });
        diblokir.push(ip);
      }
    }
    if (diblokir.length) {
      audit(req, 'create', `${diblokir.length} IP`, `Memblokir massal ${diblokir.length} IP${menit ? ` selama ${menit} menit` : ' permanen'}: ${alasan}`, diblokir);
    }
    res.json({ success: true, data: { blocked: diblokir, skipped: dilewati }, message: `${diblokir.length} IP diblokir, ${dilewati.length} dilewati` });
  } catch (error) {
    gagal(res, error);
  }
};

exports.securityGeo = async (req, res) => {
  try {
    const { range, dari, sampai } = req.query;
    const data = await security.getGeoMap({ range: String(range || '24h'), dari: dari && String(dari), sampai: sampai && String(sampai), visitors: metrics.getTraffic().top_ips || [] });
    res.json({ success: true, data: { ...data, server: SERVER_LOCATION } });
  } catch (error) {
    gagal(res, error, error.status || 500);
  }
};

exports.securityRantai = async (req, res) => {
  try {
    res.json({ success: true, data: await security.getRantai(req.params.ip) });
  } catch (error) {
    gagal(res, error, error.status || 500);
  }
};

exports.listCatatan = async (req, res) => {
  try {
    res.json({ success: true, data: await security.listCatatan() });
  } catch (error) {
    gagal(res, error);
  }
};

exports.tambahCatatan = async (req, res) => {
  try {
    const b = req.body || {};
    const lat = Number(b.lat);
    const lon = Number(b.lon);
    if (b.lat === '' || b.lat == null || !Number.isFinite(lat) || lat < -90 || lat > 90) return gagal(res, new Error('Lintang harus angka antara -90 dan 90'), 400);
    if (b.lon === '' || b.lon == null || !Number.isFinite(lon) || lon < -180 || lon > 180) return gagal(res, new Error('Bujur harus angka antara -180 dan 180'), 400);
    const teks = String(b.teks ?? '').trim();
    if (!teks || teks.length > 500) return gagal(res, new Error('Teks catatan wajib diisi, maksimal 500 karakter'), 400);
    let ip = null;
    if (b.ip) {
      ip = security.bersihkanIp(b.ip);
      if (!net.isIP(ip)) return gagal(res, new Error('Alamat IP tidak valid'), 400);
    }
    let kampanye = null;
    if (b.kampanye) {
      kampanye = String(b.kampanye).trim();
      if (kampanye.length > 64 || !/^[0-9A-Za-z.:\/ -]+$/.test(kampanye)) return gagal(res, new Error('Kunci kampanye tidak valid'), 400);
    }
    const data = await security.tambahCatatan({ lat, lon, teks, ip, kampanye, oleh: req.user.name || req.user.email });
    audit(req, 'create', 'catatan peta', `Menambah catatan peta ancaman${ip ? ` untuk ${ip}` : ''}`, { id: data.id });
    res.json({ success: true, data });
  } catch (error) {
    gagal(res, error);
  }
};

exports.hapusCatatan = async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return gagal(res, new Error('ID catatan tidak valid'), 400);
    const n = await security.hapusCatatan(id);
    if (!n) return gagal(res, new Error('Catatan tidak ditemukan'), 404);
    audit(req, 'delete', 'catatan peta', `Menghapus catatan peta #${id}`);
    res.json({ success: true, data: { id } });
  } catch (error) {
    gagal(res, error);
  }
};

exports.securityTimeline = async (req, res) => {
  try {
    const { range, dari, sampai } = req.query;
    const data = await security.getTimeline({ range: String(range || '24h'), dari: dari && String(dari), sampai: sampai && String(sampai) });
    res.json({ success: true, data: { ...data, server: SERVER_LOCATION } });
  } catch (error) {
    gagal(res, error, error.status || 500);
  }
};

exports.audit = async (req, res) => {
  try {
    const segar = req.query.refresh === '1';
    const data = await audit_.getAudit({ segar });
    if (segar) audit(req, 'read', 'audit_keamanan', `Menjalankan audit keamanan server: nilai ${data.grade} (${data.score})`);
    res.json({ success: true, data });
  } catch (error) {
    gagal(res, error);
  }
};

exports.geoLookup = async (req, res) => {
  try {
    const ip = security.bersihkanIp(req.params.ip);
    if (!net.isIP(ip)) return gagal(res, new Error('Alamat IP tidak valid'), 400);
    const lokasi = await geo.resolveMany([ip], { tunggu: true });
    const [ringkas] = await store.query(
      `SELECT COUNT(*) AS n, MIN(created_at) AS first_seen, MAX(created_at) AS last_seen,
              ${gabungTeks('event_type', { distinct: true, urut: 'event_type' })} AS types
         FROM server_security_events WHERE ip_address = ? AND created_at >= NOW() - ${selang(30, 'DAY')}`,
      ip,
    ).catch(() => [{}]);
    const blokir = security.isBlocked(ip);
    res.json({
      success: true,
      data: {
        ip,
        private: security.ipPrivat(ip),
        whitelisted: security.diWhitelist(ip),
        geo: lokasi[ip] || null,
        geo_status: geo.status(),
        blocked: blokir ? { reason: blokir.reason, auto: blokir.auto, expires_at: blokir.expires_at } : null,
        score: security.skorIp(ip),
        events_30d: ringkas?.n || 0,
        first_seen: ringkas?.first_seen || null,
        last_seen: ringkas?.last_seen || null,
        types: ringkas?.types ? ringkas.types.split(',') : [],
      },
    });
  } catch (error) {
    gagal(res, error);
  }
};

exports.unblockIp = async (req, res) => {
  try {
    // CIDR memuat "/" sehingga tidak muat di :ip; rute tanpa :ip membaca ?ip=
    const mentah = security.bersihkanIp(req.params.ip ?? req.query.ip);
    const cidr = net.isIP(mentah) ? null : security.parseCidr(mentah);
    if (!net.isIP(mentah) && !cidr) return gagal(res, new Error('Alamat IP atau subnet (CIDR) tidak valid'), 400);
    const ip = cidr ? cidr.teks : mentah;
    await security.unblockIp(ip);
    audit(req, 'delete', ip, `Membuka blokir ${cidr ? 'subnet' : 'IP'} ${ip}`);
    res.json({ success: true, message: `Blokir IP ${ip} dibuka` });
  } catch (error) {
    gagal(res, error);
  }
};

exports.securityHeatmap = async (req, res) => {
  try {
    res.json({ success: true, data: await security.getHeatmap({ range: String(req.query.range || '24h') }) });
  } catch (error) {
    gagal(res, error, error.status || 500);
  }
};

exports.securityAturanRiwayat = async (req, res) => {
  try {
    res.json({ success: true, data: await security.getAturanRiwayat() });
  } catch (error) {
    gagal(res, error);
  }
};

exports.securityAnalisis = async (req, res) => {
  try {
    const data = await securityAnalis.analisis(req.params.ip, { segar: req.body?.segar === true });
    res.json({ success: true, data });
  } catch (error) {
    gagal(res, error, error.status || 500);
  }
};

exports.laporanKeamanan = async (req, res) => {
  try {
    const sampai = String(req.query.sampai || laporanKeamanan.geser(laporanKeamanan.tanggalWib(), -1));
    const dari = String(req.query.dari || laporanKeamanan.geser(sampai, -6));
    const pdf = await laporanKeamanan.buatLaporan({ dari, sampai }); // melempar 400 bila rentang tidak sah
    audit(req, 'read', 'laporan_keamanan', `Mengunduh laporan keamanan ${dari} s/d ${sampai}`);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="laporan-keamanan-${dari}_${sampai}.pdf"`,
      'Content-Length': pdf.length,
    });
    res.end(pdf);
  } catch (error) {
    gagal(res, error, error.status || 500);
  }
};

exports.laporanArsip = (req, res) => {
  res.json({ success: true, data: laporanKeamanan.daftarArsip() });
};

exports.laporanArsipUnduh = (req, res) => {
  const berkas = laporanKeamanan.pathArsip(req.params.nama);
  if (!berkas) return gagal(res, new Error('Arsip tidak ditemukan'), 404);
  audit(req, 'read', req.params.nama, `Mengunduh arsip laporan keamanan ${req.params.nama}`);
  res.download(berkas, req.params.nama);
};

exports.testWa = async (req, res) => {
  try {
    const nomor = (await store.getConfig({ segar: true })).notifications?.wa_nomor || [];
    if (!nomor.length) return gagal(res, new Error('Belum ada nomor WhatsApp penerima. Simpan nomor di pengaturan lebih dulu.'), 400);
    const hasil = await alerts.kirimWaLangsung('✅ Uji kanal peringatan WhatsApp — Manajemen Server DPMD. Bila pesan ini sampai, kanal berfungsi.');
    audit(req, 'create', 'wa_uji', `Uji kirim WhatsApp: ${hasil.terkirim} terkirim, ${hasil.gagal.length} gagal`);
    res.json({ success: true, ...hasil });
  } catch (error) {
    gagal(res, error);
  }
};

/* ─────────────────────────── Trafik ─────────────────────────── */

exports.traffic = (req, res) => {
  res.json({ success: true, data: metrics.getTraffic() });
};

exports.resetTraffic = (req, res) => {
  metrics.resetTraffic();
  audit(req, 'update', 'traffic', 'Mereset statistik trafik');
  res.json({ success: true, message: 'Statistik trafik direset' });
};

/* ─────────────────────────── Log ─────────────────────────── */

const SUMBER_LOG = {
  error: { label: 'Error aplikasi', path: LOG_FILES.error },
  combined: { label: 'Semua log aplikasi', path: LOG_FILES.combined },
  deploy: { label: 'Riwayat deploy (webhook)', path: '/var/www/webhook/webhook.log' },
  nginx_error: { label: 'Error nginx', path: SYSTEM_LOGS.nginx_error },
  nginx_access: { label: 'Akses nginx', path: SYSTEM_LOGS.nginx_access },
  auth: { label: 'Auth/SSH sistem', path: SYSTEM_LOGS.auth },
};

exports.logSources = (req, res) => {
  res.json({ success: true, data: Object.entries(SUMBER_LOG).map(([key, v]) => ({ key, label: v.label })) });
};

exports.logs = async (req, res) => {
  try {
    const sumber = String(req.query.source || 'error');
    const lines = Math.min(2000, Math.max(20, Number(req.query.lines) || 300));
    const q = String(req.query.q || '').toLowerCase();
    const level = String(req.query.level || '');
    const def = SUMBER_LOG[sumber];
    if (!def) return gagal(res, new Error('Sumber log tidak dikenal'), 400);

    // Ambil lebih banyak saat menyaring supaya hasil saringan tetap berisi.
    const hasil = await apps.ekor(def.path, q || level ? lines * 5 : lines);
    let baris = hasil.lines.map((teks) => {
      try {
        const j = JSON.parse(teks);
        return { raw: teks, level: j.level || null, time: j.timestamp || null, message: typeof j.message === 'string' ? j.message : JSON.stringify(j.message) };
      } catch {
        const lv = /\berror\b|\bERR\b|\bfail/i.test(teks) ? 'error' : /\bwarn/i.test(teks) ? 'warn' : null;
        return { raw: teks, level: lv, time: null, message: teks };
      }
    });
    if (level) baris = baris.filter((b) => b.level === level);
    if (q) baris = baris.filter((b) => b.raw.toLowerCase().includes(q));
    res.json({
      success: true,
      data: { source: sumber, label: def.label, path: def.path, size: hasil.size, modified: hasil.modified, error: hasil.error || null, lines: baris.slice(-lines) },
    });
  } catch (error) {
    gagal(res, error);
  }
};

/* ─────────────────────────── Pengaturan ─────────────────────────── */

const angka = (v, min, max, cadangan) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return cadangan;
  return Math.min(max, Math.max(min, n));
};

const bool = (v) => v === true || v === 'true';

/** Aturan respons otomatis: maks 20, setiap bidang dipaksa ke bentuk dan rentang yang sah. */
const bersihkanAturan = (larik) => {
  const dipakai = new Set();
  return larik.slice(0, 20).map((mentah, i) => {
    const a = mentah && typeof mentah === 'object' ? mentah : {};
    let id = typeof a.id === 'string' && /^[a-z0-9-]{1,40}$/.test(a.id) ? a.id : '';
    if (!id || dipakai.has(id)) id = `a-${Date.now().toString(36)}-${i}`;
    dipakai.add(id);
    return {
      id,
      nama: String(a.nama ?? '').trim().slice(0, 60) || 'Aturan',
      aktif: bool(a.aktif),
      jenis: Array.isArray(a.jenis) ? [...new Set(a.jenis.map(String).filter((k) => Object.hasOwn(EVENT_TYPES, k)))].slice(0, 30) : [],
      ambang: Math.round(angka(a.ambang, 2, 10000, 10)),
      jendela_menit: Math.round(angka(a.jendela_menit, 1, 1440, 10)),
      cakupan: ['ip', 'subnet', 'negara'].includes(a.cakupan) ? a.cakupan : 'ip',
      durasi_menit: Math.round(angka(a.durasi_menit, 1, 525600, 60)),
    };
  });
};

/** Nomor WA ke format 62xxxxxxxxxx; null bila tidak sah. */
const nomorWa = (x) => {
  let n = String(x).replace(/\D/g, '');
  if (n.startsWith('0')) n = `62${n.slice(1)}`;
  else if (n.startsWith('8')) n = `62${n}`;
  return /^62\d{8,13}$/.test(n) ? n : null;
};

exports.getConfig = async (req, res) => {
  try {
    res.json({ success: true, data: { config: await store.getConfig({ segar: true }), defaults: DEFAULT_CONFIG, your_ip: security.bersihkanIp(req.ip) } });
  } catch (error) {
    gagal(res, error);
  }
};

exports.saveConfig = async (req, res) => {
  try {
    const m = req.body || {};
    const kini = await store.getConfig({ segar: true });
    const d = DEFAULT_CONFIG;
    const baru = {
      alerts: {
        cpu_percent: angka(m.alerts?.cpu_percent, 10, 100, kini.alerts.cpu_percent),
        memory_percent: angka(m.alerts?.memory_percent, 10, 100, kini.alerts.memory_percent),
        disk_percent: angka(m.alerts?.disk_percent, 10, 100, kini.alerts.disk_percent),
        event_loop_ms: angka(m.alerts?.event_loop_ms, 20, 10000, kini.alerts.event_loop_ms),
        error_rate_percent: angka(m.alerts?.error_rate_percent, 1, 100, kini.alerts.error_rate_percent),
        push_notification: m.alerts?.push_notification ?? kini.alerts.push_notification,
      },
      storage: {
        quota_gb: angka(m.storage?.quota_gb, 0, 100000, kini.storage.quota_gb),
        warn_percent: angka(m.storage?.warn_percent, 10, 100, kini.storage.warn_percent),
        enforce: m.storage?.enforce ?? kini.storage.enforce,
        max_upload_mb: angka(m.storage?.max_upload_mb, 0, 10000, kini.storage.max_upload_mb),
        temp_max_age_hours: angka(m.storage?.temp_max_age_hours, 1, 8760, kini.storage.temp_max_age_hours),
      },
      security: {
        detection: m.security?.detection ?? kini.security.detection,
        waf_mode: m.security?.waf_mode ?? kini.security.waf_mode,
        auto_block: m.security?.auto_block ?? kini.security.auto_block,
        auto_block_score: angka(m.security?.auto_block_score, 5, 1000, kini.security.auto_block_score),
        auto_block_window_minutes: angka(m.security?.auto_block_window_minutes, 1, 1440, kini.security.auto_block_window_minutes),
        auto_block_duration_minutes: angka(m.security?.auto_block_duration_minutes, 1, 525600, kini.security.auto_block_duration_minutes),
        retention_days: angka(m.security?.retention_days, 1, 365, kini.security.retention_days),
        scan_system_logs: m.security?.scan_system_logs ?? kini.security.scan_system_logs,
        whitelist: Array.isArray(m.security?.whitelist)
          ? [...new Set(m.security.whitelist.map((w) => String(w).trim()).filter(Boolean))].slice(0, 200)
          : kini.security.whitelist || d.security.whitelist,
        geo_lookup: m.security?.geo_lookup ?? kini.security.geo_lookup,
        blocked_countries: Array.isArray(m.security?.blocked_countries)
          ? [...new Set(m.security.blocked_countries.map((c) => String(c).trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))].slice(0, 100)
          : kini.security.blocked_countries || [],
        honeypot: m.security?.honeypot ?? kini.security.honeypot,
        honeypot_block_minutes: angka(m.security?.honeypot_block_minutes, 1, 525600, kini.security.honeypot_block_minutes),
        aturan_respons: Array.isArray(m.security?.aturan_respons)
          ? bersihkanAturan(m.security.aturan_respons)
          : kini.security.aturan_respons || d.security.aturan_respons || [],
        lonjakan_min: Math.round(angka(m.security?.lonjakan_min, 5, 100000, kini.security.lonjakan_min ?? d.security.lonjakan_min ?? 30)),
        kritis_min: Math.round(angka(m.security?.kritis_min, 1, 10000, kini.security.kritis_min ?? d.security.kritis_min ?? 5)),
      },
      notifications: {
        push_users: Array.isArray(m.notifications?.push_users)
          ? [...new Set(m.notifications.push_users.map(Number).filter((i) => Number.isInteger(i) && i > 0))].slice(0, 50)
          : kini.notifications.push_users || [],
        push_min_level: m.notifications?.push_min_level === 'critical' ? 'critical' : 'warning',
        daily_report: m.notifications?.daily_report ?? kini.notifications.daily_report,
        daily_report_hour: Math.round(angka(m.notifications?.daily_report_hour, 0, 23, kini.notifications.daily_report_hour)),
        wa_aktif: bool(m.notifications?.wa_aktif ?? kini.notifications.wa_aktif),
        // Nomor tidak sah dibuang diam-diam, sama seperti push_users.
        wa_nomor: Array.isArray(m.notifications?.wa_nomor)
          ? [...new Set(m.notifications.wa_nomor.map(nomorWa).filter(Boolean))].slice(0, 10)
          : kini.notifications.wa_nomor || [],
        weekly_report: bool(m.notifications?.weekly_report ?? kini.notifications.weekly_report ?? d.notifications.weekly_report),
      },
    };
    // Buang id yang tidak ada atau tidak aktif, tanpa memberi tahu.
    if (baru.notifications.push_users.length) {
      const ada = await prisma.users.findMany({ where: { id: { in: baru.notifications.push_users.map((i) => BigInt(i)) }, is_active: true }, select: { id: true } });
      const sah = new Set(ada.map((u) => Number(u.id)));
      baru.notifications.push_users = baru.notifications.push_users.filter((i) => sah.has(i));
    }
    // Seluruh pengguna (desa, kecamatan, kantor) ada di Indonesia; memblokir ID
    // berarti halaman login tertutup bagi semua yang belum masuk.
    if (baru.security.blocked_countries.includes('ID')) {
      return gagal(res, new Error('Indonesia (ID) tidak boleh diblokir — semua pengguna akan terkunci dari halaman login.'), 400);
    }
    for (const grup of ['alerts', 'storage', 'security', 'notifications']) {
      for (const [k, v] of Object.entries(baru[grup])) {
        if (typeof d[grup][k] === 'boolean') baru[grup][k] = v === true || v === 'true';
      }
    }
    const tersimpan = await store.saveConfig(baru, req.user.id);
    storage.periksaKuota();
    audit(req, 'update', 'konfigurasi', 'Memperbarui pengaturan Manajemen Server', baru);
    res.json({ success: true, data: tersimpan, message: 'Pengaturan disimpan' });
  } catch (error) {
    gagal(res, error);
  }
};

/* ─────────────────────── Proxmox (semua aplikasi) ─────────────────────── */

const proxmox = require('../services/serverProxmox.service');

const gagalPve = (res, error) => gagal(res, error, error.status && error.status < 500 ? error.status : error.status === 503 ? 503 : 502);

/** Kode host dari ?host= (bawaan 'utama'); kode tak dikenal ditolak 400 oleh cfg di service. */
const hostDari = (req) => String(req.query.host || 'utama').trim().toLowerCase();

/** Awalan teks audit: kosong untuk host utama, `[kode] ` untuk host lain. */
const tandaAudit = (host) => (host === 'utama' ? '' : `[${host}] `);

exports.pveHosts = (req, res) => {
  res.json({ success: true, data: proxmox.daftarHost() });
};

exports.pveStatus = async (req, res) => {
  const host = hostDari(req);
  let info;
  try {
    info = proxmox.getConfigInfo(host);
  } catch (error) {
    return gagalPve(res, error);
  }
  if (!info.configured) return res.json({ success: true, data: { ...info, connected: false } });
  try {
    const versi = await proxmox.testConnection(host);
    res.json({ success: true, data: { ...info, connected: true, ...versi } });
  } catch (error) {
    res.json({ success: true, data: { ...info, connected: false, error: error.message } });
  }
};

exports.pveOverview = async (req, res) => {
  try {
    res.json({ success: true, data: await proxmox.getOverview(hostDari(req)) });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.pveGuest = async (req, res) => {
  try {
    res.json({ success: true, data: await proxmox.getGuest(req.params.vmid, hostDari(req)) });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.pveRrd = async (req, res) => {
  try {
    res.json({ success: true, data: await proxmox.getRrd(req.params.vmid, String(req.query.timeframe || 'hour'), hostDari(req)) });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.pveTasks = async (req, res) => {
  try {
    res.json({ success: true, data: await proxmox.getTasks(hostDari(req)) });
  } catch (error) {
    gagalPve(res, error);
  }
};

/**
 * Aksi berisiko (mematikan, reboot, menambah disk) wajib menyertakan nama
 * aplikasi yang diketik ulang superadmin — mencegah salah klik pada baris
 * yang bersebelahan, misalnya mematikan Gate alih-alih aplikasi uji.
 */
const cekKonfirmasi = async (req) => {
  const detail = await proxmox.getGuest(req.params.vmid, hostDari(req));
  if (String(req.body?.confirm_name || '').trim() !== String(detail.name)) {
    throw Object.assign(new Error(`Ketik nama aplikasi "${detail.name}" untuk konfirmasi.`), { status: 400 });
  }
  return detail;
};

exports.pvePower = async (req, res) => {
  try {
    const aksi = req.params.action;
    if (aksi !== 'start') await cekKonfirmasi(req);
    const hasil = await proxmox.powerAction(req.params.vmid, aksi, hostDari(req));
    audit(req, 'update', hasil.guest.name, `Proxmox ${tandaAudit(hostDari(req))}${aksi} ${hasil.guest.type} ${hasil.guest.vmid} (${hasil.guest.name})`);
    res.json({ success: true, message: `Perintah ${aksi} dikirim ke ${hasil.guest.name}.`, data: { upid: hasil.upid } });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.pveResize = async (req, res) => {
  try {
    await cekKonfirmasi(req);
    const hasil = await proxmox.resizeDisk(req.params.vmid, String(req.body?.disk || ''), req.body?.add_gb, hostDari(req));
    audit(req, 'update', hasil.guest.name, `${tandaAudit(hostDari(req))}Menambah disk ${hasil.disk} ${hasil.guest.name} sebesar ${hasil.added_gb} GB (sebelumnya ${hasil.old_size})`);
    res.json({ success: true, message: `Disk ${hasil.disk} ${hasil.guest.name} ditambah ${hasil.added_gb} GB.`, data: hasil });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.pveResources = async (req, res) => {
  try {
    await cekKonfirmasi(req);
    const { memory_mb, swap_mb, cores } = req.body || {};
    const hasil = await proxmox.updateResources(req.params.vmid, { memory_mb, swap_mb, cores }, hostDari(req));
    audit(req, 'update', hasil.guest.name, `${tandaAudit(hostDari(req))}Mengubah sumber daya ${hasil.guest.name}: ${JSON.stringify(hasil.changes)}`, hasil.changes);
    res.json({
      success: true,
      message: `Sumber daya ${hasil.guest.name} diperbarui.${hasil.needs_reboot ? ' VM perlu di-reboot agar sebagian perubahan berlaku.' : ''}`,
      data: hasil,
    });
  } catch (error) {
    gagalPve(res, error);
  }
};

/* ─────────────────────── Backup & snapshot ─────────────────────── */

const backupSvc = require('../services/serverBackup.service');
const deploySvc = require('../services/serverDeploy.service');
const journalSvc = require('../services/serverJournal.service');
const notifySvc = require('../services/serverNotify.service');
const prisma = require('../config/prisma');
const { DEPLOY_REPOS } = require('../config/serverManagement');

exports.backups = async (req, res) => {
  const host = hostDari(req);
  // Dump MySQL lokal hanya relevan untuk host utama.
  const mysql = host === 'utama' ? backupSvc.listMysql() : null;
  const kosong = { guests: [], backup_storages: [] };
  let info;
  try {
    info = proxmox.getConfigInfo(host);
  } catch (error) {
    return gagalPve(res, error);
  }
  if (!info.configured) {
    return res.json({ success: true, data: { proxmox: { configured: false, error: null }, ...kosong, mysql } });
  }
  try {
    const hasil = await proxmox.listBackups({ segar: req.query.refresh === '1' }, host);
    res.json({ success: true, data: { proxmox: { configured: true, error: null }, ...hasil, mysql } });
  } catch (error) {
    res.json({ success: true, data: { proxmox: { configured: true, error: error.message }, ...kosong, mysql } });
  }
};

exports.createSnapshot = async (req, res) => {
  try {
    const hasil = await proxmox.createSnapshot(req.params.vmid, { name: req.body?.name, description: req.body?.description }, hostDari(req));
    audit(req, 'create', hasil.guest.name, `${tandaAudit(hostDari(req))}Snapshot "${hasil.name}" dibuat untuk ${hasil.guest.name} (${hasil.guest.vmid})`);
    res.json({ success: true, data: { upid: hasil.upid, name: hasil.name } });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.rollbackSnapshot = async (req, res) => {
  try {
    const vmid = req.params.vmid;
    if (String(req.body?.konfirmasi) !== String(vmid)) return gagal(res, new Error('Ketik VMID untuk konfirmasi'), 400);
    const hasil = await proxmox.rollbackSnapshot(vmid, req.params.name, hostDari(req));
    audit(req, 'update', hasil.guest.name, `${tandaAudit(hostDari(req))}Rollback snapshot "${req.params.name}" pada ${hasil.guest.name} (${hasil.guest.vmid})`);
    res.json({ success: true, data: { upid: hasil.upid } });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.deleteSnapshot = async (req, res) => {
  try {
    const hasil = await proxmox.deleteSnapshot(req.params.vmid, req.params.name, hostDari(req));
    audit(req, 'delete', hasil.guest.name, `${tandaAudit(hostDari(req))}Hapus snapshot "${req.params.name}" pada ${hasil.guest.name} (${hasil.guest.vmid})`);
    res.json({ success: true, data: { upid: hasil.upid } });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.createVzdump = async (req, res) => {
  try {
    const storageDipilih = String(req.body?.storage || '');
    const hasil = await proxmox.createVzdump(req.params.vmid, { storage: storageDipilih, notes: req.body?.notes }, hostDari(req));
    audit(req, 'create', hasil.guest.name, `${tandaAudit(hostDari(req))}Backup penuh ${hasil.guest.name} (${hasil.guest.vmid}) ke ${storageDipilih}`);
    res.json({ success: true, data: { upid: hasil.upid } });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.deleteBackupVolume = async (req, res) => {
  try {
    const volid = String(req.body?.volid || '');
    const hasil = await proxmox.deleteBackupVolume(volid, hostDari(req));
    audit(req, 'delete', 'backup', `${tandaAudit(hostDari(req))}Hapus berkas backup ${volid}`);
    res.json({ success: true, data: hasil });
  } catch (error) {
    gagalPve(res, error);
  }
};

exports.backupMysql = (req, res) => {
  try {
    backupSvc.startMysqlBackup();
    audit(req, 'create', 'mysql', 'Backup database MySQL dimulai');
    res.status(202).json({ success: true, data: { running: true } });
  } catch (error) {
    gagal(res, error, error.status || 500);
  }
};

/* ─────────────────────────── Deploy ─────────────────────────── */

const gagalDeploy = (res, error) => gagal(res, error, error.status || 502);

exports.deployStatus = async (req, res) => {
  try {
    res.json({ success: true, data: await deploySvc.getStatus() });
  } catch (error) {
    gagalDeploy(res, error);
  }
};

exports.deployFetch = async (req, res) => {
  try {
    res.json({ success: true, data: await deploySvc.fetchSemua() });
  } catch (error) {
    gagalDeploy(res, error);
  }
};

const labelRepo = (key) => DEPLOY_REPOS.find((r) => r.key === key)?.label || key;

exports.redeploy = async (req, res) => {
  try {
    const hasil = await deploySvc.picu(req.params.repo, { oleh: req.user.name });
    audit(req, 'update', req.params.repo, `Deploy ulang ${labelRepo(req.params.repo)}`);
    res.json({ success: true, data: hasil });
  } catch (error) {
    gagalDeploy(res, error);
  }
};

exports.deployRollback = async (req, res) => {
  try {
    const sha = String(req.body?.sha || '').trim();
    const hasil = await deploySvc.picu(req.params.repo, { rollbackTo: sha, oleh: req.user.name });
    audit(req, 'update', req.params.repo, `Rollback deploy ${labelRepo(req.params.repo)} ke ${sha.slice(0, 7)}`);
    res.json({ success: true, data: hasil });
  } catch (error) {
    gagalDeploy(res, error);
  }
};

/* ─────────────────── Jurnal, postur, notifikasi ─────────────────── */

exports.journal = async (req, res) => {
  try {
    res.json({ success: true, data: await journalSvc.getJournal({ hours: req.query.hours }) });
  } catch (error) {
    gagal(res, error);
  }
};

exports.posture = async (req, res) => {
  try {
    res.json({ success: true, data: await journalSvc.getPosture() });
  } catch (error) {
    gagal(res, error);
  }
};

const bentukPenerima = (u) => ({ id: Number(u.id), name: u.name, email: u.email, role: u.role, has_push: u._count.push_subscriptions > 0 });
const pilihPenerima = { id: true, name: true, email: true, role: true, _count: { select: { push_subscriptions: true } } };

exports.notificationRecipients = async (req, res) => {
  try {
    await store.getConfig({ segar: true });
    const ids = (store.getConfigSync().notifications?.push_users || []).map((i) => BigInt(i));
    const [superadmin, tambahan] = await Promise.all([
      prisma.users.findMany({ where: { is_active: true, role: 'superadmin' }, select: pilihPenerima, orderBy: { name: 'asc' } }),
      ids.length
        ? prisma.users.findMany({ where: { is_active: true, role: { not: 'superadmin' }, id: { in: ids } }, select: pilihPenerima, orderBy: { name: 'asc' } })
        : [],
    ]);
    res.json({
      success: true,
      data: {
        superadmin: superadmin.map((u) => { const { role, ...sisa } = bentukPenerima(u); return sisa; }),
        tambahan: tambahan.map(bentukPenerima),
      },
    });
  } catch (error) {
    gagal(res, error);
  }
};

exports.notificationUsers = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ success: true, data: [] });
    const daftar = await prisma.users.findMany({
      where: { is_active: true, role: { not: 'superadmin' }, OR: [{ name: { contains: q } }, { email: { contains: q } }] },
      select: pilihPenerima,
      take: 20,
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: daftar.map(bentukPenerima) });
  } catch (error) {
    gagal(res, error);
  }
};

exports.testNotification = async (req, res) => {
  try {
    const jenis = req.body?.jenis === 'laporan' ? 'laporan' : 'pesan';
    await store.getConfig({ segar: true });
    const isi = jenis === 'laporan'
      ? await notifySvc.susunLaporan()
      : { title: '🔔 Uji notifikasi server', body: 'Notifikasi push Manajemen Server DPMD berfungsi.' };
    const terkirim = await notifySvc.kirimPush(isi);
    if (!terkirim) return gagal(res, new Error('Belum ada penerima yang mengaktifkan push notification di perangkatnya'), 400);
    audit(req, 'read', 'notifikasi', `Uji notifikasi push (${jenis})`);
    res.json({ success: true, data: { terkirim } });
  } catch (error) {
    gagal(res, error);
  }
};

/* ───────────────────────────── SOC (insiden keamanan) ───────────────────────────── */

const soc = require('../services/soc.service');

const idSoc = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('ID insiden tidak valid'), { status: 400 });
  return id;
};
const gagalSoc = (res, error) => gagal(res, error, error.status || 500);

exports.socRingkasan = async (req, res) => {
  try {
    res.json({ success: true, data: await soc.ringkasan() });
  } catch (error) {
    gagalSoc(res, error);
  }
};

exports.socDaftar = async (req, res) => {
  try {
    const { status, severity, q, halaman } = req.query;
    res.json({ success: true, data: await soc.daftar({ status, severity, q: q ? String(q).slice(0, 100) : undefined, halaman }) });
  } catch (error) {
    gagalSoc(res, error);
  }
};

exports.socDetail = async (req, res) => {
  try {
    res.json({ success: true, data: await soc.detail(idSoc(req)) });
  } catch (error) {
    gagalSoc(res, error);
  }
};

exports.socUbahStatus = async (req, res) => {
  try {
    const id = idSoc(req);
    const { status, catatan } = req.body || {};
    const data = await soc.ubahStatus(id, status, catatan, req.user.name);
    audit(req, 'soc', data.insiden.kode, `Status insiden ${data.insiden.kode} diubah menjadi ${status}`, { status });
    res.json({ success: true, data });
  } catch (error) {
    gagalSoc(res, error);
  }
};

exports.socCatatan = async (req, res) => {
  try {
    const id = idSoc(req);
    const data = await soc.tambahCatatan(id, (req.body || {}).isi, req.user.name);
    audit(req, 'soc', data.insiden.kode, `Catatan ditambahkan pada insiden ${data.insiden.kode}`);
    res.json({ success: true, data });
  } catch (error) {
    gagalSoc(res, error);
  }
};

exports.socTindakan = async (req, res) => {
  try {
    const id = idSoc(req);
    const { aksi } = req.body || {};
    let { menit } = req.body || {};
    if (!['blokir_ip', 'buka_blokir'].includes(aksi)) return gagal(res, new Error('Aksi tidak valid'), 400);
    if (menit === undefined || menit === null || menit === '') menit = null;
    else {
      menit = Number(menit);
      if (!Number.isInteger(menit) || menit < 1 || menit > 43200) return gagal(res, new Error('Menit harus 1–43200 atau kosong (permanen)'), 400);
    }
    const data = await soc.tindakan(id, { aksi, menit }, req.user.name);
    audit(req, 'soc', data.insiden.kode, data.pesan);
    res.json({ success: true, data });
  } catch (error) {
    gagalSoc(res, error);
  }
};

exports.socAnalisis = async (req, res) => {
  try {
    const id = idSoc(req);
    const data = await soc.mintaAnalisis(id);
    audit(req, 'soc', `insiden ${id}`, `Analisis AI diminta untuk insiden ${id}`);
    res.json({ success: true, data });
  } catch (error) {
    gagalSoc(res, error);
  }
};

exports.socDokumentasi = async (req, res) => {
  try {
    res.json({ success: true, data: await soc.ambilDokumentasi(idSoc(req)) });
  } catch (error) {
    gagalSoc(res, error);
  }
};
