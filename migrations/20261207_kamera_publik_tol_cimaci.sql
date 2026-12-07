-- Kamera Publik: CCTV Tol Cimanggis–Cibitung yang berada di Kabupaten Bogor.
-- Hanya ruas antara GT Nagrak (KM 56,1, Gunung Putri) dan GT Narogong (KM 59,3, Cileungsi);
-- kamera lain di ruas ini ada di Depok, Kota Bekasi, atau Kabupaten Bekasi.
-- Sertifikat streaming-cct.co.id kedaluwarsa: frontend memutarnya lewat /api/cctv-hls/cct/.
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Cimanggis–Cibitung KM 56 · Nagrak', 'Jawa Barat', 'Kabupaten Bogor', 'Gunung Putri', -6.376, 106.925, 'hls', 'https://streaming-cct.co.id/LiveApp/streams/808428562383454739684500.m3u8', 'CCTV Tol Cimanggis–Cibitung (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=cimanggis-cibitung', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://streaming-cct.co.id/LiveApp/streams/808428562383454739684500.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Cimanggis–Cibitung KM 59+400 · Narogong', 'Jawa Barat', 'Kabupaten Bogor', 'Cileungsi', -6.363, 106.962, 'hls', 'https://streaming-cct.co.id/LiveApp/streams/309234587115641908709722.m3u8', 'CCTV Tol Cimanggis–Cibitung (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=cimanggis-cibitung', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://streaming-cct.co.id/LiveApp/streams/309234587115641908709722.m3u8');
