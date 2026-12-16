import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

/** Virtual adapters (WSL, Docker, Hyper-V, VPN/VM software) a phone on the same Wi-Fi can't reach. */
const VIRTUAL = /vEthernet|WSL|docker|Hyper-V|VirtualBox|VMware|Loopback|br-|veth/i;

/**
 * Dev only (S3_PUBLIC_ENDPOINT=lan): the storage URL a phone on the same Wi-Fi can reach — this machine's
 * current LAN IPv4 with the storage port. Read on every call, so switching networks needs no config change.
 */
export function lanEndpoint(
  nets: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
  storageEndpoint = 'http://localhost:9000',
): string {
  const port = new URL(storageEndpoint).port || '9000';
  for (const [name, addrs] of Object.entries(nets)) {
    if (VIRTUAL.test(name)) continue;
    const ip = addrs?.find((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'));
    if (ip) return `http://${ip.address}:${port}`;
  }
  return storageEndpoint;
}
