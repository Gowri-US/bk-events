import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { AppError } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { StorageService, type BucketKind } from '../../infra/storage/storage.service.js';

const MB = 1024 * 1024;
const IMAGES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' } as const;
const DOCS = { ...IMAGES, 'application/pdf': 'pdf' } as const;

/** Upload purposes: bucket, allowed types, size limits (docs/12 §17.3). */
export const MEDIA_PURPOSES = {
  KYC_DOCUMENT: { prefix: 'kyc', bucket: 'PRIVATE', types: DOCS, maxBytes: 10 * MB },
  AVATAR: { prefix: 'avatars', bucket: 'PUBLIC', types: IMAGES, maxBytes: 5 * MB },
  BANNER: { prefix: 'banners', bucket: 'PUBLIC', types: IMAGES, maxBytes: 5 * MB },
  SERVICE_IMAGE: { prefix: 'services/img', bucket: 'PUBLIC', types: IMAGES, maxBytes: 10 * MB },
  SERVICE_VIDEO: { prefix: 'services/video', bucket: 'PUBLIC', types: { 'video/mp4': 'mp4' }, maxBytes: 100 * MB },
  REVIEW_IMAGE: { prefix: 'reviews', bucket: 'PUBLIC', types: IMAGES, maxBytes: 10 * MB },
  CHAT_IMAGE: { prefix: 'chat', bucket: 'PRIVATE', types: IMAGES, maxBytes: 10 * MB },
  OFFLINE_PAYMENT_PROOF: { prefix: 'payment-proofs', bucket: 'PRIVATE', types: DOCS, maxBytes: 10 * MB },
  SUPPORT_ATTACHMENT: { prefix: 'support', bucket: 'PRIVATE', types: DOCS, maxBytes: 10 * MB },
} as const satisfies Record<string, { prefix: string; bucket: BucketKind; types: Record<string, string>; maxBytes: number }>;

export type MediaPurpose = keyof typeof MEDIA_PURPOSES;

export function purposeOfKey(key: string): MediaPurpose | undefined {
  return (Object.keys(MEDIA_PURPOSES) as MediaPurpose[])
    .sort((a, b) => MEDIA_PURPOSES[b].prefix.length - MEDIA_PURPOSES[a].prefix.length)
    .find((p) => key.startsWith(`${MEDIA_PURPOSES[p].prefix}/`));
}

/**
 * Two-step direct upload: (1) `createUpload` → signed PUT bound to type/size/sha256, row PROCESSING;
 * (2) `confirm` → HEAD check → READY. Virus scanning + image variants are a worker job (TODO, docs/08).
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async createUpload(ownerId: string, purpose: MediaPurpose, mime: string, sizeBytes: number, sha256Hex: string) {
    const spec = MEDIA_PURPOSES[purpose];
    const ext = (spec.types as Record<string, string>)[mime];
    if (!ext) {
      throw AppError.rule(`File type not allowed for ${purpose}`, [{ field: 'mime', issue: `allowed: ${Object.keys(spec.types).join(', ')}` }]);
    }
    if (sizeBytes > spec.maxBytes) {
      throw AppError.rule(`File too large (max ${spec.maxBytes / MB} MB)`, [{ field: 'size_bytes', issue: 'too_large' }]);
    }
    const key = `${spec.prefix}/${ownerId}/${randomUUID()}.${ext}`;
    const row = await this.prisma.mediaFile.create({
      data: { ownerId, bucket: spec.bucket, storageKey: key, mime, sizeBytes: BigInt(sizeBytes), sha256: sha256Hex, status: 'PROCESSING' },
    });
    const uploadUrl = await this.storage.presignPut(spec.bucket, key, mime, sizeBytes, Buffer.from(sha256Hex, 'hex').toString('base64'));
    return {
      media_id: row.id,
      upload_url: uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': mime, 'x-amz-checksum-sha256': Buffer.from(sha256Hex, 'hex').toString('base64') },
      expires_in: 600,
    };
  }

  async confirm(ownerId: string, mediaId: string) {
    const m = await this.prisma.mediaFile.findFirst({ where: { id: mediaId, ownerId } });
    if (!m) throw AppError.notFound('Media');
    if (m.status === 'READY') return this.view(m);

    const head = await this.storage.head(m.bucket, m.storageKey);
    if (!head) throw new AppError('BUSINESS_RULE', 'Upload not found. Upload the file before confirming.', HttpStatus.UNPROCESSABLE_ENTITY);
    if (BigInt(head.size) !== m.sizeBytes) {
      await this.prisma.mediaFile.update({ where: { id: m.id }, data: { status: 'FAILED' } });
      throw AppError.rule('Uploaded file does not match the declared size');
    }
    const ready = await this.prisma.mediaFile.update({ where: { id: m.id }, data: { status: 'READY' } });
    return this.view(ready);
  }

  /**
   * Server-side upload (admin web: the browser posts the file to the API, which stores it). Same type/size
   * rules as the presigned flow; the row is READY at once because we wrote the bytes ourselves.
   */
  async storeDirect(ownerId: string, purpose: MediaPurpose, mime: string, body: Buffer) {
    const spec = MEDIA_PURPOSES[purpose];
    const ext = (spec.types as Record<string, string>)[mime];
    if (!ext) throw AppError.rule(`File type not allowed for ${purpose}`, [{ field: 'file', issue: `allowed: ${Object.keys(spec.types).join(', ')}` }]);
    if (body.length === 0 || body.length > spec.maxBytes) throw AppError.rule(`File must be 1 byte – ${spec.maxBytes / MB} MB`, [{ field: 'file', issue: 'size' }]);
    const key = `${spec.prefix}/${ownerId}/${randomUUID()}.${ext}`;
    await this.storage.putObject(spec.bucket, key, body, mime);
    const row = await this.prisma.mediaFile.create({
      data: { ownerId, bucket: spec.bucket, storageKey: key, mime, sizeBytes: BigInt(body.length), sha256: createHash('sha256').update(body).digest('hex'), status: 'READY' },
    });
    return this.view(row);
  }

  /** For other modules: the media must be READY, owned by `ownerId`, and uploaded for `purpose`. */
  async requireReady(mediaId: string, ownerId: string, purpose: MediaPurpose) {
    const m = await this.prisma.mediaFile.findFirst({ where: { id: mediaId, ownerId } });
    if (!m || purposeOfKey(m.storageKey) !== purpose) {
      throw AppError.rule('Unknown media for this purpose', [{ field: 'media_id', issue: 'not_found' }]);
    }
    if (m.status !== 'READY') throw AppError.rule('Upload not confirmed yet', [{ field: 'media_id', issue: 'not_ready' }]);
    return m;
  }

  publicUrl(storageKey: string): string {
    return this.storage.publicUrl(storageKey);
  }

  private view(m:{ id: string; bucket: BucketKind; storageKey: string; mime: string; status: string }) {
    return {
      media_id: m.id,
      status: m.status,
      mime: m.mime,
      url: m.bucket === 'PUBLIC' ? this.storage.publicUrl(m.storageKey) : null, // private files: signed URLs on demand
    };
  }
}
