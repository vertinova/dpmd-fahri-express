/**
 * Keamanan Manajemen Server: deteksi serangan, skor ancaman per IP, blokir IP
 * (manual & otomatis), serta pemindaian log nginx/SSH.
 *
 * Alurnya:
 *   1. Middleware memeriksa tiap request (URL, User-Agent, sebagian body) dan
 *      tiap respons (401/403/404/429) lalu memanggil recordEvent().
 *   2. recordEvent() menambah skor IP dalam jendela waktu; bila melewati ambang
 *      dan auto-block aktif, IP diblokir sementara.
 *   3. Kejadian ditampung lalu ditulis ke server_security_events per 5 detik
 *      dalam satu INSERT supaya serangan ribuan request tidak ikut membanjiri
 *      database.
 *
 * Pemblokiran berlaku di tingkat aplikasi (API/Node). Aset statis frontend
 * dilayani nginx langsung, dan SSH di luar jangkauan aplikasi — untuk itu
 * halaman menampilkan perintah nginx/ufw yang bisa disalin.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const net = require('net');
const logger = require('../utils/logger');
const store = require('./serverStore.service');
const alerts = require('./serverAlerts.service');
const { selang, gabungTeks, saatBentrok, epochDetik } = require('../config/dialek');
const geo = require('./serverGeo.service');
const {
  IP_TEPERCAYA,
  EVENT_TYPES,
  SEVERITY_SCORE,
  DETECTION_RULES,
  BAD_USER_AGENTS,
  FLOOD_THRESHOLDS,
  SYSTEM_LOGS,
  HONEYPOT_PATTERN,
} = require('../config/serverManagement');

const IS_LINUX = process.platform === 'linux';

const antrean = [];
const skorIp = new Map(); // ip → [{ t, s }]
const banjir = new Map(); // ip → { unauth: [t], nf: [t], login: [t] }
const blokir = new Map(); // ip → { reason, expires_at, auto }
const hitunganTipe = []; // [{ t, type }] 1 jam terakhir untuk ringkasan langsung
let hitunganSnapshot = 0;
let started = false;

/* ─────────────────────────── Util IP ─────────────────────────── */

const bersihkanIp = (ip) => String(ip || '').replace(/^::ffff:/, '').trim();

const ipPrivat = (ip) => {
  const i = bersihkanIp(ip);
  if (!i) return true;
  if (i === '::1' || i.startsWith('127.')) return true;
  if (/^10\./.test(i) || /^192\.168\./.test(i) || /^172\.(1[6-9]|2\d|3[01])\./.test(i)) return true;
  // LAN server DPMD memakai 172.168.x.x (bukan RFC1918): CT & server lama di sana adalah internal.
  if (/^172\.168\./.test(i)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(i) || /^fe80:/i.test(i)) return true;
  return false;
};

const diWhitelist = (ip) => {
  // IP tepercaya bawaan selalu ikut — menghapus whitelist dari UI tidak boleh
  // mengunci kantor sendiri (lihat IP_TEPERCAYA di config/serverManagement.js).
  const daftar = [...IP_TEPERCAYA, ...(store.getConfigSync().security.whitelist || [])];
  const i = bersihkanIp(ip);
  return daftar.some((w) => {
    const pola = String(w).trim();
    if (!pola) return false;
    if (pola.endsWith('*')) return i.startsWith(pola.slice(0, -1));
    return pola === i;
  });
};

/* ─────────────────────────── Blokir ─────────────────────────── */

const muatBlokir = async () => {
  try {
    const baris = await store.query(
      'SELECT ip_address, reason, auto, expires_at FROM server_ip_blocklist WHERE expires_at IS NULL OR expires_at > NOW()',
    );
    blokir.clear();
    for (const b of baris) {
      blokir.set(b.ip_address, { reason: b.reason, auto: !!b.auto, expires_at: b.expires_at ? new Date(b.expires_at) : null });
    }
  } catch (error) {
    logger.warn(`[ServerSecurity] Gagal memuat blokir IP: ${error.message}`);
  }
};

const isBlocked = (ip) => {
  const i = bersihkanIp(ip);
  const b = blokir.get(i);
  if (!b) return null;
  if (b.expires_at && b.expires_at.getTime() < Date.now()) {
    blokir.delete(i);
    return null;
  }
  return b;
};

const blockIp = async ({ ip, reason, minutes = null, auto = false, by = null }) => {
  const i = bersihkanIp(ip);
  if (!net.isIP(i)) throw new Error('Alamat IP tidak valid');
  const expires = minutes ? new Date(Date.now() + minutes * 60000) : null;
  await store.execute(
    `INSERT INTO server_ip_blocklist (ip_address, reason, auto, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?)
     ${saatBentrok(['ip_address'], ['reason', 'auto', 'expires_at', 'created_by'])}, created_at = NOW()`,
    i, String(reason || '').slice(0, 500), !!auto, expires, by,
  );
  blokir.set(i, { reason, auto, expires_at: expires });
  return { ip: i, expires_at: expires };
};

const unblockIp = async (ip) => {
  const i = bersihkanIp(ip);
  await store.execute('DELETE FROM server_ip_blocklist WHERE ip_address = ?', i);
  blokir.delete(i);
  skorIp.delete(i);
};

const catatHitBlokir = (ip) => {
  store.execute('UPDATE server_ip_blocklist SET hits = hits + 1 WHERE ip_address = ?', bersihkanIp(ip)).catch(() => {});
};

const listBlocklist = async () => {
  const baris = await store.query(
    `SELECT id, ip_address, reason, auto, hits, expires_at, created_by, created_at,
            (expires_at IS NOT NULL AND expires_at <= NOW()) AS expired
       FROM server_ip_blocklist ORDER BY created_at DESC`,
  );
  return baris.map((b) => ({ ...b, auto: !!b.auto, expired: !!b.expired }));
};

/* ─────────────────────────── Kejadian ─────────────────────────── */

const skorSaatIni = (ip) => {
  const cfg = store.getConfigSync().security;
  const batas = Date.now() - cfg.auto_block_window_minutes * 60000;
  const daftar = (skorIp.get(ip) || []).filter((x) => x.t >= batas);
  skorIp.set(ip, daftar);
  return daftar.reduce((t, x) => t + x.s, 0);
};

const recordEvent = ({
  ip, type, severity, method = null, path = null, userAgent = null, userId = null, detail = null, source = 'app', blocked = false,
}) => {
  const i = bersihkanIp(ip) || 'unknown';
  const tingkat = severity || EVENT_TYPES[type]?.severity || 'low';

  antrean.push({
    ip: i,
    type,
    severity: tingkat,
    source,
    method: method ? String(method).slice(0, 10) : null,
    path: path ? String(path).slice(0, 500) : null,
    ua: userAgent ? String(userAgent).slice(0, 500) : null,
    userId: userId ? String(userId) : null,
    detail: detail ? String(detail).slice(0, 1000) : null,
    blocked: !!blocked,
    at: new Date(),
  });
  if (antrean.length > 5000) antrean.splice(0, antrean.length - 5000);

  hitunganTipe.push({ t: Date.now(), type, severity: tingkat });
  hitunganSnapshot += 1;

  // Honeypot memblokir sendiri; menghitungnya ke skor akan memicu blokir
  // otomatis kedua yang menimpa durasinya.
  if (['blocked_request', 'auto_blocked', 'geo_blocked', 'honeypot'].includes(type)) return;

  // Skor & blokir otomatis.
  const daftar = skorIp.get(i) || [];
  daftar.push({ t: Date.now(), s: SEVERITY_SCORE[tingkat] || 1 });
  skorIp.set(i, daftar);

  const cfg = store.getConfigSync().security;
  if (!cfg.auto_block || source !== 'app') return;
  if (ipPrivat(i) || diWhitelist(i) || isBlocked(i)) return;

  const skor = skorSaatIni(i);
  if (skor >= cfg.auto_block_score) {
    const alasan = `Otomatis: skor ancaman ${skor} dalam ${cfg.auto_block_window_minutes} menit (terakhir: ${EVENT_TYPES[type]?.label || type})`;
    blockIp({ ip: i, reason: alasan, minutes: cfg.auto_block_duration_minutes, auto: true, by: 'sistem' })
      .then(() => {
        recordEvent({ ip: i, type: 'auto_blocked', detail: alasan, source: 'app' });
        alerts.raise(`autoblock:${i}`, {
          level: 'warning',
          kategori: 'keamanan',
          title: 'IP diblokir otomatis',
          message: `${i} diblokir ${cfg.auto_block_duration_minutes} menit. ${alasan}`,
          sebab: alasan,
          dampak: 'Belum ada tanda serangan berhasil; permintaan berbahaya sudah ditolak.',
          mitigasi: `IP diblokir otomatis ${cfg.auto_block_duration_minutes} menit; permintaan ke API ditolak 403.`,
        });
        setTimeout(() => alerts.clear(`autoblock:${i}`), 15 * 60000).unref();
      })
      .catch((e) => logger.warn(`[ServerSecurity] Auto-block gagal: ${e.message}`));
  }
};

const flush = async () => {
  if (!antrean.length) return;
  const batch = antrean.splice(0, 500);
  try {
    const tanda = batch.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const nilai = batch.flatMap((e) => [
      e.ip, e.type, e.severity, e.source, e.method, e.path, e.ua, e.userId, e.detail, e.blocked, e.at,
    ]);
    await store.execute(
      `INSERT INTO server_security_events
        (ip_address, event_type, severity, source, method, path, user_agent, user_id, detail, blocked, created_at)
       VALUES ${tanda}`,
      ...nilai,
    );
  } catch (error) {
    logger.warn(`[ServerSecurity] Gagal menulis kejadian: ${error.message}`);
  }
};

/* ─────────────────────────── Deteksi ─────────────────────────── */

const decodeAman = (s) => {
  try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return String(s); }
};

/**
 * Periksa request. Mengembalikan daftar temuan { type, detail }.
 * `terautentikasi` = token valid → body tidak diperiksa (pegawai yang menyunting
 * berita berisi HTML atau SQL contoh tidak boleh dianggap penyerang).
 */
const inspect = ({ url, userAgent, body, terautentikasi }) => {
  const temuan = [];
  const target = decodeAman(decodeAman(url || ''));

  if (userAgent && BAD_USER_AGENTS.test(userAgent)) {
    temuan.push({ type: 'bad_bot', detail: `User-Agent: ${String(userAgent).slice(0, 120)}` });
  }

  let teksBody = null;
  if (!terautentikasi && body && typeof body === 'object' && Object.keys(body).length) {
    try { teksBody = JSON.stringify(body).slice(0, 8000); } catch { teksBody = null; }
  }

  for (const aturan of DETECTION_RULES) {
    const m = target.match(aturan.pattern);
    if (m) {
      temuan.push({ type: aturan.type, detail: `URL cocok pola: "${m[0].slice(0, 80)}"` });
      continue;
    }
    if (aturan.body && teksBody) {
      const mb = teksBody.match(aturan.pattern);
      if (mb) temuan.push({ type: aturan.type, detail: `Body cocok pola: "${mb[0].slice(0, 80)}"` });
    }
  }
  return temuan;
};

const dorong = (arr, t) => {
  arr.push(t);
  const batas = t - FLOOD_THRESHOLDS.window_ms;
  while (arr.length && arr[0] < batas) arr.shift();
  return arr.length;
};

/** Dipanggil setelah respons selesai untuk mendeteksi banjir 401/403/404. */
const onResponse = ({ ip, status, method, path, userAgent }) => {
  if (status !== 401 && status !== 403 && status !== 404 && status !== 429) return;
  const i = bersihkanIp(ip);
  const now = Date.now();
  const b = banjir.get(i) || { unauth: [], nf: [], login: [], flagged: {} };
  banjir.set(i, b);

  const tandai = (kunci, type, detail) => {
    // Satu kejadian banjir per IP per jendela, bukan satu per request.
    if (b.flagged[kunci] && now - b.flagged[kunci] < FLOOD_THRESHOLDS.window_ms) return;
    b.flagged[kunci] = now;
    recordEvent({ ip: i, type, method, path, userAgent, detail });
  };

  if (status === 429) {
    tandai('rl', 'rate_limit', 'Melewati batas jumlah request API');
  } else if (status === 404) {
    const n = dorong(b.nf, now);
    if (n >= FLOOD_THRESHOLDS.not_found) tandai('nf', 'not_found_flood', `${n} request 404 dalam 5 menit`);
  } else {
    const n = dorong(b.unauth, now);
    if (n >= FLOOD_THRESHOLDS.unauthorized) tandai('ua', 'auth_flood', `${n} request ditolak (401/403) dalam 5 menit`);
  }
};

/** Dipanggil dari controller login saat email/sandi salah. */
const onLoginFailed = ({ ip, email, userAgent, alasan }) => {
  const i = bersihkanIp(ip);
  const b = banjir.get(i) || { unauth: [], nf: [], login: [], flagged: {} };
  banjir.set(i, b);
  const n = dorong(b.login, Date.now());
  recordEvent({
    ip: i, type: 'login_failed', method: 'POST', path: '/api/auth/login', userAgent,
    detail: `Email: ${String(email || '-').slice(0, 120)} (${alasan})`,
  });
  if (n >= FLOOD_THRESHOLDS.login_failed && (!b.flagged.bf || Date.now() - b.flagged.bf > FLOOD_THRESHOLDS.window_ms)) {
    b.flagged.bf = Date.now();
    recordEvent({
      ip: i, type: 'brute_force', method: 'POST', path: '/api/auth/login', userAgent,
      detail: `${n} login gagal dalam 5 menit, terakhir untuk ${String(email || '-').slice(0, 120)}`,
    });
  }
};

/* ─────────────────────── Pemindaian log sistem ─────────────────────── */

const offsetLog = new Map();
const MAX_BACA = 4 * 1024 * 1024;

const bacaTambahan = async (berkas) => {
  let st;
  try { st = await fsp.stat(berkas); } catch { return null; }
  let mulai = offsetLog.has(berkas) ? offsetLog.get(berkas) : Math.max(0, st.size - 512 * 1024);
  if (st.size < mulai) mulai = 0; // log dirotasi
  if (st.size - mulai > MAX_BACA) mulai = st.size - MAX_BACA;
  offsetLog.set(berkas, st.size);
  if (st.size === mulai) return '';
  const fh = await fsp.open(berkas, 'r');
  try {
    const buf = Buffer.alloc(st.size - mulai);
    await fh.read(buf, 0, buf.length, mulai);
    return buf.toString('utf8');
  } finally {
    await fh.close();
  }
};

// Format "combined" nginx: IP - - [waktu] "METHOD PATH HTTP/x" status bytes "ref" "UA"
const POLA_NGINX = /^(\S+) \S+ \S+ \[[^\]]+\] "(\S+) (\S+)[^"]*" (\d{3}) \S+ "[^"]*" "([^"]*)"/;

const pindaiNginx = async () => {
  const isi = await bacaTambahan(SYSTEM_LOGS.nginx_access);
  if (!isi) return;
  const perIp = new Map();
  for (const baris of isi.split('\n')) {
    const m = baris.match(POLA_NGINX);
    if (!m) continue;
    const [, ip, method, url, , ua] = m;
    // Request /api dan /socket.io diteruskan ke Node dan sudah diperiksa di sana.
    if (url.startsWith('/api/') || url.startsWith('/socket.io')) continue;
    if (cekHoneypot({ ip, method, path: url, userAgent: ua, source: 'nginx' })) continue;
    const agg = perIp.get(ip) || { total: 0, temuan: new Map(), contoh: null, ua };
    agg.total += 1;
    for (const t of inspect({ url, userAgent: ua })) {
      agg.temuan.set(t.type, (agg.temuan.get(t.type) || 0) + 1);
      if (!agg.contoh) agg.contoh = `${method} ${url.slice(0, 200)}`;
    }
    perIp.set(ip, agg);
  }
  for (const [ip, agg] of perIp) {
    for (const [type, n] of agg.temuan) {
      recordEvent({
        ip, type: type === 'bad_bot' ? 'bad_bot' : 'nginx_attack', severity: EVENT_TYPES[type]?.severity,
        source: 'nginx', path: agg.contoh, userAgent: agg.ua,
        detail: `${EVENT_TYPES[type]?.label || type}: ${n} request di log nginx`,
      });
    }
    // Nginx di sini berada di belakang proxy lain tanpa modul real_ip, jadi
    // IP privat = alamat proxy yang membawa trafik SEMUA pengguna. Menghitung
    // banjir untuknya hanya menghasilkan alarm palsu setiap menit.
    if (agg.total >= 1500 && !ipPrivat(ip)) {
      recordEvent({ ip, type: 'rate_limit', source: 'nginx', userAgent: agg.ua, detail: `${agg.total} request ke nginx dalam 1 menit` });
    }
  }
};

const pindaiSsh = async () => {
  const isi = await bacaTambahan(SYSTEM_LOGS.auth);
  if (!isi) return;
  const perIp = new Map();
  const pola = /(Failed password for (?:invalid user )?(\S+)|Invalid user (\S+)) from (\S+)/;
  for (const baris of isi.split('\n')) {
    const m = baris.match(pola);
    if (!m) continue;
    const ip = m[4];
    const user = m[2] || m[3];
    const agg = perIp.get(ip) || { n: 0, users: new Set() };
    agg.n += 1;
    agg.users.add(user);
    perIp.set(ip, agg);
  }
  for (const [ip, agg] of perIp) {
    recordEvent({
      ip, type: 'ssh_failed', severity: agg.n >= 10 ? 'high' : 'medium', source: 'ssh',
      detail: `${agg.n} percobaan SSH gagal, user: ${[...agg.users].slice(0, 8).join(', ')}`,
    });
  }
  if (perIp.size) {
    const total = [...perIp.values()].reduce((t, a) => t + a.n, 0);
    if (total >= 50) {
      alerts.raise('ssh_bruteforce', {
        level: 'warning', kategori: 'keamanan', title: 'Brute force SSH',
        message: `${total} percobaan login SSH gagal dari ${perIp.size} IP dalam 1 menit terakhir. Pertimbangkan fail2ban/ufw.`,
        sebab: 'Banyak percobaan login SSH gagal — indikasi penebakan sandi server.',
        dampak: 'Bila sandi server lemah, server bisa diambil alih.',
        mitigasi: 'Belum ada mitigasi otomatis: SSH di luar jangkauan aplikasi. Pasang fail2ban/ufw dan login dengan kunci (perintah di Pengaturan).',
      });
    } else {
      alerts.clear('ssh_bruteforce');
    }
  }
};

const pindaiLogSistem = async () => {
  if (!IS_LINUX || !store.getConfigSync().security.scan_system_logs) return;
  try { await pindaiNginx(); } catch (e) { logger.debug?.(`[ServerSecurity] nginx: ${e.message}`); }
  try { await pindaiSsh(); } catch (e) { logger.debug?.(`[ServerSecurity] ssh: ${e.message}`); }
};

const statusLogSistem = () => Object.entries(SYSTEM_LOGS).map(([key, berkas]) => {
  let terbaca = false;
  try { fs.accessSync(berkas, fs.constants.R_OK); terbaca = true; } catch { /* tidak ada/izin */ }
  return { key, path: berkas, readable: terbaca };
});

/* ─────────────────────────── Ringkasan ─────────────────────────── */

const RENTANG = { '1h': 1, '24h': 24, '7d': 168, '30d': 720 };

const getSummary = async (rentang = '24h') => {
  await flush();
  const jam = RENTANG[rentang] || 24;
  const bucket = jam <= 24 ? 3600 : 86400;
  const where = `created_at >= NOW() - ${selang(jam, 'HOUR')}`;

  const [perTipe, perSeverity, perSumber, timeline, topIp, topPath, total] = await Promise.all([
    store.query(`SELECT event_type, COUNT(*) AS n, COUNT(DISTINCT ip_address) AS ips FROM server_security_events WHERE ${where} GROUP BY event_type ORDER BY n DESC`),
    store.query(`SELECT severity, COUNT(*) AS n FROM server_security_events WHERE ${where} GROUP BY severity`),
    store.query(`SELECT source, COUNT(*) AS n FROM server_security_events WHERE ${where} GROUP BY source`),
    store.query(
      `SELECT FLOOR(${epochDetik('created_at')} / ?) * ? * 1000 AS t,
              SUM(CASE WHEN severity = 'critical' THEN 1 ELSE 0 END) AS critical, SUM(CASE WHEN severity = 'high' THEN 1 ELSE 0 END) AS high,
              SUM(CASE WHEN severity = 'medium' THEN 1 ELSE 0 END) AS medium, SUM(CASE WHEN severity = 'low' THEN 1 ELSE 0 END) AS low
         FROM server_security_events WHERE ${where} GROUP BY t ORDER BY t`,
      bucket, bucket,
    ),
    store.query(
      `SELECT ip_address, COUNT(*) AS n, MAX(created_at) AS last_seen, MIN(created_at) AS first_seen,
              SUM(CASE WHEN severity IN ('critical','high') THEN 1 ELSE 0 END) AS serius,
              ${gabungTeks('event_type', { distinct: true, urut: 'event_type' })} AS types,
              ${gabungTeks('source', { distinct: true, urut: 'source' })} AS sources
         FROM server_security_events WHERE ${where} AND event_type NOT IN ('blocked_request')
        GROUP BY ip_address ORDER BY serius DESC, n DESC LIMIT 20`,
    ),
    store.query(
      `SELECT path, COUNT(*) AS n FROM server_security_events
        WHERE ${where} AND path IS NOT NULL AND event_type NOT IN ('login_failed','blocked_request')
        GROUP BY path ORDER BY n DESC LIMIT 15`,
    ),
    store.query(`SELECT COUNT(*) AS n, COUNT(DISTINCT ip_address) AS ips FROM server_security_events WHERE ${where}`),
  ]);

  const sev = Object.fromEntries(perSeverity.map((r) => [r.severity, r.n]));
  const jamIni = hitunganTipe.filter((x) => x.t >= Date.now() - 3600000);
  const seriusJamIni = jamIni.filter((x) => x.severity === 'critical' || x.severity === 'high').length;
  let level = 'aman';
  if (seriusJamIni >= 20 || jamIni.length >= 300) level = 'kritis';
  else if (seriusJamIni >= 5 || jamIni.length >= 80) level = 'tinggi';
  else if (jamIni.length >= 10) level = 'waspada';

  return {
    range: rentang,
    threat_level: level,
    total: total[0]?.n || 0,
    unique_ips: total[0]?.ips || 0,
    last_hour: jamIni.length,
    by_severity: { critical: sev.critical || 0, high: sev.high || 0, medium: sev.medium || 0, low: sev.low || 0 },
    by_source: Object.fromEntries(perSumber.map((r) => [r.source, r.n])),
    by_type: perTipe.map((r) => ({ ...r, ...EVENT_TYPES[r.event_type] })),
    timeline,
    top_ips: topIp.map((r) => ({
      ...r,
      types: r.types ? r.types.split(',') : [],
      sources: r.sources ? r.sources.split(',') : [],
      blocked: !!isBlocked(r.ip_address),
      private: ipPrivat(r.ip_address),
      score: skorSaatIni(bersihkanIp(r.ip_address)),
    })),
    top_paths: topPath,
    blocked_count: blokir.size,
    event_types: EVENT_TYPES,
    system_logs: statusLogSistem(),
  };
};

/* ─────────────────────────── Honeypot ─────────────────────────── */

/**
 * IP anonim yang meminta jalur jebakan langsung diblokir. Mengembalikan true
 * bila request ini memicu honeypot (pemanggil boleh langsung menolaknya).
 */
const cekHoneypot = ({ ip, method = null, path, userAgent = null, source = 'app', terautentikasi = null }) => {
  const cfg = store.getConfigSync().security;
  if (!cfg.honeypot || !path) return false;
  const target = decodeAman(decodeAman(path));
  const m = target.match(HONEYPOT_PATTERN);
  if (!m) return false;
  const i = bersihkanIp(ip);
  if (ipPrivat(i) || diWhitelist(i)) return false;
  // Token baru diperiksa setelah pola cocok — jwt.verify tidak perlu jalan
  // untuk setiap request biasa.
  if (typeof terautentikasi === 'function' && terautentikasi()) return false;
  if (isBlocked(i)) return true;
  const menit = Math.max(1, Number(cfg.honeypot_block_minutes) || 1440);
  const alasan = `Honeypot: meminta ${m[0].slice(0, 60)}`;
  recordEvent({ ip: i, type: 'honeypot', method, path, userAgent, source, detail: alasan, blocked: true });
  blockIp({ ip: i, reason: alasan, minutes: menit, auto: true, by: 'honeypot' })
    .then(() => {
      alerts.raise(`honeypot:${i}`, {
        level: 'warning',
        kategori: 'keamanan',
        title: 'Pemindai terjebak honeypot',
        message: `${i} meminta ${m[0].slice(0, 60)} — alamat jebakan.`,
        sebab: 'Alamat itu tidak ada di aplikasi DPMD; hanya pemindai otomatis yang memintanya untuk mencari berkas rahasia.',
        dampak: 'Tidak ada data yang bocor — permintaan dijawab 404.',
        mitigasi: `IP diblokir otomatis ${menit} menit; permintaan berikutnya ke API ditolak 403.`,
      });
      setTimeout(() => alerts.clear(`honeypot:${i}`), 15 * 60000).unref();
    })
    .catch((e) => logger.warn(`[ServerSecurity] Honeypot gagal memblokir: ${e.message}`));
  return true;
};

/* ─────────────────────── Peta ancaman (globe) ─────────────────────── */

// Kejadian paling banyak yang dikirim untuk animasi replay. Di atas itu
// disampel merata (kritis selalu ikut); rekap angkanya tetap dari seluruh data.
const MAKS_REPLAY = 8000;
const SETAHUN_MS = 366 * 24 * 3600 * 1000;

/**
 * Rentang replay: `dari`/`sampai` (ISO, maks 1 tahun) atau preset `range`.
 * Mengembalikan { awal, akhir } dalam ms epoch; galat berstatus 400 bila tidak sah.
 */
const rentangReplay = ({ range = '24h', dari, sampai } = {}, kini = Date.now()) => {
  if (!dari && !sampai) return { awal: kini - (RENTANG[range] || 24) * 3600 * 1000, akhir: kini };
  const tolak = (pesan) => Object.assign(new Error(pesan), { status: 400 });
  const awal = Date.parse(dari);
  const akhir = sampai ? Math.min(Date.parse(sampai), kini) : kini;
  if (!Number.isFinite(awal) || !Number.isFinite(akhir)) throw tolak('Tanggal rentang replay tidak sah.');
  if (awal >= akhir) throw tolak('Awal rentang harus sebelum akhirnya (dan tidak di masa depan).');
  if (akhir - awal > SETAHUN_MS) throw tolak('Rentang replay paling panjang satu tahun.');
  return { awal, akhir };
};

/**
 * Kejadian ber-lokasi berurutan waktu untuk replay di globe, plus rekap
 * forensik seluruh kejadian pada rentang itu. Lokasi diambil dari tabel cache
 * geo, jadi hanya IP yang sudah pernah dicari yang ikut animasi; rekap
 * menghitung semuanya.
 */
const getTimeline = async (opsi = {}) => {
  await flush();
  const kini = Date.now();
  const { awal, akhir } = rentangReplay(opsi, kini);
  // Batas dinyatakan relatif terhadap NOW() database, seperti kueri lain di
  // berkas ini, supaya tidak terjebak beda zona waktu kolom created_at.
  const p = [(kini - awal) / 1000, (kini - akhir) / 1000];
  const where = `e.created_at >= NOW() - make_interval(secs => ?::float8)
           AND e.created_at <= NOW() - make_interval(secs => ?::float8)
           AND e.event_type NOT IN ('blocked_request', 'geo_blocked')`;

  const [[r], jenis, [sejak]] = await Promise.all([
    store.query(
      `SELECT COUNT(*)::int AS n, COUNT(DISTINCT e.ip_address)::int AS ip,
              COUNT(*) FILTER (WHERE e.severity = 'critical')::int AS critical,
              COUNT(*) FILTER (WHERE e.severity = 'high')::int AS high,
              COUNT(*) FILTER (WHERE e.severity = 'medium')::int AS medium,
              COUNT(*) FILTER (WHERE e.severity NOT IN ('critical', 'high', 'medium'))::int AS low
         FROM server_security_events e WHERE ${where}`,
      ...p,
    ),
    store.query(
      `SELECT e.event_type AS type, COUNT(*)::int AS n FROM server_security_events e
        WHERE ${where} GROUP BY e.event_type ORDER BY n DESC LIMIT 6`,
      ...p,
    ),
    store.query('SELECT MIN(created_at) AS t FROM server_security_events'),
  ]);

  let negara = [];
  let baris = [];
  let berlokasi = 0;
  let langkah = 1;
  try {
    negara = await store.query(
      `SELECT COALESCE(g.country_code, '??') AS cc, COUNT(*)::int AS n, COUNT(DISTINCT e.ip_address)::int AS ip
         FROM server_security_events e LEFT JOIN server_ip_geo g ON g.ip_address = e.ip_address
        WHERE ${where} GROUP BY 1 ORDER BY n DESC LIMIT 8`,
      ...p,
    );
    const geoWhere = `${where} AND g.lat IS NOT NULL`;
    [{ n: berlokasi }] = await store.query(
      `SELECT COUNT(*)::int AS n FROM server_security_events e
         JOIN server_ip_geo g ON g.ip_address = e.ip_address WHERE ${geoWhere}`,
      ...p,
    );
    langkah = Math.max(1, Math.ceil(berlokasi / MAKS_REPLAY));
    baris = await store.query(
      `SELECT id, t, ip, sev, type, lat, lon, cc FROM (
         SELECT e.id, e.created_at AS t, e.ip_address AS ip, e.severity AS sev, e.event_type AS type,
                g.lat, g.lon, g.country_code AS cc, ROW_NUMBER() OVER (ORDER BY e.id) AS rn
           FROM server_security_events e
           JOIN server_ip_geo g ON g.ip_address = e.ip_address
          WHERE ${geoWhere}) x
        WHERE (rn - 1) % ${langkah} = 0 OR sev = 'critical'
        ORDER BY id`,
      ...p,
    );
  } catch (error) {
    // Tabel geo belum ada (belum pernah ada lookup) → replay kosong.
    if (!/server_ip_geo/.test(error.message)) throw error;
  }

  return {
    range: opsi.dari || opsi.sampai ? 'kustom' : opsi.range || '24h',
    dari: new Date(awal).toISOString(),
    sampai: new Date(akhir).toISOString(),
    events: baris.map((b) => ({
      id: b.id, t: new Date(b.t).getTime(), ip: b.ip, sev: b.sev, type: b.type, lat: Number(b.lat), lon: Number(b.lon), cc: b.cc,
    })),
    rekap: { ...r, berlokasi, negara, jenis: jenis.map((j) => ({ ...j, label: EVENT_TYPES[j.type]?.label || j.type })) },
    sampel: langkah > 1 ? { total: berlokasi, diambil: baris.length } : null,
    tersedia_sejak: sejak?.t ? new Date(sejak.t).toISOString() : null,
    retensi_hari: Math.round(Number(store.getConfigSync().security.retention_days) || 30),
  };
};

/** Negara yang sedang diblokir untuk IP ini (kode ISO), atau null. */
const negaraDiblokir = (ip) => {
  const daftar = store.getConfigSync().security.blocked_countries || [];
  if (!daftar.length) return null;
  const i = bersihkanIp(ip);
  if (ipPrivat(i) || diWhitelist(i)) return null;
  const g = geo.dariCache(i);
  if (!g) {
    geo.antre(i);
    return null;
  }
  return g.cc && daftar.includes(g.cc) ? g.cc : null;
};

/**
 * Titik-titik untuk globe: IP penyerang (kejadian keamanan) beserta lokasinya,
 * ringkasan per negara, dan IP pengunjung teratas dari statistik trafik.
 */
const getGeoMap = async ({ range = '24h', visitors = [] } = {}) => {
  await flush();
  const jam = RENTANG[range] || 24;
  const baris = await store.query(
    `SELECT ip_address, COUNT(*) AS n, MAX(created_at) AS last_seen,
            SUM(CASE WHEN severity = 'critical' THEN 1 ELSE 0 END) AS critical, SUM(CASE WHEN severity = 'high' THEN 1 ELSE 0 END) AS high,
            ${gabungTeks('event_type', { distinct: true, urut: 'event_type' })} AS types,
            ${gabungTeks('source', { distinct: true, urut: 'source' })} AS sources
       FROM server_security_events
      WHERE created_at >= NOW() - ${selang(jam, 'HOUR')} AND event_type <> 'blocked_request'
      GROUP BY ip_address ORDER BY (SUM(CASE WHEN severity IN ('critical','high') THEN 1 ELSE 0 END) * 10 + COUNT(*)) DESC LIMIT 400`,
  );
  const ipPengunjung = visitors.map((v) => bersihkanIp(v.ip)).filter((i) => !ipPrivat(i));
  const lokasi = await geo.resolveMany([...baris.map((b) => bersihkanIp(b.ip_address)), ...ipPengunjung]);

  const blokNegara = store.getConfigSync().security.blocked_countries || [];
  const negara = new Map();
  let tanpaLokasi = 0;
  const attackers = [];
  for (const b of baris) {
    const ip = bersihkanIp(b.ip_address);
    const g = lokasi[ip] || null;
    const serius = (b.critical || 0) + (b.high || 0);
    const item = {
      ip,
      n: b.n,
      critical: b.critical || 0,
      high: b.high || 0,
      severity: b.critical ? 'critical' : b.high ? 'high' : 'medium',
      types: b.types ? b.types.split(',') : [],
      sources: b.sources ? b.sources.split(',') : [],
      last_seen: b.last_seen,
      blocked: !!isBlocked(ip),
      private: ipPrivat(ip),
      score: skorSaatIni(ip),
      geo: g && g.lat !== null ? g : null,
      negara_diblokir: !!(g?.cc && blokNegara.includes(g.cc)),
    };
    if (!item.geo) tanpaLokasi += 1;
    attackers.push(item);
    const kode = g?.cc || (item.private ? 'LAN' : '??');
    const n = negara.get(kode) || { cc: kode, country: g?.country || (item.private ? 'Jaringan internal' : 'Belum diketahui'), events: 0, ips: 0, serius: 0, blocked_ips: 0, diblokir: blokNegara.includes(kode) };
    n.events += b.n;
    n.ips += 1;
    n.serius += serius;
    if (item.blocked) n.blocked_ips += 1;
    negara.set(kode, n);
  }

  const visitorsGeo = visitors
    .map((v) => ({ ip: bersihkanIp(v.ip), count: v.count, errors: v.errors, last: v.last, geo: lokasi[bersihkanIp(v.ip)] || null }))
    .filter((v) => v.geo && v.geo.lat !== null);

  return {
    range,
    attackers,
    countries: [...negara.values()].sort((a, b) => b.serius - a.serius || b.events - a.events),
    visitors: visitorsGeo,
    unresolved: tanpaLokasi,
    blocked_countries: store.getConfigSync().security.blocked_countries || [],
    geo: geo.status(),
  };
};

const listEvents = async ({ page = 1, limit = 50, type, severity, ip, source, q, range = '7d', since_id: sejakId }) => {
  await flush();
  const syarat = [`created_at >= NOW() - ${selang(RENTANG[range] || 168, 'HOUR')}`];
  const nilai = [];
  if (sejakId && Number(sejakId) > 0) { syarat.push('id > ?'); nilai.push(Number(sejakId)); }
  if (type) { syarat.push('event_type = ?'); nilai.push(type); }
  if (severity) { syarat.push('severity = ?'); nilai.push(severity); }
  if (source) { syarat.push('source = ?'); nilai.push(source); }
  if (ip) { syarat.push('ip_address = ?'); nilai.push(ip); }
  if (q) { syarat.push('(path LIKE ? OR detail LIKE ? OR user_agent LIKE ?)'); nilai.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const where = syarat.join(' AND ');
  const lim = Math.min(200, Math.max(1, Number(limit) || 50));
  const off = (Math.max(1, Number(page) || 1) - 1) * lim;
  const [data, jumlah] = await Promise.all([
    store.query(`SELECT * FROM server_security_events WHERE ${where} ORDER BY id DESC LIMIT ${lim} OFFSET ${off}`, ...nilai),
    store.query(`SELECT COUNT(*) AS n FROM server_security_events WHERE ${where}`, ...nilai),
  ]);
  return {
    data: data.map((e) => ({ ...e, label: EVENT_TYPES[e.event_type]?.label || e.event_type, blocked: !!e.blocked })),
    total: jumlah[0]?.n || 0,
    page: Number(page) || 1,
    limit: lim,
  };
};

const bersihkanLama = async () => {
  try {
    const hari = Math.round(Math.max(1, Number(store.getConfigSync().security.retention_days) || 30));
    await store.execute(`DELETE FROM server_security_events WHERE created_at < NOW() - ${selang(hari, 'DAY')}`);
    await store.execute(`DELETE FROM server_ip_blocklist WHERE auto = TRUE AND expires_at IS NOT NULL AND expires_at < NOW() - ${selang(7, 'DAY')}`);
  } catch { /* tabel belum siap */ }
};

const hapusSemuaKejadian = async () => {
  await store.execute('TRUNCATE TABLE server_security_events');
  hitunganTipe.length = 0;
};

const start = () => {
  if (started) return;
  started = true;
  store.getConfig().catch(() => {});
  muatBlokir();
  setInterval(() => flush(), 5000).unref();
  setInterval(() => muatBlokir(), 60 * 1000).unref();
  setInterval(() => pindaiLogSistem(), 60 * 1000).unref();
  setInterval(() => bersihkanLama(), 6 * 60 * 60 * 1000).unref();
  setInterval(() => {
    const batas = Date.now() - 3600000;
    while (hitunganTipe.length && hitunganTipe[0].t < batas) hitunganTipe.shift();
    // Pangkas pelacak IP yang sudah diam supaya memori tidak tumbuh terus.
    for (const [ip, b] of banjir) {
      if (!b.unauth.length && !b.nf.length && !b.login.length) banjir.delete(ip);
    }
    for (const ip of skorIp.keys()) skorSaatIni(ip) || skorIp.delete(ip);
  }, 5 * 60 * 1000).unref();
  setTimeout(() => { bersihkanLama(); pindaiLogSistem(); }, 15000).unref();
};

module.exports = {
  start,
  inspect,
  recordEvent,
  onResponse,
  onLoginFailed,
  isBlocked,
  catatHitBlokir,
  blockIp,
  unblockIp,
  listBlocklist,
  getSummary,
  listEvents,
  getGeoMap,
  getTimeline,
  rentangReplay,
  negaraDiblokir,
  cekHoneypot,
  hapusSemuaKejadian,
  ipPrivat,
  diWhitelist,
  bersihkanIp,
  skorIp: (ip) => skorSaatIni(bersihkanIp(ip)),
  ambilHitunganSnapshot: () => { const n = hitunganSnapshot; hitunganSnapshot = 0; return n; },
};
