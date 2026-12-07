-- Kamera Publik: kolom kecamatan untuk memisahkan per daerah + CCTV tol di wilayah Bogor.
-- Idempoten: aman dijalankan ulang. PostgreSQL.
ALTER TABLE kamera_publik ADD COLUMN IF NOT EXISTS kecamatan TEXT NULL;
CREATE INDEX IF NOT EXISTS idx_kamera_publik_kecamatan ON kamera_publik (kota, kecamatan);

-- Puncak (YouTube) tadinya ber-kota "Bogor": itu Kabupaten Bogor.
UPDATE kamera_publik SET kota = 'Kabupaten Bogor' WHERE kota = 'Bogor';
-- BSW mendaftarkan simpang Ciawi, padahal Ciawi masuk Kabupaten Bogor.
UPDATE kamera_publik SET kota = 'Kabupaten Bogor', kecamatan = 'Ciawi' WHERE kecamatan IS NULL AND nama ~* 'ciawi';
UPDATE kamera_publik SET kecamatan = 'Megamendung' WHERE kecamatan IS NULL AND kota = 'Kabupaten Bogor' AND nama ~* 'gadog';
UPDATE kamera_publik SET kecamatan = 'Cisarua' WHERE kecamatan IS NULL AND kota = 'Kabupaten Bogor' AND nama ~* 'gunung mas|cisarua';

-- Kota Bogor: kecamatan ditentukan dari nama simpang/jalan (urutan penting).
UPDATE kamera_publik SET kecamatan = CASE
  WHEN nama ~* 'tugu kujang|tugu arah|tajur|babadak|katulampa|parung banteng|terminal|duren raya|pakuan padi|fransiskus' THEN 'Bogor Timur'
  WHEN nama ~* 'pahlawan|bondes|puteran|dreded' THEN 'Bogor Selatan'
  WHEN nama ~* 'pasir kuda|gunung batu|sindang barang|bubulak|dramaga|semeru|yasmin|semplak|tugu heli|falak' THEN 'Bogor Barat'
  WHEN nama ~* 'heulang|ahmad syam|kayumanis|jl.? ?baru|underpass|dadali|balebinarum' THEN 'Tanah Sareal'
  WHEN nama ~* 'jambu dua|borr|kedung halang|warung jambu' THEN 'Bogor Utara'
  ELSE 'Bogor Tengah'
END
WHERE kecamatan IS NULL AND kota = 'Kota Bogor';

-- CCTV tol di wilayah Bogor (stream HLS resmi yang dipajang Bina Marga PU; koordinat perkiraan).
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Jagorawi KM 24 · SS Gunung Putri', 'Jawa Barat', 'Kabupaten Bogor', 'Gunung Putri', -6.4605, 106.8835, 'hls', 'https://jmlive.jasamarga.com/hls/1/b5cd5e7a-b97f-4fc2-a5e1-4df892fd622e/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=jakarta-bogor-ciawi', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/1/b5cd5e7a-b97f-4fc2-a5e1-4df892fd622e/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Jagorawi KM 30+400', 'Jawa Barat', 'Kabupaten Bogor', 'Citeureup', -6.513, 106.856, 'hls', 'https://jmlive.jasamarga.com/hls/1/b41fc18d-26f9-44fd-a8c5-985b859edd0c/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=jakarta-bogor-ciawi', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/1/b41fc18d-26f9-44fd-a8c5-985b859edd0c/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Jagorawi KM 38+400', 'Jawa Barat', 'Kabupaten Bogor', 'Sukaraja', -6.589, 106.844, 'hls', 'https://jmlive.jasamarga.com/hls/1/cc3a4e61-0acf-44a5-b183-21b9feae8b7c/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=jakarta-bogor-ciawi', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/1/cc3a4e61-0acf-44a5-b183-21b9feae8b7c/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Jagorawi · Gerbang Keluar Bogor', 'Jawa Barat', 'Kota Bogor', 'Bogor Timur', -6.605, 106.813, 'hls', 'https://jmlive.jasamarga.com/hls/1/0af0c019-773d-4354-b808-93c6cf007f3d/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=jakarta-bogor-ciawi', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/1/0af0c019-773d-4354-b808-93c6cf007f3d/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Jagorawi KM 45', 'Jawa Barat', 'Kota Bogor', 'Bogor Timur', -6.633, 106.836, 'hls', 'https://jmlive.jasamarga.com/hls/1/45234b00-df08-4118-b283-195b9574721d/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=jakarta-bogor-ciawi', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/1/45234b00-df08-4118-b283-195b9574721d/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol BORR KM 0+900 (Sentul Selatan)', 'Jawa Barat', 'Kabupaten Bogor', 'Sukaraja', -6.564, 106.846, 'hls', 'https://jmlive.jasamarga.com/hls/11/85f2960e-4ba4-4e17-81be-a2c57b6d672a/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=borr-sentul-barat-simpang-yasmin', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/11/85f2960e-4ba4-4e17-81be-a2c57b6d672a/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol BORR KM 2+700 (Kedung Halang)', 'Jawa Barat', 'Kota Bogor', 'Bogor Utara', -6.555, 106.83, 'hls', 'https://jmlive.jasamarga.com/hls/11/4bbbb082-9f8f-4978-9e65-28e7db8fb522/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=borr-sentul-barat-simpang-yasmin', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/11/4bbbb082-9f8f-4978-9e65-28e7db8fb522/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol BORR KM 3+400', 'Jawa Barat', 'Kota Bogor', 'Bogor Utara', -6.552, 106.824, 'hls', 'https://jmlive.jasamarga.com/hls/11/fc9f87a7-6e9e-4a84-abe7-8843df72bdc6/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=borr-sentul-barat-simpang-yasmin', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/11/fc9f87a7-6e9e-4a84-abe7-8843df72bdc6/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol BORR KM 7+200 (Kedung Badak)', 'Jawa Barat', 'Kota Bogor', 'Tanah Sareal', -6.553, 106.79, 'hls', 'https://jmlive.jasamarga.com/hls/11/3778975c-cb4e-48e8-98ce-9f0a3434842d/index.m3u8', 'CCTV Tol Jasa Marga (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=borr-sentul-barat-simpang-yasmin', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://jmlive.jasamarga.com/hls/11/3778975c-cb4e-48e8-98ce-9f0a3434842d/index.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · Akses Ciawi Selatan', 'Jawa Barat', 'Kabupaten Bogor', 'Ciawi', -6.656, 106.85, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/327294924686013390782781.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/327294924686013390782781.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · Gerbang Ciawi Selatan', 'Jawa Barat', 'Kabupaten Bogor', 'Ciawi', -6.66, 106.849, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/227374319950729322701285.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/227374319950729322701285.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi KM 47+200', 'Jawa Barat', 'Kabupaten Bogor', 'Ciawi', -6.658, 106.852, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/796749052161901029073168.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/796749052161901029073168.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · IC Ciawi Selatan KM 48+200', 'Jawa Barat', 'Kabupaten Bogor', 'Ciawi', -6.665, 106.848, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/357514173892609384751207.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/357514173892609384751207.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi KM 51+050', 'Jawa Barat', 'Kabupaten Bogor', 'Caringin', -6.688, 106.838, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/211884290923669138161535.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/211884290923669138161535.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · Gerbang Caringin', 'Jawa Barat', 'Kabupaten Bogor', 'Caringin', -6.704, 106.831, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/035462094731391708865402.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/035462094731391708865402.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · IC Caringin KM 53+380', 'Jawa Barat', 'Kabupaten Bogor', 'Caringin', -6.706, 106.829, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/998223146655371157400972.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/998223146655371157400972.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi KM 55', 'Jawa Barat', 'Kabupaten Bogor', 'Caringin', -6.72, 106.818, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/021325546274001698409340.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/021325546274001698409340.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · Akses Cigombong', 'Jawa Barat', 'Kabupaten Bogor', 'Cigombong', -6.745, 106.802, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/261350381912633467488420.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/261350381912633467488420.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · Gerbang Cigombong A', 'Jawa Barat', 'Kabupaten Bogor', 'Cigombong', -6.748, 106.8, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/577208699430530699650671.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/577208699430530699650671.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · Gerbang Cigombong B', 'Jawa Barat', 'Kabupaten Bogor', 'Cigombong', -6.7485, 106.8005, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/390022051470745093489871.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/390022051470745093489871.m3u8');
INSERT INTO kamera_publik (nama, provinsi, kota, kecamatan, lat, lng, protokol, url, sumber_nama, sumber_url, aktif)
SELECT 'Tol Bocimi · IC Cigombong KM 60+150', 'Jawa Barat', 'Kabupaten Bogor', 'Cigombong', -6.752, 106.798, 'hls', 'https://www.tjt-info.co.id/LiveApp/streams/336845911722359113982848.m3u8', 'CCTV Tol Bocimi (Bina Marga PU)', 'https://binamarga.pu.go.id/contents/cctv_tol/?id_ruas=ciawi-sukabumi-ciawi-cibadak', true
WHERE NOT EXISTS (SELECT 1 FROM kamera_publik WHERE url = 'https://www.tjt-info.co.id/LiveApp/streams/336845911722359113982848.m3u8');
