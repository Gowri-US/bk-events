import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { storageDevProxy } from './dev-proxy.js';

const listen = (s: Server) => new Promise<number>((ok) => s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port)));
const close = (s: Server) => new Promise((ok) => s.close(ok));

describe('storageDevProxy', () => {
  let upstream: Server;
  let front: Server;
  let frontPort: number;
  let seen: { method?: string; url?: string; host?: string; checksum?: string; body: string };

  beforeEach(async () => {
    seen = { body: '' };
    upstream = createServer((req: IncomingMessage, res) => {
      Object.assign(seen, { method: req.method, url: req.url, host: req.headers.host, checksum: req.headers['x-amz-checksum-sha256'] });
      req.on('data', (c) => (seen.body += c)).on('end', () => res.writeHead(200, { etag: '"abc"' }).end());
    });
    const upPort = await listen(upstream);
    const proxy = storageDevProxy(`http://127.0.0.1:${upPort}`, ['bk-private', 'bk-public']);
    front = createServer((req, res) => proxy(req, res, () => res.writeHead(404).end('api')));
    frontPort = await listen(front);
  });
  afterEach(async () => {
    await close(front);
    await close(upstream);
  });

  const send = (method: string, path: string, body = '') =>
    new Promise<{ status: number; etag?: string; text: string }>((ok, fail) => {
      const r = request(
        { host: '127.0.0.1', port: frontPort, method, path, headers: { host: '192.168.1.7:3000', 'x-amz-checksum-sha256': 'Zm9v', 'content-length': body.length } },
        (res) => {
          let text = '';
          res.on('data', (c) => (text += c)).on('end', () => ok({ status: res.statusCode!, etag: res.headers.etag as string, text }));
        },
      ).on('error', fail);
      r.end(body);
    });

  it('forwards a bucket upload unchanged — method, path+query, Host (signed) and bytes', async () => {
    const r = await send('PUT', '/bk-private/kyc/u/x.jpg?X-Amz-Signature=sig', 'jpeg-bytes');
    expect(r.status).toBe(200);
    expect(r.etag).toBe('"abc"');
    expect(seen).toEqual({ method: 'PUT', url: '/bk-private/kyc/u/x.jpg?X-Amz-Signature=sig', host: '192.168.1.7:3000', checksum: 'Zm9v', body: 'jpeg-bytes' });
  });

  it('leaves API routes alone', async () => {
    const r = await send('GET', '/api/v1/health');
    expect(r.text).toBe('api');
    expect(seen.method).toBeUndefined();
  });
});
