import { request, type IncomingMessage, type ServerResponse } from 'node:http';

/**
 * DEV ONLY (S3_PUBLIC_ENDPOINT=lan). A phone on the Wi-Fi uploads to http://<laptop-ip>:<api-port>/<bucket>/<key>?<signature>
 * and this forwards it untouched to the local S3 — so only the API port has to be reachable (no extra firewall/Docker rules).
 * The Host header is kept as-is because the presigned signature covers it; the bytes are streamed, never buffered or parsed.
 */
export function storageDevProxy(target: string, buckets: string[]) {
  const t = new URL(target);
  const prefixes = buckets.map((b) => `/${b}/`);
  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!prefixes.some((p) => req.url?.startsWith(p))) return next();
    const up = request(
      { protocol: t.protocol, hostname: t.hostname, port: t.port, method: req.method, path: req.url, headers: req.headers },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('Local storage is not running');
    });
    req.pipe(up);
  };
}
