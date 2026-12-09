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
const socAturan = require('./socAturan');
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
const blokirCidr = []; // [{ kunci, versi, basis, prefix, reason, auto, expires_at }] blokir subnet
const hitunganTipe = []; // [{ t, type }] 1 jam terakhir untuk ringkasan langsung
const hitunganAturan = new Map(); // `${id aturan}|${kunci cakupan}` → [cap waktu]
// shortcut: blokir negara sementara hilang saat proses restart, pindahkan ke DB bila perlu bertahan
const blokNegaraSementara = new Map(); // cc → expires_at (ms)
const riwayatAturan = []; // 50 tindakan aturan terakhir
const NEGARA_TERLINDUNG = ['ID'];
const MAKS_KUNCI_ATURAN = 20000;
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

/* ─────────── CIDR ─────────── */

// IP → { versi, nilai: BigInt } atau null. IPv6 mendukung singkatan "::" dan akhiran IPv4.
const ipKeBigInt = (ip) => {
  const t = String(ip || '').trim();
  if (net.isIPv4(t)) return { versi: 4, nilai: t.split('.').reduce((a, o) => (a << 8n) | BigInt(o), 0n) };
  if (!net.isIPv6(t)) return null;
  let teks = t.split('%')[0];
  const m = teks.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const v4 = ipKeBigInt(m[2]).nilai;
    teks = `${m[1]}${((v4 >> 16n) & 0xffffn).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const [kiri, kanan] = teks.split('::');
  const a = kiri ? kiri.split(':') : [];
  const b = kanan !== undefined && kanan ? kanan.split(':') : [];
  const isi = kanan === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  return { versi: 6, nilai: isi.reduce((x, h) => (x << 16n) | BigInt(`0x${h}`), 0n) };
};

const bigIntKeIp = (nilai, versi) => {
  if (versi === 4) return [24n, 16n, 8n, 0n].map((g) => ((nilai >> g) & 0xffn).toString()).join('.');
  return Array.from({ length: 8 }, (_, k) => ((nilai >> BigInt((7 - k) * 16)) & 0xffffn).toString(16)).join(':');
};

/** "1.2.3.77/24" → { versi, basis (BigInt jaringan), prefix, teks "1.2.3.0/24" }; null bila tidak valid. */
const parseCidr = (s) => {
  const [alamat, pfx, sisa] = String(s ?? '').trim().split('/');
  if (sisa !== undefined || !/^\d{1,3}$/.test(pfx || '')) return null;
  const ip = ipKeBigInt(alamat);
  if (!ip) return null;
  const prefix = Number(pfx);
  const bit = ip.versi === 4 ? 32 : 128;
  if (prefix > bit || prefix < (ip.versi === 4 ? 16 : 48)) return null;
  const basis = (ip.nilai >> BigInt(bit - prefix)) << BigInt(bit - prefix);
  return { versi: ip.versi, basis, prefix, teks: `${bigIntKeIp(basis, ip.versi)}/${prefix}` };
};

/** Apakah `ip` berada di dalam `cidr` (teks atau hasil parseCidr). */
const cidrMemuat = (cidr, ip) => {
  const c = typeof cidr === 'string' ? parseCidr(cidr) : cidr;
  const a = ipKeBigInt(bersihkanIp(ip));
  if (!c || !a || a.versi !== c.versi) return false;
  const geser = BigInt((c.versi === 4 ? 32 : 128) - c.prefix);
  return (a.nilai >> geser) << geser === c.basis;
};

// Alasan subnet tidak boleh diblokir (mengunci kantor/jaringan internal), atau null bila aman.
const alasanSubnetTerlarang = (c) => {
  const bit = c.versi === 4 ? 32 : 128;
  const siaran = c.basis | ((1n << BigInt(bit - c.prefix)) - 1n);
  const jaringanTeks = bigIntKeIp(c.basis, c.versi);
  if (ipPrivat(jaringanTeks) || ipPrivat(bigIntKeIp(siaran, c.versi))) return 'Subnet mencakup alamat jaringan internal/privat';
  const octet = c.versi === 4 ? jaringanTeks.split('.').slice(0, c.prefix >= 24 ? 3 : 2).join('.') + '.' : null;
  const daftar = [...IP_TEPERCAYA, ...(store.getConfigSync().security.whitelist || [])];
  for (const w of daftar) {
    const pola = String(w).trim();
    if (!pola) continue;
    if (pola.endsWith('*')) {
      const p = pola.slice(0, -1).toLowerCase();
      // Konservatif: tolak bila ragu apakah pola whitelist beririsan dengan subnet.
      if (jaringanTeks.startsWith(p) || (octet && p.startsWith(octet))) return `Subnet beririsan dengan whitelist "${pola}"`;
    } else if (cidrMemuat(c, pola)) {
      return `Subnet memuat IP tepercaya/whitelist ${pola}`;
    }
  }
  return null;
};

/* ─────────────────────────── Blokir ─────────────────────────── */

const muatBlokir = async () => {
  try {
    const baris = await store.query(
      'SELECT ip_address, reason, auto, expires_at FROM server_ip_blocklist WHERE expires_at IS NULL OR expires_at > NOW()',
    );
    blokir.clear();
    blokirCidr.length = 0;
    for (const b of baris) {
      const data = { reason: b.reason, auto: !!b.auto, expires_at: b.expires_at ? new Date(b.expires_at) : null };
      if (String(b.ip_address).includes('/')) {
        const c = parseCidr(b.ip_address);
        if (c) blokirCidr.push({ ...c, kunci: c.teks, ...data });
      } else {
        blokir.set(b.ip_address, data);
      }
    }
  } catch (error) {
    logger.warn(`[ServerSecurity] Gagal memuat blokir IP: ${error.message}`);
  }
};

const kedaluwarsa = (b, kini = Date.now()) => !!(b.expires_at && b.expires_at.getTime() < kini);

const isBlocked = (ip) => {
  const i = bersihkanIp(ip);
  const b = blokir.get(i);
  if (b) {
    if (kedaluwarsa(b)) {
      blokir.delete(i);
    } else {
      return { ...b, kunci: i };
    }
  }
  if (!blokirCidr.length) return null;
  const kini = Date.now();
  for (let k = blokirCidr.length - 1; k >= 0; k -= 1) if (kedaluwarsa(blokirCidr[k], kini)) blokirCidr.splice(k, 1);
  const e = blokirCidr.find((c) => cidrMemuat(c, i));
  return e ? { reason: e.reason, auto: e.auto, expires_at: e.expires_at, kunci: e.kunci } : null;
};

const blockIp = async ({ ip, reason, minutes = null, auto = false, by = null }) => {
  const cidr = String(ip || '').includes('/');
  let kunci;
  let c = null;
  if (cidr) {
    c = parseCidr(ip);
    if (!c) throw new Error('Subnet tidak valid (IPv4 /16–/32, IPv6 /48–/128)');
    const larangan = alasanSubnetTerlarang(c);
    if (larangan) throw new Error(`Subnet ${c.teks} ditolak: ${larangan}. Memblokirnya bisa mengunci pegawai.`);
    kunci = c.teks;
  } else {
    kunci = bersihkanIp(ip);
    if (!net.isIP(kunci)) throw new Error('Alamat IP tidak valid');
  }
  const expires = minutes ? new Date(Date.now() + minutes * 60000) : null;
  await store.execute(
    `INSERT INTO server_ip_blocklist (ip_address, reason, auto, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?)
     ${saatBentrok(['ip_address'], ['reason', 'auto', 'expires_at', 'created_by'])}, created_at = NOW()`,
    kunci, String(reason || '').slice(0, 500), !!auto, expires, by,
  );
  if (c) {
    const lama = blokirCidr.findIndex((x) => x.kunci === kunci);
    if (lama >= 0) blokirCidr.splice(lama, 1);
    blokirCidr.push({ ...c, kunci, reason, auto, expires_at: expires });
  } else {
    blokir.set(kunci, { reason, auto, expires_at: expires });
  }
  return { ip: kunci, expires_at: expires };
};

const unblockIp = async (ip) => {
  if (String(ip || '').includes('/')) {
    const c = parseCidr(ip);
    if (!c) throw new Error('Subnet tidak valid (IPv4 /16–/32, IPv6 /48–/128)');
    await store.execute('DELETE FROM server_ip_blocklist WHERE ip_address = ?', c.teks);
    const k = blokirCidr.findIndex((x) => x.kunci === c.teks);
    if (k >= 0) blokirCidr.splice(k, 1);
    return;
  }
  const i = bersihkanIp(ip);
  await store.execute('DELETE FROM server_ip_blocklist WHERE ip_address = ?', i);
  blokir.delete(i);
  skorIp.delete(i);
};

const catatHitBlokir = (ip) => {
  // Kunci dari isBlocked: bisa IP itu sendiri atau subnet yang memuatnya.
  const kunci = isBlocked(ip)?.kunci || bersihkanIp(ip);
  store.execute('UPDATE server_ip_blocklist SET hits = hits + 1 WHERE ip_address = ?', kunci).catch(() => {});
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

/* ─────────────────── Aturan respons otomatis ─────────────────── */

const subnet24 = (ip) => (net.isIPv4(ip) ? `${ip.split('.').slice(0, 3).join('.')}.0/24` : null);

/** Catat satu kejadian untuk kunci aturan; true bila ambang tercapai (larik dikosongkan). Murni terhadap `peta`. */
const hitAturan = (peta, aturan, kunciCakupan, kini = Date.now()) => {
  const kunci = `${aturan.id}|${kunciCakupan}`;
  if (!peta.has(kunci) && peta.size >= MAKS_KUNCI_ATURAN) peta.delete(peta.keys().next().value);
  const batas = kini - (Number(aturan.jendela_menit) || 10) * 60000;
  const daftar = (peta.get(kunci) || []).filter((t) => t >= batas);
  daftar.push(kini);
  if (daftar.length >= Number(aturan.ambang)) {
    peta.set(kunci, []);
    return true;
  }
  peta.set(kunci, daftar);
  return false;
};

const negaraSementaraAktif = () => {
  const kini = Date.now();
  for (const [cc, exp] of blokNegaraSementara) if (exp <= kini) blokNegaraSementara.delete(cc);
  return [...blokNegaraSementara.keys()];
};

const sudahDiblokir = (cakupan, sasaran) => {
  if (cakupan === 'ip') return !!isBlocked(sasaran);
  if (cakupan === 'subnet') return blokirCidr.some((c) => c.kunci === sasaran && !kedaluwarsa(c));
  return negaraSementaraAktif().includes(sasaran) || (store.getConfigSync().security.blocked_countries || []).includes(sasaran);
};

const tindakAturan = (aturan, cakupan, sasaran, ip) => {
  const menit = Math.max(1, Number(aturan.durasi_menit) || 60);
  const alasan = `Aturan "${aturan.nama}": ${aturan.ambang} kejadian/${aturan.jendela_menit} mnt dari ${sasaran} → blokir ${menit} mnt`;
  const selesai = () => {
    riwayatAturan.push({ t: new Date().toISOString(), id: aturan.id, nama: aturan.nama, cakupan, sasaran, durasi_menit: menit });
    if (riwayatAturan.length > 50) riwayatAturan.shift();
    recordEvent({ ip, type: 'auto_blocked', detail: alasan, source: 'app' });
    const kunciAlert = `aturan:${aturan.id}:${sasaran}`;
    alerts.raise(kunciAlert, {
      level: 'warning',
      kategori: 'keamanan',
      title: `Aturan respons: ${aturan.nama}`,
      message: alasan,
      sebab: `Aturan respons otomatis "${aturan.nama}" terpenuhi oleh ${sasaran}.`,
      dampak: 'Belum ada tanda serangan berhasil; permintaan berikutnya dari sasaran ditolak.',
      mitigasi: `Sasaran (${cakupan}) diblokir otomatis ${menit} menit.`,
      wa: true,
    });
    setTimeout(() => alerts.clear(kunciAlert), 15 * 60000).unref();
  };
  if (cakupan === 'negara') {
    blokNegaraSementara.set(sasaran, Date.now() + menit * 60000);
    selesai();
    return;
  }
  blockIp({ ip: sasaran, reason: alasan, minutes: menit, auto: true, by: 'aturan' })
    .then(selesai)
    .catch((e) => logger.warn(`[ServerSecurity] Aturan "${aturan.nama}" gagal memblokir ${sasaran}: ${e.message}`));
};

const evaluasiAturan = (ip, type, source) => {
  if (source === 'wazuh' || ip === 'unknown' || ipPrivat(ip) || diWhitelist(ip)) return;
  const daftar = store.getConfigSync().security.aturan_respons;
  if (!Array.isArray(daftar) || !daftar.length) return;
  for (const aturan of daftar) {
    if (!aturan || !aturan.aktif || !(Number(aturan.ambang) > 0)) continue;
    if (Array.isArray(aturan.jenis) && aturan.jenis.length && !aturan.jenis.includes(type)) continue;
    let sasaran = null;
    if (aturan.cakupan === 'ip') sasaran = ip;
    else if (aturan.cakupan === 'subnet') sasaran = subnet24(ip);
    else if (aturan.cakupan === 'negara') {
      const cc = geo.dariCache?.(ip)?.cc;
      sasaran = cc && !NEGARA_TERLINDUNG.includes(cc) ? cc : null;
    }
    if (!sasaran || sudahDiblokir(aturan.cakupan, sasaran)) continue;
    if (hitAturan(hitunganAturan, aturan, sasaran)) tindakAturan(aturan, aturan.cakupan, sasaran, ip);
  }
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

  try { evaluasiAturan(i, type, source); } catch (e) { logger.warn(`[ServerSecurity] Evaluasi aturan gagal: ${e.message}`); }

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
  const now = Date.now();
  const akun = String(email || '-').slice(0, 120);
  b.login = b.login.filter((g) => g.t >= now - 60 * 60000);
  b.login.push({ t: now, akun: akun.toLowerCase() });
  recordEvent({
    ip: i, type: 'login_failed', method: 'POST', path: '/api/auth/login', userAgent,
    detail: `Email: ${akun} (${alasan})`,
  });
  const pola = socAturan.polaBruteForce(b.login, now);
  if (pola && (!b.flagged.bf || now - b.flagged.bf > 15 * 60000)) {
    b.flagged.bf = now;
    recordEvent({
      ip: i, type: 'brute_force', method: 'POST', path: '/api/auth/login', userAgent,
      detail: `${pola}, terakhir untuk ${akun}`,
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
      `SELECT ip_address, COUNT(*) AS n, MIN(created_at) AS first_seen, MAX(created_at) AS last_seen, MIN(created_at) AS first_seen,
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
    blocked_count: blokir.size + blokirCidr.length,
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
  const daftar = [...(store.getConfigSync().security.blocked_countries || []), ...negaraSementaraAktif()];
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

// Ukuran ember (detik) & jumlah untuk sikat waktu, per preset.
const EMBER = { '1h': [60, 60], '24h': [900, 96], '7d': [7200, 84], '30d': [28800, 90] };

// Pembanding "normal": [periode detik, jumlah periode]; 30d tanpa pembanding.
const NORMAL = { '1h': [86400, 7], '24h': [86400, 7], '7d': [604800, 3] };

/** Histogram kejadian atas seluruh preset (berakhir sekarang); indeks 0 = ember tertua. */
const getHistogram = async (range, kini) => {
  const [ember, jumlah] = EMBER[range] || EMBER['24h'];
  const [periode, K] = NORMAL[range] || (EMBER[range] ? [0, 0] : NORMAL['24h']);
  const baris = await store.query(
    `SELECT FLOOR(EXTRACT(EPOCH FROM (NOW() - created_at)) / ?)::int AS i,
            COUNT(*)::int AS n,
            COUNT(*) FILTER (WHERE severity IN ('critical','high'))::int AS serius
       FROM server_security_events
      WHERE created_at >= NOW() - make_interval(secs => ?::float8) AND event_type <> 'blocked_request'
      GROUP BY 1`,
    ember,
    ember * jumlah + K * periode,
  );
  const n = new Array(jumlah).fill(0);
  const serius = new Array(jumlah).fill(0);
  const peta = new Map();
  for (const b of baris) {
    const i = Number(b.i);
    peta.set(i, Number(b.n));
    const k = jumlah - 1 - i;
    if (k < 0 || k >= jumlah) continue;
    n[k] = Number(b.n);
    serius[k] = Number(b.serius);
  }
  let normal = null;
  const anomali = [];
  if (K) {
    const P = periode / ember;
    normal = n.map((_, k) => {
      let t = 0;
      for (let j = 1; j <= K; j += 1) t += peta.get(jumlah - 1 - k + j * P) || 0;
      return Math.round((t / K) * 10) / 10;
    });
    n.forEach((v, k) => { if (v >= 5 && v > normal[k] * 3 + 2) anomali.push(k); });
  }
  return { ember_detik: ember, sampai: new Date(kini).toISOString(), n, serius, normal, anomali };
};

// Cache pembanding: tren periode lalu tidak perlu segar tiap polling.
const cachePembanding = new Map();
const TTL_PEMBANDING = 5 * 60 * 1000;
const MAKS_PEMBANDING = 20;

/** Periode sebelumnya sepanjang jendela yang sama: ringkasan, tren negara, titik hantu. */
const getPembanding = async ({ awal, akhir, kini = Date.now(), kunci }) => {
  const kc = kunci ? `p:${kunci}` : `k:${awal}|${akhir}`;
  const ada = cachePembanding.get(kc);
  if (ada && kini - ada.t < TTL_PEMBANDING) return ada.data;

  const dur = akhir - awal;
  const dtk = (t) => (kini - t) / 1000;
  const lalu = [dtk(awal - dur), dtk(awal)];
  const sekarang = [dtk(awal), dtk(akhir)];
  const rentang = (a) => `${a}.created_at >= NOW() - make_interval(secs => ?::float8) AND ${a}.created_at <= NOW() - make_interval(secs => ?::float8)
        AND ${a}.event_type <> 'blocked_request'`;
  const ringkas = (p) => store.query(
    `SELECT COUNT(*)::int AS kejadian, COUNT(DISTINCT e.ip_address)::int AS penyerang,
            COUNT(*) FILTER (WHERE e.severity IN ('critical','high'))::int AS serius
       FROM server_security_events e WHERE ${rentang('e')}`,
    ...p,
  );
  const ringkasNegara = (p) => store.query(
    `SELECT COUNT(DISTINCT g.country_code)::int AS n FROM server_security_events e
       JOIN server_ip_geo g ON g.ip_address = e.ip_address
      WHERE ${rentang('e')} AND g.country_code IS NOT NULL`,
    ...p,
  );

  const [[rLalu], [rKini]] = await Promise.all([ringkas(lalu), ringkas(sekarang)]);
  let negara = [];
  let titik = [];
  let nLalu = 0;
  let nKini = 0;
  try {
    let a;
    let b;
    [[a], [b], negara, titik] = await Promise.all([
      ringkasNegara(lalu),
      ringkasNegara(sekarang),
      store.query(
        `SELECT g.country_code AS cc,
                COUNT(*) FILTER (WHERE e.created_at >= NOW() - make_interval(secs => ?::float8))::int AS n,
                COUNT(*) FILTER (WHERE e.created_at <  NOW() - make_interval(secs => ?::float8))::int AS n_lalu
           FROM server_security_events e JOIN server_ip_geo g ON g.ip_address = e.ip_address
          WHERE e.created_at >= NOW() - make_interval(secs => ?::float8) AND e.created_at <= NOW() - make_interval(secs => ?::float8)
            AND e.event_type <> 'blocked_request' AND g.country_code IS NOT NULL
          GROUP BY g.country_code ORDER BY n DESC, n_lalu DESC LIMIT 30`,
        dtk(awal), dtk(awal), dtk(awal - dur), dtk(akhir),
      ),
      store.query(
        `SELECT e.ip_address AS ip, COUNT(*)::int AS n, MAX(g.lat) AS lat, MAX(g.lon) AS lon, MAX(g.country_code) AS cc
           FROM server_security_events e JOIN server_ip_geo g ON g.ip_address = e.ip_address
          WHERE ${rentang('e')} AND g.lat IS NOT NULL
          GROUP BY e.ip_address ORDER BY n DESC LIMIT 150`,
        ...lalu,
      ),
    ]);
    nLalu = a.n;
    nKini = b.n;
  } catch (error) {
    // Tabel geo belum ada (belum pernah ada lookup) → tanpa negara/titik.
    if (!/server_ip_geo/.test(error.message)) throw error;
  }

  const data = {
    dari: new Date(awal - dur).toISOString(),
    sampai: new Date(awal).toISOString(),
    ringkasan: { ...rLalu, negara: nLalu },
    ringkasan_kini: { ...rKini, negara: nKini },
    negara: negara.map((x) => ({ cc: x.cc, n: Number(x.n), n_lalu: Number(x.n_lalu) })),
    titik: titik.map((x) => ({ ip: x.ip, n: Number(x.n), lat: Number(x.lat), lon: Number(x.lon), cc: x.cc })),
  };
  if (cachePembanding.size >= MAKS_PEMBANDING) cachePembanding.delete(cachePembanding.keys().next().value);
  cachePembanding.set(kc, { t: kini, data });
  return data;
};

// Urutan & label tetap kategori sasaran di dalam DPMD.
const SASARAN = [
  { kunci: 'web', label: 'Halaman web' },
  { kunci: 'api', label: 'API aplikasi' },
  { kunci: 'login', label: 'Login & akun' },
  { kunci: 'honeypot', label: 'Honeypot (umpan)' },
  { kunci: 'ssh', label: 'Server (SSH)' },
];

/**
 * Titik-titik untuk globe: IP penyerang (kejadian keamanan) beserta lokasinya,
 * ringkasan per negara, dan IP pengunjung teratas dari statistik trafik.
 */
const getGeoMap = async ({ range = '24h', dari, sampai, visitors = [] } = {}) => {
  await flush();
  const kini = Date.now();
  const { awal, akhir } = rentangReplay({ range, dari, sampai }, kini);
  const kustom = !!(dari || sampai);
  const [baris, histogram, pembanding, barisSasaran] = await Promise.all([store.query(
    `SELECT ip_address, COUNT(*) AS n, MAX(created_at) AS last_seen,
            SUM(CASE WHEN severity = 'critical' THEN 1 ELSE 0 END) AS critical, SUM(CASE WHEN severity = 'high' THEN 1 ELSE 0 END) AS high,
            ${gabungTeks('event_type', { distinct: true, urut: 'event_type' })} AS types,
            ${gabungTeks('source', { distinct: true, urut: 'source' })} AS sources
       FROM server_security_events
      WHERE created_at >= NOW() - make_interval(secs => ?::float8) AND created_at <= NOW() - make_interval(secs => ?::float8)
        AND event_type <> 'blocked_request'
      GROUP BY ip_address ORDER BY (SUM(CASE WHEN severity IN ('critical','high') THEN 1 ELSE 0 END) * 10 + COUNT(*)) DESC LIMIT 400`,
    (kini - awal) / 1000,
    (kini - akhir) / 1000,
  ), getHistogram(range, kini), getPembanding({ awal, akhir, kini, kunci: kustom ? null : range }), store.query(
    `SELECT CASE WHEN source = 'wazuh' OR event_type IN ('ssh_failed','wazuh_alert') THEN 'ssh'
                 WHEN event_type = 'honeypot' THEN 'honeypot'
                 WHEN event_type IN ('login_failed','brute_force','auth_flood') OR path ILIKE '%login%' OR path ILIKE '/api/auth%' THEN 'login'
                 WHEN path LIKE '/api/%' THEN 'api'
                 ELSE 'web' END AS kunci,
            COUNT(*)::int AS n,
            COUNT(*) FILTER (WHERE severity IN ('critical','high'))::int AS serius
       FROM server_security_events
      WHERE created_at >= NOW() - make_interval(secs => ?::float8) AND created_at <= NOW() - make_interval(secs => ?::float8)
        AND event_type <> 'blocked_request'
      GROUP BY 1`,
    (kini - awal) / 1000,
    (kini - akhir) / 1000,
  )]);
  const sasaran = SASARAN.map((s) => {
    const b = barisSasaran.find((x) => x.kunci === s.kunci);
    return { ...s, n: Number(b?.n || 0), serius: Number(b?.serius || 0) };
  });
  const ipPengunjung = visitors.map((v) => bersihkanIp(v.ip)).filter((i) => !ipPrivat(i));
  const lokasi = await geo.resolveMany([...baris.map((b) => bersihkanIp(b.ip_address)), ...ipPengunjung]);

  const blokNegara = [...(store.getConfigSync().security.blocked_countries || []), ...negaraSementaraAktif()];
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
      first_seen: b.first_seen,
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

  // Kampanye: kelompok IP berbeda dari subnet /24 atau ASN yang sama.
  const kelompok = new Map();
  for (const at of attackers) {
    if (at.private || diWhitelist(at.ip)) continue;
    const g = lokasi[at.ip] || null;
    const kunciKel = [];
    const s24 = subnet24(at.ip);
    if (s24) kunciKel.push([s24, 'subnet', null]);
    if (g?.asn) kunciKel.push([String(g.asn).trim().split(/\s+/)[0], 'asn', String(g.asn)]);
    for (const [kunci, jenis, label] of kunciKel) {
      const k = `${jenis}|${kunci}`;
      const e = kelompok.get(k) || { kunci, jenis, label, daftar: [] };
      e.daftar.push(at);
      kelompok.set(k, e);
    }
  }
  const kampanye = [...kelompok.values()]
    .filter((e) => e.daftar.length >= 3)
    .map((e) => {
      const urut = [...e.daftar].sort((x, y) => y.n - x.n);
      return {
        kunci: e.kunci,
        jenis: e.jenis,
        label: e.jenis === 'subnet' ? (urut.map((x) => lokasi[x.ip]?.isp).find(Boolean) || null) : e.label,
        ips: urut.slice(0, 50).map((x) => x.ip),
        jumlah_ip: urut.length,
        n: urut.reduce((t, x) => t + x.n, 0),
        serius: urut.reduce((t, x) => t + x.critical + x.high, 0),
        negara: [...new Set(urut.map((x) => lokasi[x.ip]?.cc).filter(Boolean))],
        diblokir: e.jenis === 'subnet' ? sudahDiblokir('subnet', e.kunci) : false,
        ip_belum_diblokir: urut.filter((x) => !x.blocked).length,
      };
    })
    .sort((x, y) => y.serius - x.serius || y.n - x.n)
    .slice(0, 20);

  return {
    range,
    dari: kustom ? new Date(awal).toISOString() : null,
    sampai: kustom ? new Date(akhir).toISOString() : null,
    histogram,
    pembanding,
    sasaran,
    attackers,
    kampanye,
    blocked_countries_sementara: [...blokNegaraSementara].map(([cc, exp]) => ({ cc, expires_at: new Date(exp).toISOString() })),
    countries: [...negara.values()].sort((a, b) => b.serius - a.serius || b.events - a.events),
    visitors: visitorsGeo,
    unresolved: tanpaLokasi,
    blocked_countries: store.getConfigSync().security.blocked_countries || [],
    geo: geo.status(),
  };
};

/* ─────────────────────────── Rantai serangan ─────────────────────────── */

const TAHAP_RANTAI = {};
for (const [tahap, daftar] of Object.entries({
  pengintaian: ['scanner', 'bad_bot', 'not_found_flood', 'honeypot'],
  kredensial: ['login_failed', 'brute_force', 'auth_flood', 'ssh_failed', 'rate_limit'],
  eksploitasi: ['sql_injection', 'xss', 'path_traversal', 'command_injection', 'upload_rejected', 'nginx_attack', 'wazuh_alert'],
  ditolak: ['blocked_request', 'auto_blocked', 'geo_blocked'],
})) for (const t of daftar) TAHAP_RANTAI[t] = tahap;
const BOBOT_SEV = { low: 1, medium: 2, high: 3, critical: 4 };
const JEDA_LANGKAH = 10 * 60 * 1000;
const MAKS_LANGKAH = 60;

/** Kronologi kejadian satu IP (30 hari) yang diringkas jadi langkah per tahap serangan. */
const getRantai = async (ipMentah) => {
  const ip = bersihkanIp(ipMentah);
  if (!net.isIP(ip)) throw Object.assign(new Error('Alamat IP tidak valid'), { status: 400 });
  const baris = (await store.query(
    `SELECT id, created_at, event_type, severity, path, method, source, blocked
       FROM server_security_events
      WHERE ip_address = ? AND created_at >= NOW() - ${selang(30, 'DAY')}
      ORDER BY id DESC LIMIT 2000`,
    ip,
  )).reverse();
  const ringkasan = { pengintaian: 0, kredensial: 0, eksploitasi: 0, ditolak: 0, lain: 0 };
  let langkah = [];
  let akhirMs = 0;
  for (const r of baris) {
    const tahap = TAHAP_RANTAI[r.event_type] || 'lain';
    ringkasan[tahap] += 1;
    const t = new Date(r.created_at).getTime();
    let l = langkah[langkah.length - 1];
    if (!l || l.type !== r.event_type || t - akhirMs > JEDA_LANGKAH) {
      l = { tahap, type: r.event_type, label: EVENT_TYPES[r.event_type]?.label || r.event_type, mulai: new Date(t).toISOString(), akhir: null, n: 0, severity: r.severity, contoh_path: [] };
      langkah.push(l);
    }
    akhirMs = t;
    l.akhir = new Date(t).toISOString();
    l.n += 1;
    if ((BOBOT_SEV[r.severity] || 0) > (BOBOT_SEV[l.severity] || 0)) l.severity = r.severity;
    const p = r.path ? normalisasiPath(r.path) : null;
    if (p && l.contoh_path.length < 3 && !l.contoh_path.includes(p)) l.contoh_path.push(p);
  }
  const dipotong = langkah.length > MAKS_LANGKAH;
  if (dipotong) langkah = langkah.slice(-MAKS_LANGKAH);
  const g = geo.dariCache?.(ip);
  return {
    ip,
    total: baris.length,
    pertama: baris.length ? new Date(baris[0].created_at).toISOString() : null,
    terakhir: baris.length ? new Date(baris[baris.length - 1].created_at).toISOString() : null,
    ringkasan,
    langkah,
    dipotong,
    geo: g && g.lat != null ? { lat: g.lat, lon: g.lon, cc: g.cc, city: g.city } : null,
  };
};

/* ─────────────────────────── Catatan peta ─────────────────────────── */

const barisCatatan = (r) => ({ ...r, id: Number(r.id), created_at: new Date(r.created_at).toISOString() });

const listCatatan = async () => (await store.query(
  'SELECT id, lat, lon, teks, ip_address, kampanye, dibuat_oleh, created_at FROM server_peta_catatan ORDER BY id DESC LIMIT 200',
)).map(barisCatatan);

const tambahCatatan = async ({ lat, lon, teks, ip, kampanye, oleh }) => {
  const [r] = await store.query(
    `INSERT INTO server_peta_catatan (lat, lon, teks, ip_address, kampanye, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?)
     RETURNING id, lat, lon, teks, ip_address, kampanye, dibuat_oleh, created_at`,
    lat, lon, teks, ip || null, kampanye || null, oleh || null,
  );
  return barisCatatan(r);
};

const hapusCatatan = async (id) => Number(await store.execute('DELETE FROM server_peta_catatan WHERE id = ?', id));

/* ─────────────────────────── Heatmap sasaran ─────────────────────────── */

/** Path → bentuk umum: tanpa query/fragmen, segmen angka/UUID/hex panjang → ":id", maks 80 karakter. */
const normalisasiPath = (p) => String(p ?? '')
  .split(/[?#]/)[0]
  .split('/')
  .map((seg) => (/^\d+$/.test(seg) || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(seg) || /^[0-9a-f]{16,}$/i.test(seg) ? ':id' : seg))
  .join('/')
  .slice(0, 80);

/** Path sasaran × jam (WIB) untuk heatmap. '1h' diperlakukan sebagai '24h'. */
const getHeatmap = async ({ range = '7d' } = {}) => {
  await flush();
  const jam = range === '1h' ? 24 : (RENTANG[range] || 168);
  const baris = await store.query(
    `SELECT path, MOD(CAST(FLOOR((${epochDetik('created_at')} + 25200) / 3600) AS BIGINT), 24) AS jam, COUNT(*) AS n,
            SUM(CASE WHEN severity IN ('critical','high') THEN 1 ELSE 0 END) AS serius
       FROM server_security_events
      WHERE created_at >= NOW() - ${selang(jam, 'HOUR')} AND path IS NOT NULL AND event_type NOT IN ('blocked_request')
      GROUP BY path, jam ORDER BY n DESC LIMIT 20000`,
  );
  const peta = new Map();
  for (const r of baris) {
    const kunci = normalisasiPath(r.path);
    const e = peta.get(kunci) || { path: kunci, total: 0, serius: 0, per_jam: Array(24).fill(0) };
    const n = Number(r.n) || 0;
    e.total += n;
    e.serius += Number(r.serius) || 0;
    e.per_jam[Number(r.jam)] += n;
    peta.set(kunci, e);
  }
  return { range, baris: [...peta.values()].sort((x, y) => y.total - x.total).slice(0, 12) };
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

/* ─────────────────────── Lonjakan & serangan kritis ─────────────────────── */

/** Murni: hitung lonjakan 60 dtk terakhir vs rata-rata 15 menit sebelumnya, dan kejadian kritis 5 menit. */
const nilaiLonjakan = (daftar, kini, cfg = {}) => {
  let c1 = 0;
  let sebelum = 0;
  let kritis5 = 0;
  for (const x of daftar) {
    if (x.type === 'blocked_request') continue;
    if (x.t >= kini - 60000) c1 += 1;
    else if (x.t >= kini - 16 * 60000) sebelum += 1;
    if (x.severity === 'critical' && x.t >= kini - 5 * 60000) kritis5 += 1;
  }
  const rata = sebelum / 15;
  return {
    c1,
    rata,
    lonjak: c1 >= Math.max(cfg.lonjakan_min ?? 30, 3 * rata),
    kritis5,
    kritis: kritis5 >= (cfg.kritis_min ?? 5),
  };
};

const terakhirAktif = { lonjakan: 0, kritis: 0 };

const periksaLonjakan = () => {
  const kini = Date.now();
  const n = nilaiLonjakan(hitunganTipe, kini, store.getConfigSync().security);
  if (n.lonjak) {
    terakhirAktif.lonjakan = kini;
    alerts.raise('keamanan:lonjakan', {
      level: 'critical',
      kategori: 'keamanan',
      title: 'Lonjakan serangan',
      message: `${n.c1} kejadian dalam 1 menit (biasanya ${n.rata.toFixed(1)}/menit)`,
      sebab: 'Jumlah kejadian keamanan per menit melonjak jauh di atas kebiasaan — indikasi pemindaian massal atau serangan terkoordinasi.',
      dampak: 'Beban server naik dan peluang serangan berhasil membesar bila berlanjut.',
      mitigasi: 'WAF, blokir otomatis, dan honeypot tetap aktif. Periksa peta ancaman, lalu blokir subnet/negara pelaku bila perlu.',
      wa: true,
    });
  } else if (terakhirAktif.lonjakan && kini - terakhirAktif.lonjakan >= 10 * 60000) {
    terakhirAktif.lonjakan = 0;
    alerts.clear('keamanan:lonjakan');
  }
  if (n.kritis) {
    terakhirAktif.kritis = kini;
    alerts.raise('keamanan:kritis', {
      level: 'critical',
      kategori: 'keamanan',
      title: 'Serangan kritis beruntun',
      message: `${n.kritis5} kejadian berkeparahan kritis dalam 5 menit terakhir`,
      sebab: 'Beberapa serangan berkeparahan kritis (mis. injeksi/penelusuran berkas) terdeteksi beruntun.',
      dampak: 'Bila ada celah, data atau server bisa terkompromi.',
      mitigasi: 'Permintaan anonim berpola serangan ditolak WAF dan pelaku diblokir otomatis. Tinjau kejadian kritis di halaman Keamanan.',
      wa: true,
    });
  } else if (terakhirAktif.kritis && kini - terakhirAktif.kritis >= 10 * 60000) {
    terakhirAktif.kritis = 0;
    alerts.clear('keamanan:kritis');
  }
};

const pangkasAturan = () => {
  const kini = Date.now();
  const daftar = store.getConfigSync().security.aturan_respons || [];
  for (const [kunci, arr] of hitunganAturan) {
    const a = daftar.find((x) => String(x.id) === kunci.split('|')[0]);
    const jendela = (a ? Number(a.jendela_menit) || 10 : 0) * 60000;
    if (!arr.length || arr[arr.length - 1] < kini - jendela) hitunganAturan.delete(kunci);
  }
};

const start = () => {
  if (started) return;
  started = true;
  store.getConfig().catch(() => {});
  muatBlokir();
  setInterval(() => flush(), 5000).unref();
  setInterval(() => muatBlokir(), 60 * 1000).unref();
  setInterval(() => {
    try { periksaLonjakan(); pangkasAturan(); } catch (e) { logger.warn(`[ServerSecurity] Periksa lonjakan gagal: ${e.message}`); }
  }, 60 * 1000).unref();
  setInterval(() => pindaiLogSistem(), 60 * 1000).unref();
  setInterval(() => bersihkanLama(), 6 * 60 * 60 * 1000).unref();
  setInterval(() => {
    const batas = Date.now() - 3600000;
    while (hitunganTipe.length && hitunganTipe[0].t < batas) hitunganTipe.shift();
    // Pangkas pelacak IP yang sudah diam supaya memori tidak tumbuh terus.
    for (const [ip, b] of banjir) {
      b.login = b.login.filter((g) => g.t >= batas);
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
  parseCidr,
  cidrMemuat,
  getHeatmap,
  normalisasiPath,
  getAturanRiwayat: () => [...riwayatAturan],
  nilaiLonjakan,
  catatHitBlokir,
  blockIp,
  unblockIp,
  listBlocklist,
  getSummary,
  listEvents,
  getGeoMap,
  getRantai,
  listCatatan,
  tambahCatatan,
  hapusCatatan,
  getPembanding,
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
