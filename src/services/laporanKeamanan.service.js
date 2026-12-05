/**
 * Laporan keamanan aplikasi (PDF) untuk Peta Ancaman: unduh rentang bebas
 * dan arsip mingguan otomatis (Senin 07.00 WIB, minggu Senin–Minggu lalu).
 *
 * Isi laporan dihitung dari server_security_events (dan tabel pendamping);
 * tidak ada bagian yang ditulis AI. Hanya ada satu cara membuat laporan,
 * `susun`, dipakai unduhan maupun arsip supaya angkanya selalu sama.
 */

const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');
const store = require('./serverStore.service');
const { EVENT_TYPES, BACKEND_ROOT } = require('../config/serverManagement');

// Di private/ (bukan storage/): storage/ disajikan express.static tanpa autentikasi.
const DIR_ARSIP = path.join(BACKEND_ROOT, 'private', 'laporan-keamanan');
const POLA_ARSIP = /^laporan-keamanan-\d{4}-\d{2}-\d{2}\.pdf$/;
const SIMPAN = 26;
const MS_HARI = 86400000;

/* -------------------------------------------------------------- tanggal -- */

const tanggalWib = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d); // YYYY-MM-DD
const geser = (tgl, hari) => new Date(Date.parse(`${tgl}T00:00:00Z`) + hari * MS_HARI).toISOString().slice(0, 10);
const fmtWaktu = (d) => `${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)} WIB`;
const fmtTgl = (tgl) => new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${tgl}T00:00:00Z`));

/**
 * `dari` 00:00 WIB sampai `sampai` 23:59:59 WIB (inklusif) → { mulai, akhir }
 * sebagai Date UTC; `akhir` eksklusif (query: created_at >= mulai AND created_at < akhir).
 */
const rentangWib = (dari, sampai) => ({
  mulai: new Date(`${dari}T00:00:00+07:00`),
  akhir: new Date(new Date(`${sampai}T00:00:00+07:00`).getTime() + MS_HARI),
});

/** Validasi masukan pengguna; melempar Error ber-status 400. */
const periksaRentang = (dari, sampai) => {
  const salah = (m) => Object.assign(new Error(m), { status: 400 });
  const sah = (t) => /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) && new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) === t;
  if (!sah(dari) || !sah(sampai)) throw salah('Format tanggal harus YYYY-MM-DD');
  if (dari > sampai) throw salah('Tanggal "dari" tidak boleh setelah "sampai"');
  if ((Date.parse(`${sampai}T00:00:00Z`) - Date.parse(`${dari}T00:00:00Z`)) / MS_HARI + 1 > 366) throw salah('Rentang maksimal 366 hari');
};

/* ----------------------------------------------------------------- data -- */

const kumpulkan = async (dari, sampai) => {
  const { mulai, akhir } = rentangWib(dari, sampai);
  const security = require('./serverSecurity.service'); // malas: hindari siklus saat dimuat
  const q = (sql, ...p) => store.query(sql, ...p);
  const w = 'e.created_at >= ? AND e.created_at < ?';
  const dasar = `FROM server_security_events e WHERE ${w}`;
  const normPath = typeof security.normalisasiPath === 'function' ? security.normalisasiPath : (p) => p;
  const n = (v) => Number(v) || 0;

  const [ringkas, harian, negara, ipTop, jenis, paths, subnet, blokir, soc] = await Promise.all([
    q(`SELECT COUNT(*) AS total, COUNT(DISTINCT e.ip_address) AS ip_unik,
              SUM(CASE WHEN e.severity = 'critical' THEN 1 ELSE 0 END) AS kritis,
              SUM(CASE WHEN e.severity = 'high' THEN 1 ELSE 0 END) AS tinggi ${dasar}`, mulai, akhir),
    q(`SELECT TO_CHAR(e.created_at + INTERVAL '7' HOUR, 'YYYY-MM-DD') AS tgl, COUNT(*) AS total,
              SUM(CASE WHEN e.severity = 'critical' THEN 1 ELSE 0 END) AS kritis,
              SUM(CASE WHEN e.severity = 'high' THEN 1 ELSE 0 END) AS tinggi ${dasar} GROUP BY 1 ORDER BY 1`, mulai, akhir),
    q(`SELECT COALESCE(g.country, 'Tidak diketahui') AS negara, COUNT(*) AS n
         FROM server_security_events e LEFT JOIN server_ip_geo g ON g.ip_address = e.ip_address
        WHERE ${w} GROUP BY 1 ORDER BY n DESC LIMIT 10`, mulai, akhir),
    q(`SELECT e.ip_address AS ip, MAX(g.country) AS negara, COUNT(*) AS n,
              SUM(CASE WHEN e.severity IN ('critical', 'high') THEN 1 ELSE 0 END) AS serius
         FROM server_security_events e LEFT JOIN server_ip_geo g ON g.ip_address = e.ip_address
        WHERE ${w} GROUP BY e.ip_address ORDER BY n DESC LIMIT 10`, mulai, akhir),
    q(`SELECT e.event_type, COUNT(*) AS n ${dasar} GROUP BY e.event_type ORDER BY n DESC LIMIT 10`, mulai, akhir),
    q(`SELECT e.path, COUNT(*) AS n ${dasar} AND e.path IS NOT NULL GROUP BY e.path ORDER BY n DESC LIMIT 500`, mulai, akhir),
    q(`SELECT subnet, COUNT(*) AS n, COUNT(DISTINCT ip_address) AS jumlah_ip FROM (
         SELECT e.ip_address,
                SPLIT_PART(e.ip_address, '.', 1) || '.' || SPLIT_PART(e.ip_address, '.', 2) || '.' || SPLIT_PART(e.ip_address, '.', 3) || '.0/24' AS subnet
           ${dasar} AND POSITION('.' IN e.ip_address) > 0) t
        GROUP BY subnet HAVING COUNT(DISTINCT ip_address) >= 3 ORDER BY jumlah_ip DESC, n DESC LIMIT 5`, mulai, akhir),
    q('SELECT auto, COUNT(*) AS n FROM server_ip_blocklist WHERE created_at >= ? AND created_at < ? GROUP BY auto', mulai, akhir).catch(() => []),
    q('SELECT COUNT(*) AS n FROM soc_insiden WHERE created_at >= ? AND created_at < ?', mulai, akhir).then((r) => n(r[0]?.n)).catch(() => null),
  ]);

  const perHari = new Map(harian.map((h) => [h.tgl, { total: n(h.total), kritis: n(h.kritis), tinggi: n(h.tinggi) }]));
  const hari = [];
  for (let t = dari; t <= sampai; t = geser(t, 1)) hari.push({ tgl: t, ...(perHari.get(t) || { total: 0, kritis: 0, tinggi: 0 }) });

  const gabung = new Map();
  for (const p of paths) {
    const k = String(normPath(p.path) || p.path);
    gabung.set(k, (gabung.get(k) || 0) + n(p.n));
  }

  return {
    dari,
    sampai,
    total: n(ringkas[0]?.total),
    ip_unik: n(ringkas[0]?.ip_unik),
    kritis: n(ringkas[0]?.kritis),
    tinggi: n(ringkas[0]?.tinggi),
    blokir_otomatis: n(blokir.find((b) => b.auto)?.n),
    blokir_manual: n(blokir.find((b) => !b.auto)?.n),
    insiden_soc: soc,
    hari,
    negara: negara.map((x) => ({ negara: x.negara, n: n(x.n) })),
    ip: ipTop.map((x) => ({ ip: x.ip, negara: x.negara || '-', n: n(x.n), serius: n(x.serius), diblokir: Boolean(security.isBlocked?.(x.ip)) })),
    jenis: jenis.map((x) => ({ label: EVENT_TYPES[x.event_type]?.label || x.event_type, n: n(x.n) })),
    sasaran: [...gabung.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([p, c]) => ({ path: p, n: c })),
    subnet: subnet.map((x) => ({ subnet: x.subnet, jumlah_ip: n(x.jumlah_ip), n: n(x.n) })),
  };
};

/* ------------------------------------------------------------------ PDF -- */

const aman = (s) => String(s ?? '').replace(/[^\x20-\x7E]/g, '?'); // Helvetica bawaan hanya Latin dasar

const render = (d, dibuat = new Date()) => new Promise((resolve, reject) => {
  const PDFDocument = require('pdfkit');
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const potongan = [];
  doc.on('data', (c) => potongan.push(c));
  doc.on('end', () => resolve(Buffer.concat(potongan)));
  doc.on('error', reject);

  const M = 40;
  const lebarIsi = doc.page.width - 2 * M;
  const batasBawah = () => doc.page.height - M - 20;
  const butuh = (tinggi) => { if (doc.y + tinggi > batasBawah()) doc.addPage(); };

  const seksi = (judul) => {
    butuh(60);
    doc.moveDown(0.8).font('Helvetica-Bold').fontSize(12).fillColor('#0f172a').text(judul, M, doc.y);
    doc.moveTo(M, doc.y + 2).lineTo(M + lebarIsi, doc.y + 2).strokeColor('#94a3b8').lineWidth(0.5).stroke();
    doc.y += 8;
  };

  // kolom: [{ judul, lebar (bobot), kanan? }]; baris: larik string
  const tabel = (kolom, baris) => {
    const bobot = kolom.reduce((a, k) => a + k.lebar, 0);
    const x = [];
    let kiri = M;
    for (const k of kolom) { x.push(kiri); kiri += (k.lebar / bobot) * lebarIsi; }
    const cetak = (sel, y, tebal) => {
      doc.font(tebal ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#0f172a');
      kolom.forEach((k, i) => {
        doc.text(aman(sel[i]), x[i], y, { width: (k.lebar / bobot) * lebarIsi - 6, align: k.kanan ? 'right' : 'left', lineBreak: false, ellipsis: true });
      });
    };
    const kepala = () => { const y = doc.y; cetak(kolom.map((k) => k.judul), y, true); doc.y = y + 14; };
    butuh(40);
    kepala();
    if (!baris.length) { doc.font('Helvetica-Oblique').fontSize(9).fillColor('#64748b').text('Tidak ada data pada periode ini.', M, doc.y); return; }
    for (const b of baris) {
      if (doc.y + 14 > batasBawah()) { doc.addPage(); kepala(); }
      const y = doc.y;
      cetak(b, y, false);
      doc.y = y + 14;
    }
  };

  doc.font('Helvetica-Bold').fontSize(17).fillColor('#0f172a').text('Laporan Keamanan Aplikasi — DPMD Kabupaten Bogor', M, M, { width: lebarIsi });
  doc.font('Helvetica').fontSize(10).fillColor('#334155')
    .text(`Periode: ${fmtTgl(d.dari)} s/d ${fmtTgl(d.sampai)} (WIB)`, M, doc.y + 4)
    .text(`Dibuat: ${fmtWaktu(dibuat)}`, M, doc.y + 2);

  seksi('Ringkasan');
  tabel([{ judul: 'Indikator', lebar: 3 }, { judul: 'Nilai', lebar: 1, kanan: true }], [
    ['Total kejadian terdeteksi', d.total],
    ['IP unik', d.ip_unik],
    ['Kejadian tingkat kritis', d.kritis],
    ['Kejadian tingkat tinggi', d.tinggi],
    ['IP/subnet diblokir otomatis (baru)', d.blokir_otomatis],
    ['IP/subnet diblokir manual (baru)', d.blokir_manual],
    ['Insiden SOC dibuka', d.insiden_soc === null ? 'tidak tersedia' : d.insiden_soc],
  ]);

  seksi('Kejadian per hari (WIB)');
  tabel([{ judul: 'Tanggal', lebar: 2 }, { judul: 'Total', lebar: 1, kanan: true }, { judul: 'Kritis', lebar: 1, kanan: true }, { judul: 'Tinggi', lebar: 1, kanan: true }],
    d.hari.map((h) => [fmtTgl(h.tgl), h.total, h.kritis, h.tinggi]));

  seksi('10 negara asal teratas');
  tabel([{ judul: 'Negara', lebar: 3 }, { judul: 'Kejadian', lebar: 1, kanan: true }], d.negara.map((x) => [x.negara, x.n]));

  seksi('10 IP teratas');
  tabel([{ judul: 'IP', lebar: 3 }, { judul: 'Negara', lebar: 3 }, { judul: 'Kejadian', lebar: 1.3, kanan: true }, { judul: 'Serius', lebar: 1.3, kanan: true }, { judul: 'Diblokir', lebar: 1.5, kanan: true }],
    d.ip.map((x) => [x.ip, x.negara, x.n, x.serius, x.diblokir ? 'ya' : 'tidak']));

  seksi('Jenis serangan teratas');
  tabel([{ judul: 'Jenis', lebar: 3 }, { judul: 'Kejadian', lebar: 1, kanan: true }], d.jenis.map((x) => [x.label, x.n]));

  seksi('10 sasaran teratas (path)');
  tabel([{ judul: 'Path', lebar: 4 }, { judul: 'Kejadian', lebar: 1, kanan: true }], d.sasaran.map((x) => [x.path, x.n]));

  seksi('Subnet /24 dengan 3 IP penyerang atau lebih (5 teratas)');
  tabel([{ judul: 'Subnet', lebar: 3 }, { judul: 'Jumlah IP', lebar: 1.3, kanan: true }, { judul: 'Kejadian', lebar: 1.3, kanan: true }], d.subnet.map((x) => [x.subnet, x.jumlah_ip, x.n]));

  butuh(50);
  doc.moveDown(1.2).font('Helvetica-Oblique').fontSize(9).fillColor('#475569')
    .text('Setiap kejadian adalah percobaan yang terdeteksi; tidak berarti penyerang berhasil masuk.', M, doc.y, { width: lebarIsi });
  doc.end();
});

const susun = async ({ dari, sampai }) => {
  periksaRentang(dari, sampai);
  const data = await kumpulkan(dari, sampai);
  return { data, buffer: await render(data) };
};

const buatLaporan = async (opsi) => (await susun(opsi)).buffer;

/* --------------------------------------------------------------- arsip -- */

const daftarArsip = () => {
  try {
    return fs.readdirSync(DIR_ARSIP)
      .filter((nama) => POLA_ARSIP.test(nama))
      .map((nama) => { const st = fs.statSync(path.join(DIR_ARSIP, nama)); return { nama, ukuran: st.size, dibuat: st.mtime.toISOString() }; })
      .sort((a, b) => b.nama.localeCompare(a.nama));
  } catch {
    return [];
  }
};

/** Jalur berkas arsip, atau null bila nama tidak sah / tidak ada (cegah path traversal). */
const pathArsip = (nama) => {
  if (!POLA_ARSIP.test(String(nama))) return null;
  const p = path.join(DIR_ARSIP, nama);
  return fs.existsSync(p) ? p : null;
};

const ringkasTeks = (d) => {
  const negara = d.negara.filter((x) => x.negara !== 'Tidak diketahui').slice(0, 3).map((x) => `${x.negara} (${x.n})`).join(', ') || '-';
  return `Laporan keamanan ${fmtTgl(d.dari)} s/d ${fmtTgl(d.sampai)}: ${d.total} kejadian dari ${d.ip_unik} IP, ${d.kritis} kritis. Negara teratas: ${negara}. ${d.blokir_otomatis + d.blokir_manual} IP/subnet diblokir.`;
};

/** Buat laporan minggu lalu (Senin–Minggu), simpan, lalu beri tahu. Dilewati bila arsipnya sudah ada. */
const buatArsipMingguan = async () => {
  const cfg = store.getConfigSync().notifications || {};
  if (cfg.weekly_report === false) return null;
  const sampai = geser(tanggalWib(), -1);
  const dari = geser(sampai, -6);
  const nama = `laporan-keamanan-${sampai}.pdf`;
  fs.mkdirSync(DIR_ARSIP, { recursive: true });
  const berkas = path.join(DIR_ARSIP, nama);
  if (fs.existsSync(berkas)) return null; // pengaman multi-instans / jalan ulang
  const { data, buffer } = await susun({ dari, sampai });
  fs.writeFileSync(berkas, buffer);
  for (const lama of daftarArsip().slice(SIMPAN)) fs.unlink(path.join(DIR_ARSIP, lama.nama), () => {});

  const ringkas = ringkasTeks(data);
  try {
    await require('./pushNotification.service').sendToRoles(['superadmin'], {
      title: 'Laporan keamanan mingguan siap',
      body: ringkas,
      data: { type: 'server_alert', url: '/superadmin/server?tab=peta-ancaman' },
    }, { userIds: cfg.push_users || [] });
  } catch (e) {
    logger.warn(`[LaporanKeamanan] Push gagal: ${e.message}`);
  }
  if (cfg.wa_aktif && (cfg.wa_nomor || []).length) {
    const hasil = await require('./serverAlerts.service').kirimWaLangsung(ringkas);
    hasil.gagal.forEach((g) => logger.warn(`[LaporanKeamanan] WA ke ${g.nomor} gagal: ${g.pesan}`));
  }
  return nama;
};

let mulaiJadwal = false;
const start = () => {
  if (mulaiJadwal) return;
  mulaiJadwal = true;
  require('node-cron').schedule('0 7 * * 1', () => {
    buatArsipMingguan().catch((e) => logger.warn(`[LaporanKeamanan] Arsip mingguan gagal: ${e.message}`));
  }, { timezone: 'Asia/Jakarta' });
};

module.exports = { buatLaporan, daftarArsip, pathArsip, start, rentangWib, periksaRentang, buatArsipMingguan, tanggalWib, geser };
