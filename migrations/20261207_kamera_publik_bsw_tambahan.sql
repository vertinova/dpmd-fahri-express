-- Kamera Publik: 4 CCTV BSW Kota Bogor yang kembali hidup (diuji 7 Des 2026, playlist berisi segmen).
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'CCTV - DJUANDA ARAH BALAIKOTA SIMPANG BTM', 'Jawa Barat', 'Kota Bogor', 'Bogor Tengah', -6.6045, 106.7965, 'hls', 'https://restreamer2.kotabogor.go.id/memfs/f707b72a-5c95-421a-9f3a-2e478794bd76.m3u8', 'CCTV Kota Bogor (BSW Diskominfo)', 'https://bsw.kotabogor.go.id/cctv', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://restreamer2.kotabogor.go.id/memfs/f707b72a-5c95-421a-9f3a-2e478794bd76.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'CCTV DJUANDA ARAH SURKEN', 'Jawa Barat', 'Kota Bogor', 'Bogor Tengah', -6.6035, 106.7955, 'hls', 'https://restreamer3.kotabogor.go.id/memfs/f6b50f38-9184-418e-b3f9-05faaa9b387d.m3u8', 'CCTV Kota Bogor (BSW Diskominfo)', 'https://bsw.kotabogor.go.id/cctv', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://restreamer3.kotabogor.go.id/memfs/f6b50f38-9184-418e-b3f9-05faaa9b387d.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'DJUANDA ARAH EMPANG', 'Jawa Barat', 'Kota Bogor', 'Bogor Tengah', -6.6060, 106.7950, 'hls', 'https://restreamer3.kotabogor.go.id/memfs/31b05614-19d8-492e-b244-903e8aa28292.m3u8', 'CCTV Kota Bogor (BSW Diskominfo)', 'https://bsw.kotabogor.go.id/cctv', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://restreamer3.kotabogor.go.id/memfs/31b05614-19d8-492e-b244-903e8aa28292.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'CCTV BUNDERAN EKALOKASARI', 'Jawa Barat', 'Kota Bogor', 'Bogor Timur', -6.6142, 106.8095, 'hls', 'https://restreamer4.kotabogor.go.id/memfs/fe897984-bf97-443a-bc8d-e33ad338c470.m3u8', 'CCTV Kota Bogor (BSW Diskominfo)', 'https://bsw.kotabogor.go.id/cctv', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://restreamer4.kotabogor.go.id/memfs/fe897984-bf97-443a-bc8d-e33ad338c470.m3u8');
