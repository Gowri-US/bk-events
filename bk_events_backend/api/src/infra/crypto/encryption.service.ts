import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ENV, type Env } from '../../config/env.js';

const VERSION = 1; // bump + keep old key to rotate (docs/12 §17.3)

/**
 * Field-level encryption for sensitive values (PAN, bank account numbers, TOTP secrets).
 * Format: [version:1][iv:12][tag:16][ciphertext]. Store last4 separately for display.
 */
@Injectable()
export class EncryptionService {
  private readonly key: Buffer;

  constructor(@Inject(ENV) env: Env) {
    this.key = Buffer.from(env.ENCRYPTION_KEY, 'base64');
  }

  encrypt(plain: string): Uint8Array<ArrayBuffer> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const out = Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
    return new Uint8Array(out);
  }

  decrypt(data: Uint8Array): string {
    const buf = Buffer.from(data);
    if (buf[0] !== VERSION) throw new Error(`Unsupported ciphertext version ${buf[0]}`);
    const decipher = createDecipheriv('aes-256-gcm', this.key, buf.subarray(1, 13));
    decipher.setAuthTag(buf.subarray(13, 29));
    return Buffer.concat([decipher.update(buf.subarray(29)), decipher.final()]).toString('utf8');
  }
}

@Global()
@Module({ providers: [EncryptionService], exports: [EncryptionService] })
export class EncryptionModule {}
