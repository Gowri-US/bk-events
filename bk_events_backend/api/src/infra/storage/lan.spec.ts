import type { NetworkInterfaceInfo } from 'node:os';
import { lanEndpoint } from './lan.js';

const v4 = (address: string, internal = false) => ({ address, family: 'IPv4', internal }) as NetworkInterfaceInfo;

describe('lanEndpoint', () => {
  it('uses the Wi-Fi IPv4 and the storage port', () => {
    const nets = { Loopback: [v4('127.0.0.1', true)], 'Wi-Fi': [v4('192.168.1.7')] };
    expect(lanEndpoint(nets, 'http://localhost:9000')).toBe('http://192.168.1.7:9000');
  });

  it('can point at the API port instead (uploads go through the API dev proxy)', () => {
    expect(lanEndpoint({ 'Wi-Fi': [v4('192.168.1.7')] }, 'http://localhost:3000')).toBe('http://192.168.1.7:3000');
  });

  it('skips WSL / Docker / Hyper-V virtual adapters and link-local addresses', () => {
    const nets = {
      'vEthernet (WSL)': [v4('172.28.0.1')],
      'vEthernet (Default Switch)': [v4('172.20.0.1')],
      Ethernet: [v4('169.254.10.2')],
      'Wi-Fi': [v4('10.116.168.244')],
    };
    expect(lanEndpoint(nets, 'http://localhost:9000')).toBe('http://10.116.168.244:9000');
  });

  it('falls back to the storage endpoint itself when there is no network', () => {
    expect(lanEndpoint({ Loopback: [v4('127.0.0.1', true)] }, 'http://localhost:9000')).toBe('http://localhost:9000');
  });
});
