/**
 * Analisis angka untuk Gema: semua hitungan dikerjakan di sini, bukan oleh model,
 * supaya angka yang diucapkan selalu berasal dari data.
 */

/** Ubah sel tabel (mis. "Rp 1.234.567", "1.234,5", "45%") menjadi angka; NaN bila bukan angka. */
const keAngka = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	if (typeof v !== 'string') return NaN;
	const s = v.trim().replace(/Rp|%|\s|\u00a0/gi, '');
	// Data Gema berformat id-ID: koma = desimal, jadi "1,234" = 1,234 (bukan seribu).
	if (/^-?[\d.]+,\d+$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
	if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ''));
	if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
	if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ''));
	return NaN;
};

// Kolom bisa {kunci,label} (mesin) atau string polos (kueri_data).
const kunciKolom = (k) => (typeof k === 'string' ? k : k.kunci);

const bulat = (n) => Math.round(n * 100) / 100;

/**
 * @param {{kolom:{kunci:string}[], baris:object[], total:number}} hasil tabel tangkapan
 * @param {string} kolomNilai kunci kolom angka
 * @param {string} [kolomLabel] kunci kolom penamaan baris
 */
const analisis = (hasil, kolomNilai, kolomLabel) => {
	const kunci = (hasil.kolom || []).map(kunciKolom);
	if (!kunci.includes(kolomNilai)) return { galat: 'kolom tidak ada', kolom_tersedia: kunci };

	const baris = hasil.baris || [];
	let data = baris
		.map((b, i) => ({
			label: kolomLabel ? String(b[kolomLabel] ?? '—') : `baris ${i + 1}`,
			nilai: keAngka(b[kolomNilai]),
		}))
		.filter((d) => Number.isFinite(d.nilai));
	if (!data.length) return { galat: 'kolom ini tidak berisi angka' };

	const perTahun = Boolean(kolomLabel) && data.length >= 2 && data.every((d) => /^\d{4}$/.test(d.label));
	if (perTahun) data = [...data].sort((a, b) => Number(a.label) - Number(b.label));

	const jumlah = data.reduce((t, d) => t + d.nilai, 0);
	const urut = [...data].sort((a, b) => b.nilai - a.nilai);
	const nilaiUrut = urut.map((d) => d.nilai);
	const t = Math.floor(nilaiUrut.length / 2);
	const median = nilaiUrut.length % 2 ? nilaiUrut[t] : (nilaiUrut[t - 1] + nilaiUrut[t]) / 2;
	const d2 = (d) => ({ label: d.label, nilai: bulat(d.nilai) });

	const hasilAnalisis = {
		kolom: kolomNilai,
		dihitung_dari: data.length,
		baris_tersedia: baris.length,
		total_data: hasil.total,
		catatan: baris.length < hasil.total
			? 'hanya sebagian baris yang tersedia; jumlah & rata-rata bukan angka keseluruhan'
			: undefined,
		jumlah: bulat(jumlah),
		rata_rata: bulat(jumlah / data.length),
		median: bulat(median),
		terkecil: d2(urut[urut.length - 1]),
		terbesar: d2(urut[0]),
		lima_teratas: urut.slice(0, 5).map((d) => ({
			...d2(d), porsi_persen: jumlah === 0 ? null : bulat((d.nilai / jumlah) * 100),
		})),
		lima_terbawah: urut.slice(-5).reverse().map(d2),
	};

	if (perTahun) {
		const awal = data[0];
		const akhir = data[data.length - 1];
		hasilAnalisis.tren = {
			awal: d2(awal),
			akhir: d2(akhir),
			selisih: bulat(akhir.nilai - awal.nilai),
			persen_perubahan: awal.nilai === 0 ? null : bulat(((akhir.nilai - awal.nilai) / awal.nilai) * 100),
		};
	}
	return hasilAnalisis;
};

module.exports = { keAngka, analisis, kunciKolom };
