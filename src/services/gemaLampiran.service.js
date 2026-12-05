/**
 * Lampiran unggahan untuk Gema: teks hasil ekstraksi peramban, atau gambar yang
 * dibaca model visi (GEMA_VISI_URL = llama-server terpisah dengan --mmproj).
 */

// ±4,5 rb token ≈ 45 dtk proses CPU; slot konteks 16 rb token.
const MAKS_TEKS = 16000;
const MAKS_DATAURL = 7_000_000;

/** Satu permintaan ke model visi. Dipakai bersama oleh WA dan lampiran Gema. */
const tanyaVisi = async ({ teks, dataUrl, maxTokens }) => {
	const headers = { 'Content-Type': 'application/json' };
	if (process.env.GEMA_LLM_KEY) headers.Authorization = `Bearer ${process.env.GEMA_LLM_KEY}`;
	const r = await fetch(`${process.env.GEMA_VISI_URL.replace(/\/$/, '')}/chat/completions`, {
		method: 'POST',
		headers,
		body: JSON.stringify({
			model: process.env.GEMA_LLM_MODEL || 'gemma-4-26b-a4b',
			messages: [{
				role: 'user',
				content: [
					{ type: 'text', text: teks },
					{ type: 'image_url', image_url: { url: dataUrl } },
				],
			}],
			temperature: 0,
			max_tokens: maxTokens,
			stream: false,
			chat_template_kwargs: { enable_thinking: false },
		}),
		signal: AbortSignal.timeout(120000),
	});
	if (!r.ok) throw new Error(`visi HTTP ${r.status}`);
	return String((await r.json())?.choices?.[0]?.message?.content || '').trim();
};

const galat = (pesan, status) => Object.assign(new Error(pesan), { status });

const PROMPT_GAMBAR = 'Pengguna mengunggah gambar ini ke asisten. Salin PERSIS semua teks yang terlihat (judul, isi tabel sebagai baris "kolom: nilai", angka, pesan error), lalu jelaskan singkat gambar apa ini. Bahasa Indonesia. Jangan menebak yang tidak terlihat.';

/** Validasi & normalisasi lampiran dari klien. Melempar galat berstatus 400/502/503. */
const siapkan = async (lampiran) => {
	if (lampiran === undefined || lampiran === null) return null;
	if (typeof lampiran !== 'object' || !['teks', 'gambar'].includes(lampiran.jenis)
		|| typeof lampiran.isi !== 'string' || !lampiran.isi) {
		throw galat('Lampiran tidak valid', 400);
	}
	const nama = String(lampiran.nama || 'lampiran').slice(0, 120);
	const { jenis, isi } = lampiran;

	if (jenis === 'teks') {
		return {
			nama, jenis, isi: isi.slice(0, MAKS_TEKS),
			terpotong: Boolean(lampiran.terpotong) || isi.length > MAKS_TEKS,
		};
	}

	if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(isi)) throw galat('Format gambar tidak didukung', 400);
	if (isi.length > MAKS_DATAURL) throw galat('Gambar terlalu besar (maks 5 MB)', 400);
	if (!process.env.GEMA_VISI_URL) throw galat('Pembaca gambar belum aktif', 503);
	let teks;
	try {
		teks = await tanyaVisi({ teks: PROMPT_GAMBAR, dataUrl: isi, maxTokens: 1200 });
	} catch {
		throw galat('Gambar tidak bisa dibaca, coba lagi', 502);
	}
	return { nama, jenis, isi: `[Isi gambar dibaca AI]\n${teks}`, terpotong: false };
};

module.exports = { siapkan, tanyaVisi, MAKS_TEKS, MAKS_DATAURL };
