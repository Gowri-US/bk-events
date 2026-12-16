import { Body, Controller, HttpCode, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsIn, IsInt, Matches, Max, Min } from 'class-validator';
import { CurrentUser } from '../../common/auth/decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MEDIA_PURPOSES, MediaService, type MediaPurpose } from './media.service.js';

export class UploadUrlDto {
  @IsIn(Object.keys(MEDIA_PURPOSES)) purpose!: MediaPurpose;
  @Matches(/^[a-z]+\/[a-z0-9.+-]+$/) mime!: string;
  @IsInt() @Min(1) @Max(100 * 1024 * 1024) size_bytes!: number;
  /** Hex SHA-256 of the file; the signed URL only accepts bytes with this hash. */
  @Matches(/^[a-f0-9]{64}$/) sha256!: string;
}

/** docs/11 §16.8: `POST /media/upload-url` → PUT file → `POST /media/{id}/confirm`. */
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('upload-url') @HttpCode(200)
  uploadUrl(@CurrentUser() u: AuthUser, @Body() dto: UploadUrlDto) {
    return this.media.createUpload(u.userId, dto.purpose, dto.mime, dto.size_bytes, dto.sha256);
  }

  @Post(':id/confirm') @HttpCode(200)
  confirm(@CurrentUser() u: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.media.confirm(u.userId, id);
  }
}

@Module({ controllers: [MediaController], providers: [MediaService], exports: [MediaService] })
export class MediaModule {}
