#!/bin/bash
# Pengirim log SSH ringan ke SOC DPMD (pengganti agen Wazuh untuk host & CT).
#
# Membaca journal sshd, merangkum percobaan login per IP tiap 60 detik, lalu
# mengirimnya ke POST /api/soc/ingest dalam format peringatan Wazuh
# ({ agent, rule, data.srcip }) yang sudah diterima backend. Tanpa dependensi
# selain bash, journalctl, dan curl.
#
# Konfigurasi (/etc/default/soc-kirim-log):
#   SOC_URL=http://172.168.20.21/api/soc/ingest
#   SOC_INGEST_TOKEN=<sama dengan SOC_INGEST_TOKEN di .env backend>
#   SOC_AGEN=<nama mesin di SOC, bawaan hostname>

set -u
URL="${SOC_URL:-http://172.168.20.21/api/soc/ingest}"
TOKEN="${SOC_INGEST_TOKEN:?SOC_INGEST_TOKEN wajib diisi}"
AGEN="$(printf '%s' "${SOC_AGEN:-$(hostname)}" | tr -cd 'A-Za-z0-9._-')"

declare -A gagal=()
declare -A masuk=()

# IP LAN DPMD (172.168.x bukan RFC1918, tapi internal) dan privat tidak dilaporkan.
internal() { [[ $1 =~ ^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|172\.168\.|::1$|fe80:|f[cd]) ]]; }

peringatan() { # $1 ip, $2 level, $3 id aturan, $4 deskripsi (sudah aman: tanpa kutip/backslash)
	printf '{"agent":{"name":"%s"},"rule":{"id":"%s","level":%d,"description":"%s"},"data":{"srcip":"%s"}}' "$AGEN" "$3" "$2" "$4" "$1"
}

kirim() {
	local isi="" ip n level
	for ip in "${!gagal[@]}"; do
		n=${gagal[$ip]}
		level=5
		((n >= 3)) && level=7
		((n >= 10)) && level=10
		isi+="${isi:+,}$(peringatan "$ip" "$level" "ssh-gagal" "$n percobaan login SSH gagal dalam 1 menit")"
	done
	for ip in "${!masuk[@]}"; do
		isi+="${isi:+,}$(peringatan "$ip" 10 "ssh-masuk" "Login SSH BERHASIL dari IP publik sebagai ${masuk[$ip]}")"
	done
	gagal=()
	masuk=()
	[[ -z $isi ]] && return
	curl -fsS -m 10 -H "x-soc-token: $TOKEN" -H 'Content-Type: application/json' --data "[$isi]" "$URL" >/dev/null \
		|| logger -t soc-kirim-log "gagal mengirim ke $URL"
}

# Satu percobaan = satu baris: "Failed <metode> for <akun>" atau "Invalid user" (akun tak dikenal).
# "Failed ... for invalid user" dilewati karena sudah terhitung dari baris "Invalid user" sebelumnya.
POLA_GAGAL='(Failed [a-z/-]+ for|Invalid user) .*from ([0-9a-fA-F:.]+) port'
POLA_MASUK='Accepted [a-z-]+ for ([^ ]+) from ([0-9a-fA-F:.]+)'

akhir=$((SECONDS + 60))
# sshd-session: nama proses sshd per koneksi di OpenSSH ≥9.8 (Debian 13).
journalctl -f -n 0 -o cat _COMM=sshd _COMM=sshd-session 2>/dev/null | while true; do
	if IFS= read -r -t 5 baris; then
		# Simpan hasil cocokan dulu: internal() memakai =~ dan menimpa BASH_REMATCH.
		if [[ $baris =~ $POLA_MASUK ]]; then
			ip=${BASH_REMATCH[2]}
			akun=${BASH_REMATCH[1]}
			internal "$ip" || masuk[$ip]=$(printf '%s' "$akun" | tr -cd 'A-Za-z0-9._-' | cut -c1-32)
		elif [[ $baris != *"for invalid user"* && $baris =~ $POLA_GAGAL ]]; then
			ip=${BASH_REMATCH[2]}
			internal "$ip" || gagal[$ip]=$((${gagal[$ip]:-0} + 1))
		fi
	elif (($? <= 128)); then
		kirim # loop ini subshell (ujung pipa): kirim sisa di sini, bukan di luar
		break # journalctl berhenti: biarkan systemd memulai ulang
	fi
	if ((SECONDS >= akhir)); then
		kirim
		akhir=$((SECONDS + 60))
	fi
done
exit 1
