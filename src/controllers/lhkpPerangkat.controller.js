/**
 * LHKP (Laporan Hasil Kinerja bulanan) perangkat desa.
 * Perangkat mengisi kegiatan harian (foto bukti wajib) lalu mengirim laporan sebulan;
 * operator desa (izin Aparatur Desa) menyetujui/menolak, lalu mengirimnya ke DPMD;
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
const PESAN_TERKUNCI = 'LHKP bulan ini sedang diperiksa atau sudah disetujui, tidak bisa diubah';
const FOTO_DIR = path.join(__dirname, '../../storage/uploads/lhkp-perangkat');
const FOTO_MAKS_BYTE = 3 * 1024 * 1024;
const JENIS_FOTO = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const SELECT_LHKP = `SELECT "id", "user_id", "tahun", "bulan", "status", "dikirim_at", "catatan", "diputus_at", "diteruskan_at" FROM "lhkp_perangkat"`;
// Penjaga balapan: kegiatan hanya boleh diubah/dihapus selama laporannya masih draft/ditolak.
const LAPORAN_TERBUKA = `EXISTS (SELECT 1 FROM "lhkp_perangkat" l WHERE l."id" = "lhkp_perangkat_kegiatan"."lhkp_id" AND l."status" IN ('draft', 'ditolak'))`;

class GalatFoto extends Error {}

const gagal = (res, kode, message) => res.status(kode).json({ success: false, message });
const hariIniWib = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

/** { tahun, bulan } dari query/body, atau null bila tidak sah. */
function bacaPeriode(src) {
  const tahun = Number(src?.tahun);
  const bulan = Number(src?.bulan);
  if (!Number.isInteger(tahun) || tahun < 2020 || tahun > 2100 || !Number.isInteger(bulan) || bulan < 1 || bulan > 12) return null;
  return { tahun, bulan };
}

/** Validasi isian kegiatan. Mengembalikan { data } atau { error }. */
function bacaKegiatan(body) {
  const tanggal = String(body?.tanggal || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || Number.isNaN(Date.parse(`${tanggal}T00:00:00Z`))
    || new Date(`${tanggal}T00:00:00Z`).toISOString().slice(0, 10) !== tanggal) {
    return { error: 'Tanggal tidak sah' };
  }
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
async function susunDetail(userId, periode, lhkp) {
  const { ambilUserPD } = bantu();
  const [[u], kegiatan, pres] = await Promise.all([
    ambilUserPD({ id: BigInt(userId) }),
    lhkp
      ? kueri(
        `SELECT "id", TO_CHAR("tanggal", 'YYYY-MM-DD') AS "tanggal", "uraian", "hasil", "volume", "satuan", "foto" FROM "lhkp_perangkat_kegiatan" WHERE "lhkp_id" = ? ORDER BY "tanggal", "id"`,
        [String(lhkp.id)],
      )
      : [],
    presensiBulan(userId, periode),
  ]);
  return {
    id: lhkp ? String(lhkp.id) : null,
    tahun: periode.tahun,
    bulan: periode.bulan,
    status: lhkp?.status || 'draft',
    dikirim_at: lhkp?.dikirim_at || null,
    catatan: lhkp?.catatan || null,
    diputus_at: lhkp?.diputus_at || null,
    diteruskan_at: lhkp?.diteruskan_at || null,
    perangkat: u ? infoPerangkat(u) : null,
    kegiatan: kegiatan.map((k) => ({ ...k, id: String(k.id) })),
    presensi: pres.ringkasan,
    presensi_harian: pres.harian,
  };
}

/** Push + lonceng ke operator desa (izin aparatur-desa) dari desa si perangkat. Galat ditelan pemanggil. */
async function kabariOperator(userId, periode) {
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
    body: `${infoPerangkat(u).nama} mengirim LHKP ${NAMA_BULAN[periode.bulan - 1]} ${periode.tahun}. Mohon diperiksa.`,
    icon: '/logo-192.png', badge: '/logo-96.png', tag: 'lhkp_perangkat',
    data: { type: 'lhkp_perangkat', url: '/desa/lhkp-perangkat' },
  };
  await PushNotificationService.storeNotifications(penerima, payload);
  await PushNotificationService.sendToMultipleUsers(penerima, payload);
}

/** Push ke perangkat saat laporannya diputus. Galat ditelan pemanggil. */
async function kabariPerangkat(lhkp, status, catatan) {
  const periode = `${NAMA_BULAN[lhkp.bulan - 1]} ${lhkp.tahun}`;
  const payload = {
    title: status === 'disetujui' ? 'LHKP disetujui' : 'LHKP ditolak',
    body: status === 'disetujui'
      ? `LHKP ${periode} Anda disetujui.${catatan ? ` Catatan: ${catatan}` : ''}`
      : `LHKP ${periode} Anda ditolak: ${catatan}. Perbaiki lalu kirim ulang.`,
    icon: '/logo-192.png', badge: '/logo-96.png', tag: 'lhkp_perangkat',
    data: { type: 'lhkp_perangkat', url: '/presensi-desa?tab=lhkp' },
  };
  await PushNotificationService.storeNotifications([lhkp.user_id], payload);
  await PushNotificationService.sendToUser(Number(lhkp.user_id), payload);
}

/** Kegiatan milik perangkat (beserta status laporannya), atau undefined. */
const cariKegiatanSaya = async (id, userId) => {
  const [k] = await kueri(
    `SELECT k."id", k."foto", l."user_id", l."tahun", l."bulan", l."status" FROM "lhkp_perangkat_kegiatan" k JOIN "lhkp_perangkat" l ON l."id" = k."lhkp_id" WHERE k."id" = ?`,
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
        `INSERT INTO "lhkp_perangkat" ("user_id", "tahun", "bulan") VALUES (?, ?, ?) ON CONFLICT ("user_id", "tahun", "bulan") DO UPDATE SET "updated_at" = "lhkp_perangkat"."updated_at" RETURNING "id", "status"`,
        [userId, tahun, bulan],
      );
      if (!BISA_DIUBAH.includes(lhkp.status)) return gagal(res, 409, PESAN_TERKUNCI);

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
        `UPDATE "lhkp_perangkat_kegiatan" SET "tanggal" = ?, "uraian" = ?, "hasil" = ?, "volume" = ?, "satuan" = ?, "foto" = ?, "updated_at" = CURRENT_TIMESTAMP(0) WHERE "id" = ? AND ${LAPORAN_TERBUKA}`,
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
      const n = await jalankan(`DELETE FROM "lhkp_perangkat_kegiatan" WHERE "id" = ? AND ${LAPORAN_TERBUKA}`, [id]);
      if (!n) return gagal(res, 409, PESAN_TERKUNCI);
      hapusFoto(k.foto);
      return res.json({ success: true, message: 'Kegiatan dihapus' });
    } catch (error) {
      logger.error('[LHKP] Hapus kegiatan error:', error);
      return gagal(res, 500, 'Gagal menghapus kegiatan');
    }
  },

  /** POST /lhkp/kirim  Body: { tahun, bulan } */
  async kirimLhkp(req, res) {
    try {
      const periode = bacaPeriode(req.body);
      if (!periode) return gagal(res, 422, 'Periode tidak sah');
      const userId = String(req.user.id);
      const n = await jalankan(
        `UPDATE "lhkp_perangkat" SET "status" = 'dikirim', "dikirim_at" = CURRENT_TIMESTAMP(0), "updated_at" = CURRENT_TIMESTAMP(0) WHERE "user_id" = ? AND "tahun" = ? AND "bulan" = ? AND "status" IN ('draft', 'ditolak') AND EXISTS (SELECT 1 FROM "lhkp_perangkat_kegiatan" k WHERE k."lhkp_id" = "lhkp_perangkat"."id")`,
        [userId, periode.tahun, periode.bulan],
      );
      if (!n) {
        const [ada] = await kueri(
          `SELECT (SELECT COUNT(*) FROM "lhkp_perangkat_kegiatan" k WHERE k."lhkp_id" = l."id") AS "jumlah" FROM "lhkp_perangkat" l WHERE l."user_id" = ? AND l."tahun" = ? AND l."bulan" = ?`,
          [userId, periode.tahun, periode.bulan],
        );
        if (!ada || !Number(ada.jumlah)) return gagal(res, 422, 'Isi minimal satu kegiatan sebelum mengirim');
        return gagal(res, 409, 'LHKP bulan ini sudah dikirim');
      }
      kabariOperator(userId, periode).catch((e) => logger.warn('[LHKP] Notifikasi ke operator gagal:', e));
      return res.json({ success: true, message: 'LHKP terkirim dan menunggu pemeriksaan operator desa.' });
    } catch (error) {
      logger.error('[LHKP] Kirim LHKP error:', error);
      return gagal(res, 500, 'Gagal mengirim LHKP');
    }
  },

  // ── Operator desa / Bidang Pemdes ─────────────────────────────────────────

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
          `SELECT l."id", l."user_id", l."status", l."dikirim_at", l."catatan", l."diteruskan_at", (SELECT COUNT(*) FROM "lhkp_perangkat_kegiatan" k WHERE k."lhkp_id" = l."id") AS "jumlah_kegiatan" FROM "lhkp_perangkat" l WHERE l."tahun" = ? AND l."bulan" = ? AND l."user_id" IN (${users.map(() => '?').join(', ')})`,
          [periode.tahun, periode.bulan, ...users.map((u) => String(u.id))],
        );
        for (const r of rows) peta.set(String(r.user_id), r);
      }
      let data = users.map((u) => {
        const l = peta.get(String(u.id));
        return {
          ...infoPerangkat(u),
          lhkp_id: l ? String(l.id) : null,
          status: (!l || (l.status === 'draft' && Number(l.jumlah_kegiatan) === 0)) ? 'belum' : l.status,
          jumlah_kegiatan: l ? Number(l.jumlah_kegiatan) : 0,
          dikirim_at: l?.dikirim_at || null,
          diteruskan_at: l?.diteruskan_at || null,
          catatan: l?.catatan || null,
        };
      });
      if (!operator) data = data.filter((d) => d.diteruskan_at);
      return res.json({
        success: true,
        data,
        meta: { peran: operator ? 'operator' : 'pemdes', siap_diteruskan: data.filter((d) => d.status === 'disetujui' && !d.diteruskan_at).length },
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
        `${SELECT_LHKP} WHERE "tahun" = ? AND "bulan" = ? AND "user_id" IN (${users.map(() => '?').join(', ')}) AND EXISTS (SELECT 1 FROM "lhkp_perangkat_kegiatan" k WHERE k."lhkp_id" = "lhkp_perangkat"."id")${req.operatorDesa ? '' : ' AND "diteruskan_at" IS NOT NULL'}`,
        [periode.tahun, periode.bulan, ...users.map((u) => String(u.id))],
      );
      const data = await Promise.all(rows.map((l) => susunDetail(l.user_id, periode, l)));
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
      return res.json({ success: true, data: await susunDetail(l.user_id, { tahun: l.tahun, bulan: l.bulan }, l) });
    } catch (error) {
      logger.error('[LHKP] Detail admin error:', error);
      return gagal(res, 500, 'Gagal memuat LHKP');
    }
  },

  /** POST /admin/lhkp/:id/putuskan  Body: { keputusan: 'setujui'|'tolak', catatan? } */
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

      const [l] = await kueri(`${SELECT_LHKP} WHERE "id" = ?`, [id]);
      if (!l || !(await bantu().sasaranSesuai(req, l.user_id))) return gagal(res, 404, 'LHKP tidak ditemukan');

      const status = keputusan === 'setujui' ? 'disetujui' : 'ditolak';
      const n = await jalankan(
        `UPDATE "lhkp_perangkat" SET "status" = ?, "catatan" = ?, "diputus_oleh" = ?, "diputus_at" = CURRENT_TIMESTAMP(0), "updated_at" = CURRENT_TIMESTAMP(0) WHERE "id" = ? AND "status" = 'dikirim'`,
        [status, catatan || null, String(req.user.id), id],
      );
      if (!n) {
        const [kini] = await kueri(`SELECT "status" FROM "lhkp_perangkat" WHERE "id" = ?`, [id]);
        return gagal(res, 409, kini?.status === 'draft' ? 'LHKP belum dikirim perangkat' : `LHKP ini sudah ${kini?.status || 'diputus'}`);
      }
      kabariPerangkat(l, status, catatan).catch((e) => logger.warn('[LHKP] Notifikasi ke perangkat gagal:', e));
      return res.json({ success: true, message: status === 'disetujui' ? 'LHKP disetujui' : 'LHKP ditolak' });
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
        `UPDATE "lhkp_perangkat" SET "diteruskan_at" = CURRENT_TIMESTAMP(0), "diteruskan_oleh" = ?, "updated_at" = CURRENT_TIMESTAMP(0) WHERE "tahun" = ? AND "bulan" = ? AND "status" = 'disetujui' AND "diteruskan_at" IS NULL AND "user_id" IN (SELECT "id" FROM "users" WHERE "desa_id" = ? AND "role" = 'perangkat_desa')`,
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
