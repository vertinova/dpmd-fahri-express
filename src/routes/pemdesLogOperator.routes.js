/**
 * Log aktivitas operator desa (role desa & admin_desa) di ranah Bidang Pemdes:
 * aparatur desa (aparatur_desa_logs), profil desa & produk hukum (activity_logs).
 * GET /api/pemdes/log-operator-desa?sumber=&kecamatan_id=&desa_id=&cari=&limit=
 */
const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { auth, checkRole } = require('../middlewares/auth');
const { PERAN_PELIHAT_CORE } = require('../config/peranDpmd');
const { epochDetik } = require('../config/dialek');

const SUMBER = ['aparatur', 'profil_desa', 'produk_hukum'];
const LABEL_SUMBER = { aparatur: 'Aparatur Desa', profil_desa: 'Profil Desa', produk_hukum: 'Produk Hukum' };
// Aksi aparatur_desa_logs disamakan dengan kosakata activity_logs supaya warnanya seragam
const AKSI_APARATUR = { dibuat: 'create', diubah: 'update' };

router.get('/', auth, checkRole(PERAN_PELIHAT_CORE), async (req, res) => {
	try {
		const { sumber, kecamatan_id: kecamatanId, desa_id: desaId } = req.query;
		const cari = String(req.query.cari || '').trim().slice(0, 100);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);

		const syarat = [];
		const param = [];
		if (SUMBER.includes(sumber)) { syarat.push('x.sumber = ?'); param.push(sumber); }
		if (/^\d+$/.test(String(kecamatanId || ''))) { syarat.push('d.kecamatan_id = ?'); param.push(BigInt(kecamatanId)); }
		if (/^\d+$/.test(String(desaId || ''))) { syarat.push('d.id = ?'); param.push(BigInt(desaId)); }
		if (cari) {
			syarat.push('(x.oleh_nama ILIKE ? OR x.objek ILIKE ? OR x.keterangan ILIKE ? OR d.nama ILIKE ?)');
			const pola = `%${cari.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
			param.push(pola, pola, pola, pola);
		}

		const baris = await prisma.$queryRawUnsafe(
			`SELECT x.sumber, x.id, x.aksi, x.keterangan, x.objek, x.oleh_nama, x.oleh_peran,
			   ${epochDetik('x.created_at')} AS waktu, d.nama AS desa, k.nama AS kecamatan
			 FROM (
			   SELECT 'aparatur' AS sumber, l.id, CAST(l.aksi AS TEXT) AS aksi, CAST(l.keterangan AS TEXT) AS keterangan,
			     CAST(a.nama_lengkap AS TEXT) AS objek, l.oleh_id, CAST(l.oleh_nama AS TEXT) AS oleh_nama,
			     CAST(l.oleh_peran AS TEXT) AS oleh_peran, l.created_at
			   FROM aparatur_desa_logs l LEFT JOIN aparatur_desa a ON a.id = l.aparatur_id
			   WHERE l.oleh_peran IN ('desa', 'admin_desa')
			   UNION ALL
			   SELECT CAST(g.module AS TEXT), g.id, CAST(g.action AS TEXT), CAST(g.description AS TEXT),
			     CAST(g.entity_name AS TEXT), g.user_id, CAST(g.user_name AS TEXT), CAST(g.user_role AS TEXT), g.created_at
			   FROM activity_logs g
			   WHERE g.module IN ('profil_desa', 'produk_hukum') AND g.user_role IN ('desa', 'admin_desa')
			 ) x
			 LEFT JOIN users u ON u.id = x.oleh_id
			 LEFT JOIN desas d ON d.id = u.desa_id
			 LEFT JOIN kecamatans k ON k.id = d.kecamatan_id
			 ${syarat.length ? `WHERE ${syarat.join(' AND ')}` : ''}
			 ORDER BY x.created_at DESC, x.id DESC
			 LIMIT ?`,
			...param, limit
		);

		const data = baris.map((b) => {
			const tempat = [b.desa && `Desa ${b.desa}`, b.kecamatan && `Kec. ${b.kecamatan}`].filter(Boolean).join(', ');
			// Keterangan aparatur tidak menyebut orangnya, jadi namanya ditambahkan di depan
			const isi = b.sumber === 'aparatur' && b.objek ? `${b.objek}: ${b.keterangan || b.aksi}` : b.keterangan || b.aksi;
			return {
				id: `${b.sumber}-${b.id}`,
				action: b.sumber === 'aparatur' ? AKSI_APARATUR[b.aksi] || b.aksi : b.aksi,
				description: tempat ? `[${tempat}] ${isi}` : isi,
				userName: `${b.oleh_nama || 'Tanpa nama'} (${b.oleh_peran === 'admin_desa' ? 'Admin Desa' : 'Operator'})`,
				module: LABEL_SUMBER[b.sumber] || b.sumber,
				createdAt: new Date(Number(b.waktu) * 1000).toISOString(),
			};
		});

		res.json({ success: true, data });
	} catch (error) {
		console.error('Error log operator desa:', error);
		res.status(500).json({ success: false, message: 'Gagal mengambil log aktivitas operator desa' });
	}
});

module.exports = router;
