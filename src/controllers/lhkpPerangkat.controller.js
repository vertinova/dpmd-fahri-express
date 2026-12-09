/**
 * LHKP (Laporan Hasil Kinerja) perangkat desa, dikirim & diperiksa PER HARI.
 * Perangkat mengisi kegiatan harian (foto bukti wajib) lalu mengirim satu hari (semua kegiatan
 * pada tanggal itu); status ada di tiap kegiatan. Operator desa (izin Aparatur Desa)
 * menyetujui/menolak per hari, lalu meneruskan yang disetujui ke DPMD (per bulan, diteruskan_at);
 * Bidang Pemerintahan Desa hanya melihat & mencetak yang sudah diteruskan.
 * SQL mentah lewat config/sqlMentah, gaya sama dengan cuti perangkat.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const prisma = require('../config/prisma');
const logger = require('../utils/logger');
const PushNotificationService = require('../services/pushNotificationService');
const { kueri, jalankan } = require('../config/sqlMentah');

const NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const BISA_DIUBAH = ['draft', 'ditolak'];
const PESAN_TERKUNCI = 'Kegiatan ini sudah dikirim atau disetujui, tidak bisa diubah';
const PESAN_SUDAH_DITERUSKAN = 'LHKP bulan ini sudah dikirim ke DPMD, tidak bisa dibatalkan';
const FOTO_DIR = path.join(__dirname, '../../storage/uploads/lhkp-perangkat');
const FOTO_MAKS_BYTE = 3 * 1024 * 1024;
const JENIS_FOTO = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const SELECT_LHKP = `SELECT "id", "user_id", "tahun", "bulan", "diteruskan_at" FROM "lhkp_perangkat"`;
// Penjaga balapan: kegiatan hanya boleh diubah/dihapus selama statusnya draft/ditolak.
const KEGIATAN_TERBUKA = `"lhkp_perangkat_kegiatan"."status" IN ('draft', 'ditolak')`;

class GalatFoto extends Error {}

const gagal = (res, kode, message) => res.status(kode).json({ success: false, message });
const hariIniWib = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

/** Status ringkas sebulan dari jumlah hari per status kegiatan; yang perlu tindakan operator didahulukan. */
function statusBulan(h) {
  if (h.dikirim) return 'dikirim';
  if (h.ditolak) return 'ditolak';
  if (h.draft) return 'draft';
  if (h.disetujui) return 'disetujui';
  return 'belum';
}
const tanggalPanjang = (t) => new Date(`${t}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** { tahun, bulan } dari query/body, atau null bila tidak sah. */
function bacaPeriode(src) {
  const tahun = Number(src?.tahun);
  const bulan = Number(src?.bulan);
  if (!Number.isInteger(tahun) || tahun < 2020 || tahun > 2100 || !Number.isInteger(bulan) || bulan < 1 || bulan > 12) return null;
  return { tahun, bulan };
}

/** Validasi format tanggal YYYY-MM-DD yang sah. Mengembalikan { tanggal } atau { error }. */
function bacaTanggal(str) {
  const tanggal = String(str || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(`${tanggal}T00:00:00Z`))
    || new Date(`${tanggal}T00:00:00Z`).toISOString().slice(0, 10) !== tanggal) {
    return { error: 'Tanggal tidak sah' };
  }
  return { tanggal };
}

/** Validasi isian kegiatan. Mengembalikan { data } atau { error }. */
function bacaKegiatan(body) {
  const { tanggal, error: galatTanggal } = bacaTanggal(body?.tanggal);
  if (galatTanggal) return { error: galatTanggal };
  if (tanggal > hariIniWib()) return { error: 'Tanggal kegiatan tidak boleh di masa depan' };

  const uraian = String(body?.uraian || '').trim();
  if (!uraian) return { error: 'Uraian kegiatan wajib diisi' };
  if (uraian.length > 2000) return { error: 'Uraian kegiatan maksimal 2000 karakter' };

  const hasil = String(body?.hasil || '').trim();
  const satuan = String(body?.satuan || '').trim();
  if (hasil.length > 255) return { error: 'Hasil maksimal 255 karakter' };
  if (satuan.length > 50) return { error: 'Satuan maksimal 50 karakter' };

  let volume = null;
  if (body?.volume !== undefined && body?.volume !== null && body?.volume !== '') {
    volume = Number(body.volume);
    if (!Number.isInteger(volume) || volume < 0 || volume > 1000000) return { error: 'Volume harus bilangan bulat ≥ 0' };
  }
  return { data: { tanggal, uraian, hasil: hasil || null, volume, satuan: satuan || null } };
}

/** Simpan foto bukti (data URL base64). Isi berkas dicocokkan, tipe dari klien tidak dipercaya. */
function simpanFoto(dataUrl, userId) {
  const cocok = /^data:([\w/+.-]+);base64,([\s\S]+)$/.exec(String(dataUrl || ''));
  const ext = cocok && JENIS_FOTO[cocok[1]];
  if (!ext) throw new GalatFoto('Foto bukti harus berupa gambar JPG/PNG/WEBP.');
  const buffer = Buffer.from(cocok[2], 'base64');
  if (!buffer.length || buffer.length > FOTO_MAKS_BYTE) throw new GalatFoto('Ukuran foto maksimal 3 MB.');
  const tanda = {
    jpg: buffer[0] === 0xff && buffer[1] === 0xd8,
    png: buffer.toString('hex', 0, 4) === '89504e47',
    webp: buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP',
  }[ext];
  if (!tanda) throw new GalatFoto('Isi berkas foto tidak sesuai jenisnya.');

  fs.mkdirSync(FOTO_DIR, { recursive: true });
  const nama = `${userId}_${crypto.randomBytes(16).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(FOTO_DIR, nama), buffer);
  return `uploads/lhkp-perangkat/${nama}`;
}

function hapusFoto(rel) {
  if (!String(rel || '').startsWith('uploads/lhkp-perangkat/')) return;
  fs.unlink(path.join(FOTO_DIR, path.basename(rel)), () => {});
}

/** Presensi sebulan: jumlah per status + status per tanggal. */
async function presensiBulan(userId, { tahun, bulan }) {
  const baris = await prisma.absensi_pegawai.findMany({
    where: {
      user_id: BigInt(userId),
      tanggal: { gte: new Date(Date.UTC(tahun, bulan - 1, 1)), lt: new Date(Date.UTC(tahun, bulan, 1)) },
    },
    select: { tanggal: true, status: true },
  });
  const ringkasan = { hadir: 0, dinas_luar: 0, izin: 0, sakit: 0, cuti: 0, alpha: 0 };
  const harian = {};
  for (const b of baris) {
    if (b.status in ringkasan) ringkasan[b.status] += 1;
    harian[b.tanggal.toISOString().slice(0, 10)] = b.status;
  }
  return { ringkasan, harian };
}

/** Bentuk identitas perangkat dari user hasil ambilUserPD (sudah dipetakan). */
const infoPerangkat = (u) => ({
  user_id: String(u.id),
  nama: u.pegawai?.nama_pegawai || u.name,
  nipd: u.pegawai?.nip || null,
  jabatan: u.pegawai?.jabatan || null,
  avatar: u.avatar || null,
  desa: u.desa?.nama || null,
  kecamatan: u.desa?.kecamatan?.nama || null,
});

const bantu = () => require('./absensi.controller').bantuPerangkat;

/** Detail satu laporan (lhkp boleh null = belum ada baris, tampil sebagai draft kosong). */
async function susunDetail(userId, periode, lhkp, { hanyaDisetujui = false } = {}) {
  const { ambilUserPD } = bantu();
  const [[u], kegiatan, pres] = await Promise.all([
    ambilUserPD({ id: BigInt(userId) }),
    lhkp
      ? kueri(
        `SELECT "id", TO_CHAR("tanggal", 'YYYY-MM-DD') AS "tanggal", "uraian", "hasil", "volume", "satuan", "foto", "status", "dikirim_at", "catatan", "diputus_at" FROM "lhkp_perangkat_kegiatan" WHERE "lhkp_id" = ?${hanyaDisetujui ? ` AND "status" = 'disetujui'` : ''} ORDER BY "tanggal", "id"`,
        [String(lhkp.id)],
      )
      : [],
    presensiBulan(userId, periode),
  ]);
  // Jumlah hari (tanggal unik) per status.
  const h = { draft: 0, dikirim: 0, disetujui: 0, ditolak: 0 };
  const sudah = new Set();
  for (const k of kegiatan) {
    const kunci = `${k.status}|${k.tanggal}`;
    if (!sudah.has(kunci) && k.status in h) h[k.status] += 1;
    sudah.add(kunci);
  }
  return {
    id: lhkp ? String(lhkp.id) : null,
    tahun: periode.tahun,
    bulan: periode.bulan,
    status: statusBulan(h),
    hari: h,
    diteruskan_at: lhkp?.diteruskan_at || null,
    perangkat: u ? infoPerangkat(u) : null,
    kegiatan: kegiatan.map((k) => ({ ...k, id: String(k.id) })),
    presensi: pres.ringkasan,
    presensi_harian: pres.harian,
  };
}

/** Push + lonceng ke operator desa (izin aparatur-desa) dari desa si perangkat. Galat ditelan pemanggil. */
async function kabariOperator(userId, tanggal) {
  const { ambilUserPD } = bantu();
  const [u] = await ambilUserPD({ id: BigInt(userId) });
  if (!u?.desa_id) return;
  const { getDesaPermissions } = require('../middlewares/desaPermission');
  const operator = await prisma.users.findMany({ where: { role: 'desa', desa_id: u.desa_id, is_active: true }, select: { id: true } });
  const penerima = [];
  for (const o of operator) {
    if ((await getDesaPermissions(o.id)).includes('aparatur-desa')) penerima.push(Number(o.id));
  }
  if (!penerima.length) return;
  const payload = {
    title: 'LHKP perangkat desa',
    body: `${infoPerangkat(u).nama} mengirim LHKP ${tanggalPanjang(tanggal)}. Mohon diperiksa.`,
    icon: '/logo-192.png', badge: '/logo-96.png', tag: 'lhkp_perangkat',
    data: { type: 'lhkp_perangkat', url: '/desa/lhkp-perangkat' },
  };
  await PushNotificationService.storeNotifications(penerima, payload);
  await PushNotificationService.sendToMultipleUsers(penerima, payload);
}

/** Push ke perangkat saat laporannya diputus. Galat ditelan pemanggil. */
async function kabariPerangkat(lhkp, status, catatan, daftarTanggal) {
  const label = daftarTanggal.length === 1
    ? tanggalPanjang(daftarTanggal[0])
    : `${daftarTanggal.length} hari (${NAMA_BULAN[lhkp.bulan - 1]} ${lhkp.tahun})`;
  const judul = { disetujui: 'LHKP disetujui', ditolak: 'LHKP ditolak', dibatalkan: 'Persetujuan LHKP dibatalkan' };
  const isi = {
    disetujui: `LHKP ${label} Anda disetujui.${catatan ? ` Catatan: ${catatan}` : ''}`,
    ditolak: `LHKP ${label} Anda ditolak: ${catatan}. Perbaiki lalu kirim ulang.`,
    dibatalkan: `Persetujuan LHKP ${label} dibatalkan operator desa dan akan diperiksa ulang.`,
  };
  const payload = {
    title: judul[status],
    body: isi[status],
    icon: '/logo-192.png', badge: '/logo-96.png', tag: 'lhkp_perangkat',
    data: { type: 'lhkp_perangkat', url: '/presensi-desa?tab=lhkp' },
  };
  await PushNotificationService.storeNotifications([lhkp.user_id], payload);
  await PushNotificationService.sendToUser(Number(lhkp.user_id), payload);
}

/** Kegiatan milik perangkat (beserta statusnya), atau undefined. */
const cariKegiatanSaya = async (id, userId) => {
  const [k] = await kueri(
    `SELECT k."id", k."foto", k."status", l."user_id", l."tahun", l."bulan" FROM "lhkp_perangkat_kegiatan" k JOIN "lhkp_perangkat" l ON l."id" = k."lhkp_id" WHERE k."id" = ?`,
    [id],
  );
  return k && String(k.user_id) === String(userId) ? k : undefined;
};

const lhkpController = {
  // ── Perangkat desa ────────────────────────────────────────────────────────

  /** GET /lhkp?tahun&bulan */
  async lhkpSaya(req, res) {
    try {
      const periode = bacaPeriode(req.query);
      if (!periode) return gagal(res, 422, 'Periode tidak sah');
      const userId = String(req.user.id);
      const [lhkp] = await kueri(`${SELECT_LHKP} WHERE "user_id" = ? AND "tahun" = ? AND "bulan" = ?`, [userId, periode.tahun, periode.bulan]);
      return res.json({ success: true, data: await susunDetail(userId, periode, lhkp || null) });
    } catch (error) {
      logger.error('[LHKP] Muat LHKP saya error:', error);
      return gagal(res, 500, 'Gagal memuat LHKP');
    }
  },

  /** POST /lhkp/kegiatan  Body: { tanggal, uraian, hasil?, volume?, satuan?, foto } */
  async tambahKegiatan(req, res) {
    let foto = null;
    try {
      const { data, error } = bacaKegiatan(req.body);
      if (error) return gagal(res, 422, error);
      if (!req.body?.foto) return gagal(res, 422, 'Foto bukti kegiatan wajib dilampirkan');
      const userId = String(req.user.id);
      const tahun = Number(data.tanggal.slice(0, 4));
      const bulan = Number(data.tanggal.slice(5, 7));

      const [lhkp] = await kueri(
        `INSERT INTO "lhkp_perangkat" ("user_id", "tahun", "bulan") VALUES (?, ?, ?) ON CONFLICT ("user_id", "tahun", "bulan") DO UPDATE SET "updated_at" = "lhkp_perangkat"."updated_at" RETURNING "id"`,
        [userId, tahun, bulan],
      );

      try {
        foto = simpanFoto(req.body.foto, userId);
      } catch (err) {
        if (err instanceof GalatFoto) return gagal(res, 422, err.message);
        throw err;
      }
      const [baru] = await kueri(
        `INSERT INTO "lhkp_perangkat_kegiatan" ("lhkp_id", "tanggal", "uraian", "hasil", "volume", "satuan", "foto") VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING "id"`,
        [String(lhkp.id), data.tanggal, data.uraian, data.hasil, data.volume, data.satuan, foto],
      );
      return res.status(201).json({ success: true, message: 'Kegiatan disimpan', data: { id: String(baru.id), foto } });
    } catch (error) {
      hapusFoto(foto);
      logger.error('[LHKP] Tambah kegiatan error:', error);
      return gagal(res, 500, 'Gagal menyimpan kegiatan');
    }
  },

  /** PUT /lhkp/kegiatan/:id  Body: { tanggal, uraian, hasil?, volume?, satuan?, foto? } */
  async ubahKegiatan(req, res) {
    let fotoBaru = null;
    try {
      const id = String(req.params.id || '');
      if (!/^\d+$/.test(id)) return gagal(res, 400, 'ID kegiatan tidak valid');
      const k = await cariKegiatanSaya(id, req.user.id);
      if (!k) return gagal(res, 404, 'Kegiatan tidak ditemukan');
      if (!BISA_DIUBAH.includes(k.status)) return gagal(res, 409, PESAN_TERKUNCI);

      const { data, error } = bacaKegiatan(req.body);
      if (error) return gagal(res, 422, error);
      if (Number(data.tanggal.slice(0, 4)) !== k.tahun || Number(data.tanggal.slice(5, 7)) !== k.bulan) {
        return gagal(res, 422, 'Tanggal harus tetap di bulan yang sama');
      }
      if (req.body?.foto === null) return gagal(res, 422, 'Foto bukti kegiatan wajib dilampirkan');
      if (req.body?.foto) {
        try {
          fotoBaru = simpanFoto(req.body.foto, String(req.user.id));
        } catch (err) {
          if (err instanceof GalatFoto) return gagal(res, 422, err.message);
          throw err;
        }
      }

      const n = await jalankan(
        `UPDATE "lhkp_perangkat_kegiatan" SET "tanggal" = ?, "uraian" = ?, "hasil" = ?, "volume" = ?, "satuan" = ?, "foto" = ?, "updated_at" = CURRENT_TIMESTAMP(0) WHERE "id" = ? AND ${KEGIATAN_TERBUKA}`,
        [data.tanggal, data.uraian, data.hasil, data.volume, data.satuan, fotoBaru || k.foto, id],
      );
      if (!n) {
        hapusFoto(fotoBaru);
        return gagal(res, 409, PESAN_TERKUNCI);
      }
      if (fotoBaru) hapusFoto(k.foto);
      return res.json({ success: true, message: 'Kegiatan diperbarui' });
    } catch (error) {
      hapusFoto(fotoBaru);
      logger.error('[LHKP] Ubah kegiatan error:', error);
      return gagal(res, 500, 'Gagal memperbarui kegiatan');
    }
  },

  /** DELETE /lhkp/kegiatan/:id */
  async hapusKegiatan(req, res) {
    try {
      const id = String(req.params.id || '');
      if (!/^\d+$/.test(id)) return gagal(res, 400, 'ID kegiatan tidak valid');
      const k = await cariKegiatanSaya(id, req.user.id);
      if (!k) return gagal(res, 404, 'Kegiatan tidak ditemukan');
      if (!BISA_DIUBAH.includes(k.status)) return gagal(res, 409, PESAN_TERKUNCI);
      const n = await jalankan(`DELETE FROM "lhkp_perangkat_kegiatan" WHERE "id" = ? AND ${KEGIATAN_TERBUKA}`, [id]);
      if (!n) return gagal(res, 409, PESAN_TERKUNCI);
      hapusFoto(k.foto);
      return res.json({ success: true, message: 'Kegiatan dihapus' });
    } catch (error) {
      logger.error('[LHKP] Hapus kegiatan error:', error);
      return gagal(res, 500, 'Gagal menghapus kegiatan');
    }
  },

  /** POST /lhkp/kirim  Body: { tanggal } — kirim semua kegiatan draft/ditolak pada tanggal itu. */
  async kirimLhkp(req, res) {
    try {
      const { tanggal, error } = bacaTanggal(req.body?.tanggal);
      if (error) return gagal(res, 422, error);
      if (tanggal > hariIniWib()) return gagal(res, 422, 'Tanggal tidak boleh di masa depan');
      const userId = String(req.user.id);
      const n = await jalankan(
        `UPDATE "lhkp_perangkat_kegiatan" SET "status" = 'dikirim', "dikirim_at" = CURRENT_TIMESTAMP(0), "catatan" = NULL, "diputus_oleh" = NULL, "diputus_at" = NULL, "updated_at" = CURRENT_TIMESTAMP(0) WHERE "tanggal" = ? AND "status" IN ('draft', 'ditolak') AND "lhkp_id" IN (SELECT "id" FROM "lhkp_perangkat" WHERE "user_id" = ?)`,
        [tanggal, userId],
      );
      if (!n) return gagal(res, 422, 'Tidak ada kegiatan yang perlu dikirim pada tanggal ini');
      kabariOperator(userId, tanggal).catch((e) => logger.warn('[LHKP] Notifikasi ke operator gagal:', e));
      return res.json({ success: true, message: `LHKP ${tanggalPanjang(tanggal)} terkirim dan menunggu pemeriksaan operator desa.`, data: { jumlah: n } });
    } catch (error) {
      logger.error('[LHKP] Kirim LHKP error:', error);
      return gagal(res, 500, 'Gagal mengirim LHKP');
    }
  },

  /** POST /lhkp/batal  Body: { tanggal } — kembalikan hari terkirim/disetujui ke draft, selama belum diteruskan ke DPMD. */
  async batalkanLhkp(req, res) {
    try {
      const { tanggal, error } = bacaTanggal(req.body?.tanggal);
      if (error) return gagal(res, 422, error);
      const userId = String(req.user.id);
      const n = await jalankan(
        `UPDATE "lhkp_perangkat_kegiatan" SET "status" = 'draft', "dikirim_at" = NULL, "catatan" = NULL, "diputus_oleh" = NULL, "diputus_at" = NULL, "updated_at" = CURRENT_TIMESTAMP(0) WHERE "tanggal" = ? AND "status" IN ('dikirim', 'disetujui') AND "lhkp_id" IN (SELECT "id" FROM "lhkp_perangkat" WHERE "user_id" = ? AND "diteruskan_at" IS NULL)`,
        [tanggal, userId],
      );
      if (!n) {
        const [l] = await kueri(
          `SELECT "diteruskan_at" FROM "lhkp_perangkat" WHERE "user_id" = ? AND "tahun" = ? AND "bulan" = ?`,
          [userId, Number(tanggal.slice(0, 4)), Number(tanggal.slice(5, 7))],
        );
        if (l?.diteruskan_at) return gagal(res, 409, PESAN_SUDAH_DITERUSKAN);
        return gagal(res, 422, 'Tidak ada kegiatan terkirim atau disetujui pada tanggal ini');
      }
      return res.json({ success: true, message: `LHKP ${tanggalPanjang(tanggal)} dibatalkan dan kembali menjadi draft.`, data: { jumlah: n } });
    } catch (error) {
      logger.error('[LHKP] Batalkan LHKP error:', error);
      return gagal(res, 500, 'Gagal membatalkan LHKP');
    }
  },

  // ── Operator desa / Bidang Pemdes ─────────────────────────────────────────

  /** POST /admin/lhkp/:id/batal  Body: { tanggal } — batalkan persetujuan satu hari, selama belum diteruskan ke DPMD. */
  async batalkanAdmin(req, res) {
    try {
      if (!req.operatorDesa) return gagal(res, 403, 'Hanya operator desa yang membatalkan persetujuan LHKP');
      const id = String(req.params.id || '');
      if (!/^\d+$/.test(id)) return gagal(res, 400, 'ID LHKP tidak valid');
      const { tanggal, error } = bacaTanggal(req.body?.tanggal);
      if (error) return gagal(res, 422, error);
      const [l] = await kueri(`${SELECT_LHKP} WHERE "id" = ?`, [id]);
      if (!l || !(await bantu().sasaranSesuai(req, l.user_id))) return gagal(res, 404, 'LHKP tidak ditemukan');
      if (l.diteruskan_at) return gagal(res, 409, PESAN_SUDAH_DITERUSKAN);
      // EXISTS = penjaga balapan dengan teruskanAdmin.
      const n = await jalankan(
        `UPDATE "lhkp_perangkat_kegiatan" SET "status" = 'dikirim', "catatan" = NULL, "diputus_oleh" = NULL, "diputus_at" = NULL, "updated_at" = CURRENT_TIMESTAMP(0) WHERE "lhkp_id" = ? AND "tanggal" = ? AND "status" = 'disetujui' AND EXISTS (SELECT 1 FROM "lhkp_perangkat" l WHERE l."id" = "lhkp_perangkat_kegiatan"."lhkp_id" AND l."diteruskan_at" IS NULL)`,
        [id, tanggal],
      );
      if (!n) return gagal(res, 409, 'Tidak ada kegiatan disetujui pada tanggal ini');
      kabariPerangkat(l, 'dibatalkan', '', [tanggal]).catch((e) => logger.warn('[LHKP] Notifikasi ke perangkat gagal:', e));
      return res.json({ success: true, message: 'Persetujuan dibatalkan, hari itu kembali menunggu pemeriksaan' });
    } catch (error) {
      logger.error('[LHKP] Batalkan admin error:', error);
      return gagal(res, 500, 'Gagal membatalkan persetujuan LHKP');
    }
  },

  /** GET /admin/lhkp?tahun&bulan[&desa_id|kecamatan_id] */
  async daftarAdmin(req, res) {
    try {
      const periode = bacaPeriode(req.query);
      if (!periode) return gagal(res, 422, 'Periode tidak sah');
      const operator = !!req.operatorDesa;
      const { filterAdmin, ambilUserPD } = bantu();
      const { userWhere, error } = await filterAdmin(req);
      if (error) return gagal(res, 400, error);
      const users = await ambilUserPD(userWhere);
      const peta = new Map();
      if (users.length) {
        const rows = await kueri(
          `SELECT l."id", l."user_id", l."diteruskan_at", COUNT(k."id") AS "jumlah_kegiatan", COUNT(k."id") FILTER (WHERE k."status" = 'disetujui') AS "jumlah_disetujui", COUNT(DISTINCT k."tanggal") FILTER (WHERE k."status" = 'draft') AS "h_draft", COUNT(DISTINCT k."tanggal") FILTER (WHERE k."status" = 'dikirim') AS "h_dikirim", COUNT(DISTINCT k."tanggal") FILTER (WHERE k."status" = 'disetujui') AS "h_disetujui", COUNT(DISTINCT k."tanggal") FILTER (WHERE k."status" = 'ditolak') AS "h_ditolak", MAX(k."dikirim_at") AS "dikirim_at" FROM "lhkp_perangkat" l LEFT JOIN "lhkp_perangkat_kegiatan" k ON k."lhkp_id" = l."id" WHERE l."tahun" = ? AND l."bulan" = ? AND l."user_id" IN (${users.map(() => '?').join(', ')}) GROUP BY l."id"`,
          [periode.tahun, periode.bulan, ...users.map((u) => String(u.id))],
        );
        for (const r of rows) peta.set(String(r.user_id), r);
      }
      let data = users.map((u) => {
        const l = peta.get(String(u.id));
        const hari = {
          draft: Number(l?.h_draft || 0),
          dikirim: Number(l?.h_dikirim || 0),
          disetujui: Number(l?.h_disetujui || 0),
          ditolak: Number(l?.h_ditolak || 0),
        };
        return {
          ...infoPerangkat(u),
          lhkp_id: l ? String(l.id) : null,
          status: statusBulan(hari),
          hari,
          jumlah_kegiatan: l ? Number(operator ? l.jumlah_kegiatan : l.jumlah_disetujui) : 0,
          dikirim_at: l?.dikirim_at || null,
          diteruskan_at: l?.diteruskan_at || null,
        };
      });
      if (!operator) data = data.filter((d) => d.diteruskan_at);
      return res.json({
        success: true,
        data,
        meta: {
          peran: operator ? 'operator' : 'pemdes',
          siap_diteruskan: data.filter((d) => d.hari.disetujui > 0 && !d.diteruskan_at).length,
          hari_menunggu: data.reduce((jml, d) => jml + d.hari.dikirim, 0),
        },
      });
    } catch (error) {
      logger.error('[LHKP] Daftar admin error:', error);
      return gagal(res, 500, 'Gagal memuat daftar LHKP');
    }
  },

  /** GET /admin/lhkp/semua?tahun&bulan — seluruh laporan berkegiatan di cakupan, untuk cetak massal. */
  async semuaAdmin(req, res) {
    try {
      const periode = bacaPeriode(req.query);
      if (!periode) return gagal(res, 422, 'Periode tidak sah');
      const { filterAdmin, ambilUserPD } = bantu();
      const { userWhere, error } = await filterAdmin(req);
      if (error) return gagal(res, 400, error);
      const users = await ambilUserPD(userWhere);
      if (!users.length) return res.json({ success: true, data: [] });
      const rows = await kueri(
        `${SELECT_LHKP} WHERE "tahun" = ? AND "bulan" = ? AND "user_id" IN (${users.map(() => '?').join(', ')}) AND EXISTS (SELECT 1 FROM "lhkp_perangkat_kegiatan" k WHERE k."lhkp_id" = "lhkp_perangkat"."id"${req.operatorDesa ? '' : ` AND k."status" = 'disetujui'`})${req.operatorDesa ? '' : ' AND "diteruskan_at" IS NOT NULL'}`,
        [periode.tahun, periode.bulan, ...users.map((u) => String(u.id))],
      );
      const data = await Promise.all(rows.map((l) => susunDetail(l.user_id, periode, l, { hanyaDisetujui: !req.operatorDesa })));
      data.sort((a, b) => String(a.perangkat?.nama).localeCompare(String(b.perangkat?.nama), 'id'));
      return res.json({ success: true, data });
    } catch (error) {
      logger.error('[LHKP] Semua admin error:', error);
      return gagal(res, 500, 'Gagal memuat LHKP');
    }
  },

  /** GET /admin/lhkp/:id */
  async detailAdmin(req, res) {
    try {
      const id = String(req.params.id || '');
      if (!/^\d+$/.test(id)) return gagal(res, 400, 'ID LHKP tidak valid');
      const [l] = await kueri(`${SELECT_LHKP} WHERE "id" = ?`, [id]);
      if (!l || !(await bantu().sasaranSesuai(req, l.user_id)) || (!req.operatorDesa && !l.diteruskan_at)) {
        return gagal(res, 404, 'LHKP tidak ditemukan');
      }
      return res.json({ success: true, data: await susunDetail(l.user_id, { tahun: l.tahun, bulan: l.bulan }, l, { hanyaDisetujui: !req.operatorDesa }) });
    } catch (error) {
      logger.error('[LHKP] Detail admin error:', error);
      return gagal(res, 500, 'Gagal memuat LHKP');
    }
  },

  /** POST /admin/lhkp/:id/putuskan  Body: { keputusan: 'setujui'|'tolak', catatan?, tanggal? } — tanpa tanggal: semua hari yang dikirim. */
  async putuskanAdmin(req, res) {
    try {
      if (!req.operatorDesa) return gagal(res, 403, 'Hanya operator desa yang memeriksa LHKP perangkat desanya');
      const id = String(req.params.id || '');
      const { keputusan } = req.body || {};
      const catatan = String(req.body?.catatan || '').trim();
      if (!/^\d+$/.test(id)) return gagal(res, 400, 'ID LHKP tidak valid');
      if (!['setujui', 'tolak'].includes(keputusan)) return gagal(res, 422, 'Keputusan harus setujui atau tolak');
      if (keputusan === 'tolak' && !catatan) return gagal(res, 422, 'Alasan penolakan wajib diisi');
      if (catatan.length > 2000) return gagal(res, 422, 'Catatan maksimal 2000 karakter');
      let tanggal = null;
      if (req.body?.tanggal) {
        const t = bacaTanggal(req.body.tanggal);
        if (t.error) return gagal(res, 422, t.error);
        tanggal = t.tanggal;
      }

      const [l] = await kueri(`${SELECT_LHKP} WHERE "id" = ?`, [id]);
      if (!l || !(await bantu().sasaranSesuai(req, l.user_id))) return gagal(res, 404, 'LHKP tidak ditemukan');

      const status = keputusan === 'setujui' ? 'disetujui' : 'ditolak';
      const baris = await kueri(
        `UPDATE "lhkp_perangkat_kegiatan" SET "status" = ?, "catatan" = ?, "diputus_oleh" = ?, "diputus_at" = CURRENT_TIMESTAMP(0), "updated_at" = CURRENT_TIMESTAMP(0) WHERE "lhkp_id" = ? AND "status" = 'dikirim' ${tanggal ? 'AND "tanggal" = ?' : ''} RETURNING TO_CHAR("tanggal", 'YYYY-MM-DD') AS "tanggal"`,
        [status, catatan || null, String(req.user.id), id, ...(tanggal ? [tanggal] : [])],
      );
      if (!baris.length) return gagal(res, 409, 'Tidak ada kegiatan yang menunggu pemeriksaan');
      const daftarTanggal = [...new Set(baris.map((b) => b.tanggal))].sort();
      kabariPerangkat(l, status, catatan, daftarTanggal).catch((e) => logger.warn('[LHKP] Notifikasi ke perangkat gagal:', e));
      return res.json({ success: true, message: `${daftarTanggal.length} hari ${status}`, data: { tanggal: daftarTanggal } });
    } catch (error) {
      logger.error('[LHKP] Putuskan error:', error);
      return gagal(res, 500, 'Gagal memutus LHKP');
    }
  },

  /** POST /admin/lhkp/teruskan  Body: { tahun, bulan } — kirim semua LHKP disetujui desa operator ke DPMD. */
  async teruskanAdmin(req, res) {
    try {
      if (!req.operatorDesa) return gagal(res, 403, 'Hanya operator desa yang mengirim LHKP ke DPMD');
      const periode = bacaPeriode(req.body);
      if (!periode) return gagal(res, 422, 'Periode tidak sah');
      const n = await jalankan(
        `UPDATE "lhkp_perangkat" SET "diteruskan_at" = CURRENT_TIMESTAMP(0), "diteruskan_oleh" = ?, "updated_at" = CURRENT_TIMESTAMP(0) WHERE "tahun" = ? AND "bulan" = ? AND EXISTS (SELECT 1 FROM "lhkp_perangkat_kegiatan" k WHERE k."lhkp_id" = "lhkp_perangkat"."id" AND k."status" = 'disetujui') AND "diteruskan_at" IS NULL AND "user_id" IN (SELECT "id" FROM "users" WHERE "desa_id" = ? AND "role" = 'perangkat_desa')`,
        [String(req.user.id), periode.tahun, periode.bulan, String(req.user.desa_id)],
      );
      if (!n) return gagal(res, 422, 'Belum ada LHKP disetujui yang belum dikirim ke DPMD');
      return res.json({ success: true, message: `${n} LHKP dikirim ke DPMD`, data: { jumlah: n } });
    } catch (error) {
      logger.error('[LHKP] Teruskan error:', error);
      return gagal(res, 500, 'Gagal mengirim LHKP ke DPMD');
    }
  },
};

module.exports = lhkpController;
module.exports.statusBulan = statusBulan; // diekspor untuk tes
