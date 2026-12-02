// Pengurai HTML laporan RKA SIPD Penganggaran
// (GET /penganggaran/v1/laporan/rka-skpd/sub-kegiatan/{id_sub_bl}).
// Tiap <tr> di tabel rincian berkelas akun | kelompok | paket | rinci | jumlah.

const ENTITAS = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

const teks = (html) =>
  String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ENTITAS[e])
    .replace(/\s+/g, ' ')
    .trim();

// "1.234.567,89" -> 1234567.89 ; "11%" -> 11 ; "" -> 0
const angka = (s) => {
  const t = teks(s).replace('%', '').replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  if (t !== '' && Number.isNaN(n)) throw new Error(`Angka RKA tidak dikenal: "${teks(s)}"`);
  return n || 0;
};

const sel = (trHtml) =>
  [...trHtml.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((m) => ({ attr: m[1], isi: m[2] }));

const ambilSpan = (isi, kelas) => {
  const m = isi.match(new RegExp(`<span class="${kelas}">([\\s\\S]*?)</span>`));
  return m ? teks(m[1]).replace(/^[^:]*:\s*/, '') : null;
};

const tanpaSpan = (isi) => teks(isi.replace(/<span[\s\S]*?<\/span>/g, ''));

function uraiRka(html) {
  // Identitas: baris "<th>Sub Kegiatan</th><td>:</td><td>2.13.01.2.01.0001 Nama</td>"
  const identitas = {};
  for (const m of html.matchAll(/<tr><th>([^<]+)<\/th><td class="titik">:<\/td><td>([\s\S]*?)<\/td><\/tr>/g)) {
    identitas[teks(m[1])] = teks(m[2]);
  }
  const sub = identitas['Sub Kegiatan'] || '';
  const kodeSub = (sub.match(/^[\d.]+/) || [''])[0];

  const rinci = [];
  let total = null;
  const konteks = { kode_rekening: null, nama_rekening: null, paket: null, keterangan: null, sumber_dana: null };

  for (const m of html.matchAll(/<tr class="(akun|kelompok|paket|rinci|jumlah)">([\s\S]*?)<\/tr>/g)) {
    const [, jenis, isi] = m;
    const td = sel(isi);

    if (jenis === 'kelompok') {
      Object.assign(konteks, { kode_rekening: teks(td[0].isi), nama_rekening: teks(td[1].isi), paket: null, keterangan: null, sumber_dana: null });
    } else if (jenis === 'paket') {
      const u = td[1].isi;
      const judul = tanpaSpan(u);
      if (judul.startsWith('[ # ]')) {
        konteks.paket = judul.replace('[ # ]', '').trim();
        konteks.keterangan = null;
        konteks.sumber_dana = ambilSpan(u, 'sumber-dana');
      } else {
        konteks.keterangan = judul.replace(/^\[ - \]/, '').trim();
      }
    } else if (jenis === 'rinci') {
      if (td.length !== 13) throw new Error(`Baris rinci RKA berisi ${td.length} kolom, diharapkan 13`);
      const sisi = (i) => ({ koefisien: teks(td[i].isi), satuan: teks(td[i + 1].isi), harga: angka(td[i + 2].isi), ppn: angka(td[i + 3].isi), jumlah: angka(td[i + 4].isi) });
      rinci.push({
        urutan: rinci.length + 1,
        ...konteks,
        uraian: tanpaSpan(td[1].isi),
        spesifikasi: ambilSpan(td[1].isi, 'spesifikasi'),
        sebelum: sisi(2),
        sesudah: sisi(7),
        selisih: angka(td[12].isi),
      });
    } else if (jenis === 'jumlah') {
      const a = td.filter((t) => /class="angka"/.test(t.attr) && /\d/.test(teks(t.isi)) && !/Jumlah/.test(t.isi));
      total = { sebelum: angka(a[0].isi), sesudah: angka(a[1].isi), selisih: angka(a[2].isi) };
    }
  }

  if (!total) throw new Error('Baris jumlah RKA tidak ditemukan; format laporan SIPD mungkin berubah');
  const jumlahRinci = Math.round(rinci.reduce((s, r) => s + r.sesudah.jumlah, 0) * 100) / 100;

  const tahun = Number((html.match(/<td class="pemda">[^<]*Tahun Anggaran (\d{4})/) || [])[1]) || null;

  return {
    tahun,
    kode_sub_giat: kodeSub,
    nama_sub_giat: sub.slice(kodeSub.length).trim(),
    identitas,
    total,
    rinci,
    // Penanda format: jumlah semua rincian harus sama dengan total sub kegiatan
    cocok: Math.abs(jumlahRinci - total.sesudah) < 0.01,
  };
}

module.exports = { uraiRka, angka };
