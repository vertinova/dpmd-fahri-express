const https = require('https');
const { EventEmitter } = require('events');

jest.mock('../serverAlerts.service', () => ({ raise: jest.fn(), clear: jest.fn() }));
jest.mock('../../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const KUNCI_ENV = ['PROXMOX_URL', 'PROXMOX_TOKEN_ID', 'PROXMOX_TOKEN_SECRET', 'PROXMOX_SELF_VMID', 'PROXMOX_PROTECTED_VMIDS',
  'PROXMOX_LABEL', 'PROXMOX_HOSTS_TAMBAHAN', 'PROXMOX_BORGXY_URL', 'PROXMOX_BORGXY_TOKEN_ID', 'PROXMOX_BORGXY_TOKEN_SECRET',
  'PROXMOX_BORGXY_PROTECTED_VMIDS'];

const svc = require('../serverProxmox.service');

beforeEach(() => {
  for (const k of KUNCI_ENV) delete process.env[k];
});
afterEach(() => jest.restoreAllMocks());

test('daftarHost tanpa env tambahan hanya utama', () => {
  expect(svc.daftarHost()).toEqual([{ kode: 'utama', label: 'Server Utama', configured: false }]);
});

test('daftarHost menyaring kode tidak valid dan utama', () => {
  process.env.PROXMOX_HOSTS_TAMBAHAN = 'borgxy, Bad-Kode!,utama';
  process.env.PROXMOX_BORGXY_URL = 'https://b:8006';
  process.env.PROXMOX_BORGXY_TOKEN_ID = 'a@pve!x';
  process.env.PROXMOX_BORGXY_TOKEN_SECRET = 's';
  expect(svc.daftarHost()).toEqual([
    { kode: 'utama', label: 'Server Utama', configured: false },
    { kode: 'borgxy', label: 'borgxy', configured: true },
  ]);
});

test('getConfigInfo host tambahan: self_vmid null dan protected dari env-nya', () => {
  process.env.PROXMOX_HOSTS_TAMBAHAN = 'borgxy';
  process.env.PROXMOX_SELF_VMID = '100';
  process.env.PROXMOX_BORGXY_PROTECTED_VMIDS = '110, 111';
  const info = svc.getConfigInfo('borgxy');
  expect(info.self_vmid).toBeNull();
  expect(info.protected).toEqual([110, 111]);
  expect(info.kode).toBe('borgxy');
});

test('host tak dikenal ditolak 400', async () => {
  expect(() => svc.getConfigInfo('x')).toThrow('Host Proxmox tidak dikenal');
  await expect(svc.testConnection('x')).rejects.toMatchObject({ status: 400 });
});

test('isConfigured false bila secret kosong', () => {
  process.env.PROXMOX_HOSTS_TAMBAHAN = 'borgxy';
  process.env.PROXMOX_BORGXY_URL = 'https://b:8006';
  process.env.PROXMOX_BORGXY_TOKEN_ID = 'a@pve!x';
  expect(svc.isConfigured('borgxy')).toBe(false);
});

test('getOverview dua host memakai URL berbeda', async () => {
  process.env.PROXMOX_URL = 'https://utama.test:8006';
  process.env.PROXMOX_TOKEN_ID = 'a@pve!x';
  process.env.PROXMOX_TOKEN_SECRET = 's';
  process.env.PROXMOX_HOSTS_TAMBAHAN = 'borgxy';
  process.env.PROXMOX_BORGXY_URL = 'https://borgxy.test:8006';
  process.env.PROXMOX_BORGXY_TOKEN_ID = 'b@pve!x';
  process.env.PROXMOX_BORGXY_TOKEN_SECRET = 's2';

  const dipanggil = [];
  const balasan = {
    '/nodes': [{ node: 'pve' }],
    '/cluster/resources': [{ type: 'lxc', vmid: 111, name: 'forbasi', node: 'pve', status: 'running', maxmem: 10, mem: 1 }],
  };
  jest.spyOn(https, 'request').mockImplementation((u, opsi, cb) => {
    dipanggil.push(`${u.host}${u.pathname.replace('/api2/json', '')}`);
    const req = new EventEmitter();
    req.write = () => {};
    req.end = () => {
      const res = new EventEmitter();
      res.statusCode = 200;
      res.setEncoding = () => {};
      cb(res);
      const data = balasan[u.pathname.replace('/api2/json', '')] || {};
      res.emit('data', JSON.stringify({ data }));
      res.emit('end');
    };
    return req;
  });

  const a = await svc.getOverview('utama');
  const b = await svc.getOverview('borgxy');
  expect(dipanggil.some((x) => x.startsWith('utama.test:8006'))).toBe(true);
  expect(dipanggil.some((x) => x.startsWith('borgxy.test:8006'))).toBe(true);
  expect(a.guests[0].host).toBe('utama');
  expect(b.guests[0].host).toBe('borgxy');
});
