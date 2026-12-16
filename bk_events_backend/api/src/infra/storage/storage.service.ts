import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ENV, type Env } from '../../config/env.js';
import { lanEndpoint } from './lan.js';

export type BucketKind = 'PUBLIC' | 'PRIVATE';

export interface ObjectHead {
  size: number;
  contentType?: string;
}

/**
 * S3-compatible storage. Clients upload directly with pre-signed PUT URLs (API never streams files).
 * PRIVATE bucket (KYC docs) is only readable through short-lived signed GET URLs (docs/12 §17.3).
 */
@Injectable()
export class StorageService {
  private readonly s3: S3Client;
  /** Signs URLs for the host clients use (e.g. 10.0.2.2 from the Android emulator); the API itself talks to S3_ENDPOINT. */
  private readonly fixedPresigner: S3Client;
  /** S3_PUBLIC_ENDPOINT=lan: one signer per LAN host seen, so a Wi-Fi change is picked up without a restart. */
  private readonly lanPresigners = new Map<string, S3Client>();

  constructor(@Inject(ENV) private readonly env: Env) {
    this.s3 = this.client(env.S3_ENDPOINT);
    this.fixedPresigner = env.S3_PUBLIC_ENDPOINT && env.S3_PUBLIC_ENDPOINT !== 'lan' ? this.client(env.S3_PUBLIC_ENDPOINT) : this.s3;
  }

  private client(endpoint: string | undefined) {
    return new S3Client({
      region: this.env.S3_REGION,
      endpoint,
      forcePathStyle: this.env.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: this.env.S3_ACCESS_KEY, secretAccessKey: this.env.S3_SECRET_KEY },
    });
  }

  private get presigner(): S3Client {
    if (this.env.S3_PUBLIC_ENDPOINT !== 'lan') return this.fixedPresigner;
    // Signed for the API's own port: main.ts forwards bucket paths to the local S3 (storageDevProxy), so phones need only port 3000.
    const endpoint = lanEndpoint(undefined, `http://localhost:${this.env.PORT}`);
    let c = this.lanPresigners.get(endpoint);
    if (!c) this.lanPresigners.set(endpoint, (c = this.client(endpoint)));
    return c;
  }

  bucket(kind: BucketKind): string {
    return kind === 'PUBLIC' ? this.env.S3_BUCKET_PUBLIC : this.env.S3_BUCKET_PRIVATE;
  }

  /**
   * Signed PUT bound to exact content type, length and SHA-256: S3 rejects any other bytes,
   * so the stored file is guaranteed to match what we recorded.
   */
  presignPut(kind: BucketKind, key: string, contentType: string, size: number, sha256Base64: string, expiresIn = 600) {
    const cmd = new PutObjectCommand({
      Bucket: this.bucket(kind),
      Key: key,
      ContentType: contentType,
      ContentLength: size,
      ChecksumSHA256: sha256Base64,
    });
    return getSignedUrl(this.presigner, cmd, { expiresIn, unhoistableHeaders: new Set(['x-amz-checksum-sha256']) });
  }

  /** Server-generated files (invoice PDFs, exports). */
  async putObject(kind: BucketKind, key: string, body: Buffer, contentType: string): Promise<void> {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket(kind), Key: key, Body: body, ContentType: contentType }));
  }

  presignGet(kind: BucketKind, key: string, expiresIn = 300, downloadName?: string) {
    const cmd = new GetObjectCommand({
      Bucket: this.bucket(kind),
      Key: key,
      ...(downloadName && { ResponseContentDisposition: `inline; filename="${downloadName.replace(/"/g, '')}"` }),
    });
    return getSignedUrl(this.presigner, cmd, { expiresIn });
  }

  async head(kind: BucketKind, key: string): Promise<ObjectHead | null> {
    try {
      const res = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket(kind), Key: key }));
      return { size: Number(res.ContentLength ?? 0), contentType: res.ContentType };
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return null;
      throw e;
    }
  }

  publicUrl(key: string): string {
    const base = this.env.CDN_BASE_URL.replace(/\/$/, '');
    // Dev on a real phone: "localhost" is the phone itself, so serve public files via the API port (storageDevProxy).
    if (this.env.S3_PUBLIC_ENDPOINT === 'lan') {
      const u = new URL(base);
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return `${lanEndpoint(undefined, `http://localhost:${this.env.PORT}`)}${u.pathname}/${key}`;
    }
    return `${base}/${key}`;
  }

  /** Dev (S3_PUBLIC_ENDPOINT=lan): a saved URL holds the Wi-Fi address of that day, so rebuild it for today's. */
  currentUrl(url: string | null): string | null {
    if (!url || this.env.S3_PUBLIC_ENDPOINT !== 'lan') return url;
    const key = /^http:\/\/[^/]+\/(.+)$/.exec(url)?.[1];
    const prefix = `${this.env.S3_BUCKET_PUBLIC}/`;
    return key?.startsWith(prefix) ? this.publicUrl(key.slice(prefix.length)) : url;
  }
}

@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
