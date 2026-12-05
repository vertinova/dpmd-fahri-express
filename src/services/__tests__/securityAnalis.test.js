jest.mock('../serverStore.service', () => ({ query: jest.fn(), getConfigSync: () => ({ soc: { ai_aktif: true } }) }));
jest.mock('../serverSecurity.service', () => ({ isBlocked: () => ({ reason: 'auto', auto: true, expires_at: null }), normalisasiPath: (p) => p.replace(/\d+/g, ':n') }));
jest.mock('../serverGeo.service', () => ({ dariCache: () => ({ country: 'Russia', city: 'Moskva', isp: 'X', org: 'Y', asn: 'AS1', proxy: false, hosting: true }), resolveMany: async () => ({}) }));

const store = require('../serverStore.service');
const { analisis, susunFakta, PROMPT_SISTEM } = require('../securityAnalis.service');

const tiruan = (sql) => {
  if (sql.includes('MIN(created_at)')) return [{ n: 7, first_seen: new Date('2026-11-18T14:00:00Z'), last_seen: new Date('2026-11-18T15:00:00Z') }];
  if (sql.includes('GROUP BY event_type')) return [{ event_type: 'sql_injection', n: 7 }];
  if (sql.includes('GROUP BY severity')) return [{ severity: 'critical', n: 7 }];
  if (sql.includes('GROUP BY source')) return [{ source: 'app', n: 7 }];
  if (sql.includes('GROUP BY path')) return [{ path: '/a/1', n: 3 }, { path: '/a/2', n: 4 }];
  if (sql.includes('GROUP BY user_agent')) return [{ user_agent: 'sqlmap/1.0', n: 7 }];
  if (sql.includes('EXTRACT(HOUR')) return [{ jam: 21, n: 7 }];
  if (sql.includes('LIKE')) return [{ n: 2 }];
  if (sql.includes('login_histories')) return [{ n: 0 }];
  return [];
};

beforeEach(() => store.query.mockImplementation(async (sql) => tiruan(sql)));

test('teks fakta deterministik dan berlabel', async () => {
  const a = await susunFakta('8.8.8.8');
  const b = await susunFakta('8.8.8.8');
  expect(a.teks).toBe(b.teks);
  expect(a.total).toBe(7);
  expect(a.path_teratas).toEqual([{ path: '/a/:n', n: 7 }]); // dinormalisasi lalu digabung
  expect(a.teks).toContain('Login BERHASIL dari IP ini (30 hari): 0');
  expect(a.teks).toContain('Jam tersibuk (WIB): 21.00 (7)');
  expect(a.teks).toContain('SQL Injection');
  expect(a.ip_lain_subnet).toBe(2);
});

test('tanpa GEMA_LLM_URL: ai false, fakta tetap ada; IP tidak sah → 400', async () => {
  delete process.env.GEMA_LLM_URL;
  const r = await analisis('8.8.8.8', { segar: true });
  expect(r.ai).toBe(false);
  expect(r.analisis).toBeNull();
  expect(r.fakta.total).toBe(7);
  expect(r.pesan).toMatch(/tidak aktif/);
  await expect(analisis('bukan-ip')).rejects.toMatchObject({ status: 400 });
  expect(PROMPT_SISTEM).toContain('## Penilaian risiko');
});
