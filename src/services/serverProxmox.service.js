/**
 * Integrasi Proxmox VE untuk Manajemen Server.
 *
 * Seluruh aplikasi (super-apps/DPMD, simpaskor, Gate, asta-desa, posyandu,
 * postgres-db, k8s-app, …) berjalan sebagai container LXC/VM di satu host
 * Proxmox. Lewat API Proxmox halaman superadmin bisa memantau semuanya,
 * menyalakan/mematikan, serta mengatur jatah disk, RAM, dan CPU tiap aplikasi
 * — setara panel VPS di penyedia hosting.
 *
 * Host tambahan (Proxmox lain yang bukan satu cluster) lewat PROXMOX_HOSTS_TAMBAHAN=borgxy
 * dengan PROXMOX_BORGXY_URL/_TOKEN_ID/_TOKEN_SECRET/_VERIFY_TLS/_PROTECTED_VMIDS/_LABEL.
 *
 * Konfigurasi lewat .env (JANGAN pakai sandi root — pakai API token):
 *   PROXMOX_URL=https://172.168.20.20:8006
 *   PROXMOX_TOKEN_ID=panel@pve!dpmd
 *   PROXMOX_TOKEN_SECRET=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
 *   PROXMOX_VERIFY_TLS=false        (sertifikat bawaan Proxmox self-signed)
 *   PROXMOX_SELF_VMID=100           (container tempat backend ini berjalan)
 *   PROXMOX_PROTECTED_VMIDS=102     (tidak boleh dimatikan dari panel, mis. Gate)
 */

const https = require('https');
const http = require('http');
const logger = require('../utils/logger');
const alerts = require('./serverAlerts.service');

const daftarVmid = (teks) => String(teks || '')
  .split(',').map((x) => Number(x.trim())).filter(Boolean);

/** Kode host tambahan dari PROXMOX_HOSTS_TAMBAHAN (huruf kecil, hanya [a-z0-9], 'utama' diabaikan). */
const kodeTambahan = () => [...new Set(String(process.env.PROXMOX_HOSTS_TAMBAHAN || '')
  .split(',').map((x) => x.trim().toLowerCase())
  .filter((x) => /^[a-z0-9]+$/.test(x) && x !== 'utama'))];

/** Konfigurasi satu host; env dibaca saat dipanggil. */
const cfg = (host = 'utama') => {
  if (host === 'utama') {
    return {
      kode: 'utama',
      label: process.env.PROXMOX_LABEL || 'Server Utama',
      url: (process.env.PROXMOX_URL || '').replace(/\/+$/, ''),
      tokenId: process.env.PROXMOX_TOKEN_ID || '',
      secret: process.env.PROXMOX_TOKEN_SECRET || '',
      verify: String(process.env.PROXMOX_VERIFY_TLS || 'false') === 'true',
      selfVmid: Number(process.env.PROXMOX_SELF_VMID) || null,
      protected: daftarVmid(process.env.PROXMOX_PROTECTED_VMIDS),
    };
  }
  if (!kodeTambahan().includes(host)) throw Object.assign(new Error('Host Proxmox tidak dikenal'), { status: 400 });
  const p = `PROXMOX_${host.toUpperCase()}_`;
  return {
    kode: host,
    label: process.env[`${p}LABEL`] || host,
    url: (process.env[`${p}URL`] || '').replace(/\/+$/, ''),
    tokenId: process.env[`${p}TOKEN_ID`] || '',
    secret: process.env[`${p}TOKEN_SECRET`] || '',
    verify: String(process.env[`${p}VERIFY_TLS`] || 'false') === 'true',
    selfVmid: null, // backend tidak berjalan di host tambahan
    protected: daftarVmid(process.env[`${p}PROTECTED_VMIDS`]),
  };
};

const isConfigured = (host = 'utama') => {
  const c = cfg(host);
  return !!(c.url && c.tokenId && c.secret);
};

const daftarHost = () => ['utama', ...kodeTambahan()].map((kode) => ({ kode, label: cfg(kode).label, configured: isConfigured(kode) }));

/** Awalan kunci alert: host utama tetap tanpa kode agar alert lama tidak dobel. */
const awalan = (host) => (host === 'utama' ? 'pve' : `pve:${host}`);
/** Sufiks judul alert untuk host selain utama. */
const tandaHost = (host) => (host === 'utama' ? '' : ` (${host})`);

const agenTls = new https.Agent({ rejectUnauthorized: false, keepAlive: true });
const agenTlsKetat = new https.Agent({ rejectUnauthorized: true, keepAlive: true });

/** Panggil API Proxmox. `body` dikirim sebagai form-urlencoded. */
const panggil = (method, jalur, body = null, { timeout = 15000 } = {}, host = 'utama') => new Promise((resolve, reject) => {
  let c;
  try { c = cfg(host); } catch (e) { reject(e); return; }
  if (!isConfigured(host)) {
    const pre = host === 'utama' ? 'PROXMOX_' : `PROXMOX_${host.toUpperCase()}_`;
    reject(Object.assign(new Error(`Proxmox ${host} belum dikonfigurasi (${pre}URL/TOKEN di .env)`), { status: 503 }));
    return;
  }
  const u = new URL(`${c.url}/api2/json${jalur}`);
  const isi = body ? new URLSearchParams(Object.entries(body).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString() : null;
  const lib = u.protocol === 'https:' ? https : http;
  const req = lib.request(u, {
    method,
    timeout,
    agent: u.protocol === 'https:' ? (c.verify ? agenTlsKetat : agenTls) : undefined,
    headers: {
      Authorization: `PVEAPIToken=${c.tokenId}=${c.secret}`,
      Accept: 'application/json',
      ...(isi ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(isi) } : {}),
    },
  }, (res) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { data += d; });
    res.on('end', () => {
      let json = null;
      try { json = JSON.parse(data); } catch { /* bukan JSON */ }
      if (res.statusCode >= 400) {
        const rinci = json?.errors ? ` — ${Object.values(json.errors).join('; ')}` : '';
        // Proxmox menaruh alasan penolakan di status line, mis.
        // "Permission check failed (/vms/101, VM.Config.Options)".
        const izinKurang = (String(res.statusMessage || '').match(/\(([^)]+)\)/) || [])[1];
        const pesan = res.statusCode === 401
          ? 'Token Proxmox ditolak (401). Periksa token Proxmox di .env.'
          : res.statusCode === 403
            ? `Token Proxmox tidak punya izin untuk aksi ini${izinKurang ? ` — butuh ${izinKurang}` : ''}. Tambahkan hak tersebut ke role token di Proxmox (Datacenter → Permissions → Roles).${rinci}`
            : `Proxmox ${res.statusCode}: ${res.statusMessage}${rinci}`;
        reject(Object.assign(new Error(pesan), { status: res.statusCode }));
        return;
      }
      resolve(json ? json.data : data);
    });
  });
  req.on('timeout', () => req.destroy(new Error('Proxmox tidak merespons (timeout)')));
  req.on('error', (e) => reject(Object.assign(new Error(`Tidak bisa terhubung ke Proxmox: ${e.message}`), { status: 502 })));
  if (isi) req.write(isi);
  req.end();
});

/* ─────────────────────────── Util ─────────────────────────── */

/** "local-lvm:vm-100-disk-0,size=200G" → { storage, volume, size_bytes } */
const uraiDisk = (teks) => {
  if (!teks || typeof teks !== 'string') return null;
  const [vol, ...opsi] = teks.split(',');
  const o = Object.fromEntries(opsi.map((x) => x.split('=')));
  const [storage, volume] = vol.includes(':') ? vol.split(':') : [null, vol];
  const m = String(o.size || '').match(/^(\d+(?:\.\d+)?)([KMGT]?)$/i);
  const kali = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
  return {
    raw: teks,
    storage,
    volume,
    size: o.size || null,
    size_bytes: m ? Math.round(Number(m[1]) * kali[m[2].toUpperCase()]) : null,
    mountpoint: o.mp || null,
  };
};

/** Ambil IP dari "name=eth0,bridge=vmbr0,ip=172.168.20.105/24,gw=…" */
const ipDariNet = (teks) => (String(teks || '').match(/ip=([\d.]+)/) || [])[1] || null;

const tipeValid = (t) => (t === 'lxc' || t === 'qemu' ? t : null);

/* ─────────────────────────── Baca ─────────────────────────── */

const cacheRingkasan = new Map(); // host -> { at, nodes, guests, storages }

const getOverview = async (host = 'utama') => {
  const c = cfg(host);
  const [nodes, resources] = await Promise.all([
    panggil('GET', '/nodes', null, undefined, host),
    panggil('GET', '/cluster/resources', null, undefined, host),
  ]);

  const detailNode = await Promise.all(nodes.map(async (n) => {
    let status = null;
    try { status = await panggil('GET', `/nodes/${n.node}/status`, null, undefined, host); } catch { /* izin Sys.Audit mungkin tidak ada */ }
    return {
      host,
      node: n.node,
      status: n.status,
      cpu: Math.round((n.cpu || 0) * 1000) / 10,
      maxcpu: n.maxcpu,
      mem: n.mem,
      maxmem: n.maxmem,
      disk: n.disk,
      maxdisk: n.maxdisk,
      uptime: n.uptime,
      loadavg: status?.loadavg || null,
      cpu_model: status?.cpuinfo?.model || null,
      sockets: status?.cpuinfo?.sockets || null,
      kernel: status?.kversion || null,
      pve_version: status?.pveversion || null,
      swap: status?.swap || null,
      rootfs: status?.rootfs || null,
      ksm: status?.ksm || null,
    };
  }));

  const guests = resources
    .filter((r) => r.type === 'lxc' || r.type === 'qemu')
    .map((r) => ({
      host,
      vmid: r.vmid,
      name: r.name,
      type: r.type,
      node: r.node,
      status: r.status,
      template: !!r.template,
      tags: r.tags ? String(r.tags).split(/[;,]/).filter(Boolean) : [],
      cpu: Math.round((r.cpu || 0) * 1000) / 10,
      maxcpu: r.maxcpu,
      mem: r.mem,
      maxmem: r.maxmem,
      disk: r.disk,
      maxdisk: r.maxdisk,
      netin: r.netin,
      netout: r.netout,
      diskread: r.diskread,
      diskwrite: r.diskwrite,
      uptime: r.uptime,
      is_self: c.selfVmid === r.vmid,
      protected: c.protected.includes(r.vmid) || c.selfVmid === r.vmid,
    }))
    .sort((a, b) => a.vmid - b.vmid);

  const storages = resources
    .filter((r) => r.type === 'storage')
    .map((r) => ({
      host,
      storage: r.storage,
      node: r.node,
      status: r.status,
      plugintype: r.plugintype,
      content: r.content,
      disk: r.disk,
      maxdisk: r.maxdisk,
      shared: !!r.shared,
    }));

  // Peringatan per aplikasi: mati, RAM/disk hampir penuh.
  for (const g of guests) {
    if (g.template) continue;
    const kunci = `${awalan(host)}:${g.vmid}`;
    const pakaiMem = g.maxmem ? (g.mem / g.maxmem) * 100 : 0;
    const pakaiDisk = g.maxdisk && g.type === 'lxc' ? (g.disk / g.maxdisk) * 100 : 0;
    if (g.status !== 'running') {
      alerts.raise(`${kunci}:down`, { level: 'critical', kategori: 'proxmox', title: `Aplikasi ${g.name} mati${tandaHost(host)}`, message: `Container/VM ${g.vmid} (${g.name}) berstatus ${g.status}.` });
    } else {
      alerts.clear(`${kunci}:down`);
    }
    if (pakaiDisk >= 90) {
      alerts.raise(`${kunci}:disk`, { level: pakaiDisk >= 97 ? 'critical' : 'warning', kategori: 'proxmox', title: `Disk ${g.name} hampir penuh${tandaHost(host)}`, message: `Disk ${g.name} terpakai ${Math.round(pakaiDisk)}%. Tambah kapasitas dari tab Semua Aplikasi.` });
    } else {
      alerts.clear(`${kunci}:disk`);
    }
    if (pakaiMem >= 95) {
      alerts.raise(`${kunci}:mem`, { level: 'warning', kategori: 'proxmox', title: `RAM ${g.name} hampir penuh${tandaHost(host)}`, message: `RAM ${g.name} terpakai ${Math.round(pakaiMem)}%.` });
    } else {
      alerts.clear(`${kunci}:mem`);
    }
  }
  for (const s of storages) {
    const persen = s.maxdisk ? (s.disk / s.maxdisk) * 100 : 0;
    const kunci = `${awalan(host)}:storage:${s.storage}`;
    if (persen >= 85) {
      alerts.raise(kunci, { level: persen >= 95 ? 'critical' : 'warning', kategori: 'proxmox', title: `Storage ${s.storage} hampir penuh${tandaHost(host)}`, message: `Pool ${s.storage} di ${s.node} terpakai ${Math.round(persen)}%. Semua aplikasi di pool ini terancam tidak bisa menulis data.` });
    } else {
      alerts.clear(kunci);
    }
  }

  const hasil = { at: Date.now(), nodes: detailNode, guests, storages };
  cacheRingkasan.set(host, hasil);
  return hasil;
};

const cariGuest = async (vmid, host = 'utama') => {
  const id = Number(vmid);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('VMID tidak valid'), { status: 400 });
  const cache = cacheRingkasan.get(host);
  const ringkas = cache && Date.now() - cache.at < 30000 ? cache : await getOverview(host);
  const g = ringkas.guests.find((x) => x.vmid === id);
  if (!g) throw Object.assign(new Error(`Container/VM ${id} tidak ditemukan`), { status: 404 });
  return g;
};

const getGuest = async (vmid, host = 'utama') => {
  const g = await cariGuest(vmid, host);
  const dasar = `/nodes/${g.node}/${g.type}/${g.vmid}`;
  const [config, current, snapshots, tugas] = await Promise.all([
    panggil('GET', `${dasar}/config`, null, undefined, host).catch(() => ({})),
    panggil('GET', `${dasar}/status/current`, null, undefined, host).catch(() => null),
    panggil('GET', `${dasar}/snapshot`, null, undefined, host).catch(() => []),
    panggil('GET', `/nodes/${g.node}/tasks?vmid=${g.vmid}&limit=15`, null, undefined, host).catch(() => []),
  ]);

  const disks = [];
  for (const [k, v] of Object.entries(config)) {
    if (/^(rootfs|mp\d+|scsi\d+|virtio\d+|sata\d+|ide\d+)$/.test(k) && typeof v === 'string' && !v.includes('media=cdrom')) {
      const d = uraiDisk(v);
      if (d) disks.push({ key: k, ...d });
    }
  }
  const jaringan = Object.entries(config)
    .filter(([k]) => /^net\d+$/.test(k))
    .map(([k, v]) => ({ key: k, raw: v, ip: ipDariNet(v), bridge: (String(v).match(/bridge=([^,]+)/) || [])[1] || null }));

  return {
    ...g,
    config: {
      hostname: config.hostname || config.name || g.name,
      ostype: config.ostype || null,
      cores: Number(config.cores) || null,
      sockets: Number(config.sockets) || null,
      cpulimit: config.cpulimit ? Number(config.cpulimit) : null,
      memory_mb: Number(config.memory) || null,
      swap_mb: config.swap !== undefined ? Number(config.swap) : null,
      onboot: config.onboot === 1 || config.onboot === '1',
      unprivileged: config.unprivileged === 1 || config.unprivileged === '1',
      description: config.description || null,
      features: config.features || null,
    },
    disks,
    network: jaringan,
    current: current ? {
      ha: current.ha?.state || null,
      pid: current.pid || null,
      swap: current.swap ?? null,
      maxswap: current.maxswap ?? null,
    } : null,
    snapshots: (Array.isArray(snapshots) ? snapshots : []).filter((s) => s.name !== 'current').map((s) => ({ name: s.name, description: s.description, time: s.snaptime ? new Date(s.snaptime * 1000) : null })),
    tasks: (Array.isArray(tugas) ? tugas : []).map((t) => ({ type: t.type, status: t.status, user: t.user, start: t.starttime ? new Date(t.starttime * 1000) : null, end: t.endtime ? new Date(t.endtime * 1000) : null, upid: t.upid })),
  };
};

const RRD_RANGE = { hour: 'hour', day: 'day', week: 'week', month: 'month', year: 'year' };

const getRrd = async (vmid, timeframe = 'hour', host = 'utama') => {
  const tf = RRD_RANGE[timeframe] || 'hour';
  let jalur;
  if (vmid === 'node') {
    const nodes = await panggil('GET', '/nodes', null, undefined, host);
    jalur = `/nodes/${nodes[0].node}/rrddata?timeframe=${tf}&cf=AVERAGE`;
  } else {
    const g = await cariGuest(vmid, host);
    jalur = `/nodes/${g.node}/${g.type}/${g.vmid}/rrddata?timeframe=${tf}&cf=AVERAGE`;
  }
  const data = await panggil('GET', jalur, null, undefined, host);
  return (data || []).filter((p) => p.time).map((p) => ({
    t: p.time * 1000,
    cpu: p.cpu !== undefined ? Math.round(p.cpu * 1000) / 10 : null,
    memory: p.maxmem ? Math.round((p.mem / p.maxmem) * 1000) / 10 : (p.memtotal ? Math.round((p.memused / p.memtotal) * 1000) / 10 : null),
    mem: p.mem ?? p.memused ?? null,
    disk: p.maxdisk ? Math.round((p.disk / p.maxdisk) * 1000) / 10 : (p.roottotal ? Math.round((p.rootused / p.roottotal) * 1000) / 10 : null),
    rx: p.netin !== undefined ? Math.round(p.netin) : null,
    tx: p.netout !== undefined ? Math.round(p.netout) : null,
    read: p.diskread !== undefined ? Math.round(p.diskread) : null,
    write: p.diskwrite !== undefined ? Math.round(p.diskwrite) : null,
    load: p.loadavg ?? null,
    iowait: p.iowait !== undefined ? Math.round(p.iowait * 1000) / 10 : null,
  }));
};

const getTasks = async (host = 'utama') => {
  const nodes = await panggil('GET', '/nodes', null, undefined, host);
  const semua = await Promise.all(nodes.map((n) => panggil('GET', `/nodes/${n.node}/tasks?limit=40`, null, undefined, host).catch(() => [])));
  return semua.flat()
    .map((t) => ({ host, node: t.node, type: t.type, id: t.id, status: t.status, user: t.user, start: t.starttime ? new Date(t.starttime * 1000) : null, end: t.endtime ? new Date(t.endtime * 1000) : null }))
    .sort((a, b) => (b.start || 0) - (a.start || 0))
    .slice(0, 60);
};

/* ─────────────────────────── Aksi ─────────────────────────── */

const AKSI_DAYA = ['start', 'shutdown', 'reboot', 'stop'];

const powerAction = async (vmid, aksi, host = 'utama') => {
  if (!AKSI_DAYA.includes(aksi)) throw Object.assign(new Error('Aksi tidak dikenal'), { status: 400 });
  const g = await cariGuest(vmid, host);
  if (g.protected && aksi !== 'start') {
    throw Object.assign(new Error(g.is_self
      ? 'Container ini menjalankan panel yang sedang Anda buka. Mematikan/me-reboot-nya dari sini akan memutus panel. Lakukan dari Proxmox langsung.'
      : `${g.name} ditandai terlindungi (PROXMOX_PROTECTED_VMIDS) sehingga tidak bisa dimatikan dari panel.`), { status: 400 });
  }
  const upid = await panggil('POST', `/nodes/${g.node}/${g.type}/${g.vmid}/status/${aksi}`, aksi === 'shutdown' ? { timeout: 120 } : null, undefined, host);
  cacheRingkasan.delete(host);
  return { upid, guest: g };
};

const SATUAN = { G: 1024 ** 3, M: 1024 ** 2 };

/**
 * Tambah kapasitas disk (Proxmox hanya mengizinkan membesar).
 * Untuk LXC, Proxmox juga memeriksa VM.Config.Options (parameter disk/size
 * jatuh ke cabang "opsi lain" di check_ct_modify_config_perm), jadi role token
 * wajib punya hak itu selain VM.Config.Disk & Datastore.AllocateSpace.
 */
const resizeDisk = async (vmid, diskKey, tambahGb, host = 'utama') => {
  const g = await cariGuest(vmid, host);
  const tambah = Number(tambahGb);
  if (!Number.isFinite(tambah) || tambah < 1 || tambah > 2048) throw Object.assign(new Error('Tambahan disk harus 1–2048 GB'), { status: 400 });
  if (!/^(rootfs|mp\d+|scsi\d+|virtio\d+|sata\d+|ide\d+)$/.test(diskKey)) throw Object.assign(new Error('Disk tidak valid'), { status: 400 });

  // Pastikan pool penyimpanannya masih punya ruang.
  const detail = await getGuest(vmid, host);
  const disk = detail.disks.find((d) => d.key === diskKey);
  if (!disk) throw Object.assign(new Error(`Disk ${diskKey} tidak ditemukan`), { status: 404 });
  const pool = cacheRingkasan.get(host)?.storages.find((s) => s.storage === disk.storage && s.node === g.node);
  if (pool && pool.maxdisk && pool.maxdisk - pool.disk < tambah * SATUAN.G) {
    throw Object.assign(new Error(`Ruang kosong di pool ${disk.storage} tidak cukup (sisa ${Math.floor((pool.maxdisk - pool.disk) / SATUAN.G)} GB).`), { status: 400 });
  }

  const hasil = await panggil('PUT', `/nodes/${g.node}/${g.type}/${g.vmid}/resize`, { disk: diskKey, size: `+${Math.round(tambah)}G` }, { timeout: 120000 }, host);
  cacheRingkasan.delete(host);
  return { upid: hasil, guest: g, disk: diskKey, added_gb: Math.round(tambah), old_size: disk.size };
};

/** Ubah jatah RAM/swap/CPU. */
const updateResources = async (vmid, { memory_mb, swap_mb, cores }, host = 'utama') => {
  const g = await cariGuest(vmid, host);
  const body = {};
  if (memory_mb !== undefined && memory_mb !== null && memory_mb !== '') {
    const m = Number(memory_mb);
    if (!Number.isInteger(m) || m < 256 || m > 1024 * 1024) throw Object.assign(new Error('RAM harus 256 MB – 1 TB'), { status: 400 });
    body.memory = m;
  }
  if (g.type === 'lxc' && swap_mb !== undefined && swap_mb !== null && swap_mb !== '') {
    const s = Number(swap_mb);
    if (!Number.isInteger(s) || s < 0 || s > 1024 * 1024) throw Object.assign(new Error('Swap tidak valid'), { status: 400 });
    body.swap = s;
  }
  if (cores !== undefined && cores !== null && cores !== '') {
    const n = Number(cores);
    if (!Number.isInteger(n) || n < 1 || n > 512) throw Object.assign(new Error('Jumlah core harus 1–512'), { status: 400 });
    body.cores = n;
  }
  if (!Object.keys(body).length) throw Object.assign(new Error('Tidak ada perubahan'), { status: 400 });
  // LXC: PUT config berlaku langsung (hotplug). QEMU: POST config, sebagian butuh reboot.
  await panggil(g.type === 'lxc' ? 'PUT' : 'POST', `/nodes/${g.node}/${g.type}/${g.vmid}/config`, body, undefined, host);
  cacheRingkasan.delete(host);
  return { guest: g, changes: body, needs_reboot: g.type === 'qemu' };
};

/* ───────────────────── Backup & snapshot ───────────────────── */

const NAMA_SNAPSHOT = /^[A-Za-z][A-Za-z0-9_]{1,39}$/;
const iso = (detik) => (detik ? new Date(detik * 1000).toISOString() : null);

const cacheBackup = new Map(); // host -> { at, data }
const volumeBackup = new Map(); // host -> daftar datar volume backup { volid, storage, node } untuk validasi hapus

const listBackups = async ({ segar = false } = {}, host = 'utama') => {
  const cb = cacheBackup.get(host);
  if (!segar && cb && Date.now() - cb.at < 30000) return cb.data;
  const cr = cacheRingkasan.get(host);
  const ringkas = !segar && cr && Date.now() - cr.at < 30000 ? cr : await getOverview(host);
  const guests = ringkas.guests.filter((g) => !g.template);
  const nodes = [...new Set(ringkas.nodes.map((n) => n.node))];

  const snapshotPerGuest = await Promise.all(guests.map((g) => panggil('GET', `/nodes/${g.node}/${g.type}/${g.vmid}/snapshot`, null, undefined, host).catch(() => [])));

  const backupStorages = [];
  const berkas = [];
  await Promise.all(nodes.map(async (n) => {
    const daftar = await panggil('GET', `/nodes/${n}/storage?content=backup&enabled=1`, null, undefined, host).catch(() => []);
    await Promise.all((Array.isArray(daftar) ? daftar : []).map(async (s) => {
      backupStorages.push({ host, storage: s.storage, node: n, total: s.total ?? null, used: s.used ?? null, avail: s.avail ?? null });
      const isi = await panggil('GET', `/nodes/${n}/storage/${encodeURIComponent(s.storage)}/content?content=backup`, null, undefined, host).catch(() => []);
      for (const b of (Array.isArray(isi) ? isi : [])) berkas.push({ ...b, host, storage: s.storage, node: n });
    }));
  }));
  volumeBackup.set(host, berkas.map((b) => ({ volid: b.volid, storage: b.storage, node: b.node })));

  const hasil = {
    guests: guests.map((g, i) => ({
      host,
      vmid: g.vmid,
      name: g.name,
      type: g.type,
      status: g.status,
      node: g.node,
      protected: g.protected,
      is_self: g.is_self,
      snapshots: (Array.isArray(snapshotPerGuest[i]) ? snapshotPerGuest[i] : [])
        .filter((s) => s.name !== 'current')
        .map((s) => ({ name: s.name, description: s.description || '', snaptime: iso(s.snaptime) }))
        .sort((a, b) => String(b.snaptime || '').localeCompare(String(a.snaptime || ''))),
      backups: berkas
        .filter((b) => Number(b.vmid) === g.vmid)
        .map((b) => ({ host, volid: b.volid, storage: b.storage, size: b.size ?? null, ctime: iso(b.ctime), format: b.format || null, notes: b.notes || null }))
        .sort((a, b) => String(b.ctime || '').localeCompare(String(a.ctime || ''))),
    })),
    backup_storages: backupStorages.sort((a, b) => a.storage.localeCompare(b.storage)),
  };
  cacheBackup.set(host, { at: Date.now(), data: hasil });
  return hasil;
};

/** `panel_YYYYMMDD_HHmm` waktu WIB. */
const namaSnapshotBawaan = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `panel_${p.year}${p.month}${p.day}_${p.hour}${p.minute}`;
};

const cekNamaSnapshot = (name) => {
  if (!NAMA_SNAPSHOT.test(String(name || ''))) {
    throw Object.assign(new Error('Nama snapshot harus diawali huruf, 2–40 karakter, hanya huruf/angka/underscore.'), { status: 400 });
  }
  return String(name);
};

const kosongkanBackup = (host = 'utama') => { cacheBackup.delete(host); };

const createSnapshot = async (vmid, { name, description } = {}, host = 'utama') => {
  const g = await cariGuest(vmid, host);
  const nama = cekNamaSnapshot(String(name || '').trim() || namaSnapshotBawaan());
  const upid = await panggil('POST', `/nodes/${g.node}/${g.type}/${g.vmid}/snapshot`, { snapname: nama, description: String(description || '').slice(0, 200) }, { timeout: 60000 }, host);
  kosongkanBackup(host);
  return { upid, name: nama, guest: g };
};

const rollbackSnapshot = async (vmid, name, host = 'utama') => {
  const g = await cariGuest(vmid, host);
  if (g.protected) {
    throw Object.assign(new Error(g.is_self
      ? 'Container ini menjalankan panel yang sedang Anda buka. Rollback snapshot-nya dari sini akan memutus panel. Lakukan dari Proxmox langsung.'
      : `${g.name} ditandai terlindungi (PROXMOX_PROTECTED_VMIDS) sehingga tidak bisa di-rollback dari panel.`), { status: 400 });
  }
  const nama = cekNamaSnapshot(name);
  const upid = await panggil('POST', `/nodes/${g.node}/${g.type}/${g.vmid}/snapshot/${encodeURIComponent(nama)}/rollback`, g.status === 'running' ? { start: 1 } : null, { timeout: 60000 }, host);
  cacheRingkasan.delete(host);
  kosongkanBackup(host);
  return { upid, guest: g };
};

const deleteSnapshot = async (vmid, name, host = 'utama') => {
  const g = await cariGuest(vmid, host);
  const nama = cekNamaSnapshot(name);
  const upid = await panggil('DELETE', `/nodes/${g.node}/${g.type}/${g.vmid}/snapshot/${encodeURIComponent(nama)}`, null, { timeout: 60000 }, host);
  kosongkanBackup(host);
  return { upid, guest: g };
};

const createVzdump = async (vmid, { storage, notes } = {}, host = 'utama') => {
  const g = await cariGuest(vmid, host);
  const { backup_storages: daftar } = await listBackups({}, host);
  if (!daftar.some((s) => s.storage === storage && s.node === g.node)) {
    throw Object.assign(new Error('Storage backup tidak valid untuk node ini'), { status: 400 });
  }
  const catatan = String(notes || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200) || 'Dari panel DPMD';
  const upid = await panggil('POST', `/nodes/${g.node}/vzdump`, { vmid: g.vmid, storage, mode: 'snapshot', compress: 'zstd', 'notes-template': catatan }, { timeout: 60000 }, host);
  kosongkanBackup(host);
  return { upid, guest: g };
};

const deleteBackupVolume = async (volid, host = 'utama') => {
  // Hanya volume yang terdaftar sebagai content=backup yang boleh dihapus.
  await listBackups({ segar: true }, host);
  const v = (volumeBackup.get(host) || []).find((x) => x.volid === volid);
  if (!volid || !v) throw Object.assign(new Error('Berkas backup tidak ditemukan'), { status: 404 });
  await panggil('DELETE', `/nodes/${v.node}/storage/${encodeURIComponent(v.storage)}/content/${encodeURIComponent(v.volid)}`, null, { timeout: 60000 }, host);
  kosongkanBackup(host);
  return { ok: true };
};

const testConnection = async (host = 'utama') => {
  const v = await panggil('GET', '/version', null, undefined, host);
  return { version: v?.version, release: v?.release, repoid: v?.repoid };
};

let started = false;
const start = () => {
  if (started) return;
  const aktif = daftarHost().filter((h) => h.configured);
  if (!aktif.length) return;
  started = true;
  // Dicek di latar supaya peringatan (aplikasi mati, disk penuh) muncul
  // walau halaman tidak sedang dibuka. Tiap host punya alert api sendiri.
  for (const { kode } of aktif) {
    const kunciApi = `${awalan(kode)}:api`;
    const judul = kode === 'utama' ? 'Proxmox tidak terjangkau' : `Proxmox ${kode} tidak terjangkau`;
    const cek = () => getOverview(kode).catch((e) => {
      alerts.raise(kunciApi, { level: 'warning', kategori: 'proxmox', title: judul, message: e.message });
    }).then((r) => { if (r) alerts.clear(kunciApi); });
    setTimeout(cek, 25000).unref();
    setInterval(cek, 2 * 60000).unref();
  }
  logger.info('🖥️  Integrasi Proxmox aktif');
};

module.exports = {
  isConfigured,
  daftarHost,
  getConfigInfo: (host = 'utama') => {
    const c = cfg(host);
    return { kode: c.kode, label: c.label, configured: isConfigured(host), url: c.url || null, token_id: c.tokenId || null, verify_tls: c.verify, self_vmid: c.selfVmid, protected: c.protected };
  },
  testConnection,
  getOverview,
  getGuest,
  getRrd,
  getTasks,
  powerAction,
  resizeDisk,
  updateResources,
  listBackups,
  createSnapshot,
  rollbackSnapshot,
  deleteSnapshot,
  createVzdump,
  deleteBackupVolume,
  start,
  uraiDisk,
};
