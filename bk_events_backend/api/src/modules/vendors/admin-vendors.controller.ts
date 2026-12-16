import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AdminVendorsService } from './admin-vendors.service.js';
import { AdminCreateVendorDto, AdminDeleteVendorDto, AdminUpdateVendorDto, AdminVendorListQuery, CommissionOverrideDto, VerificationDto } from './dto/vendors.dto.js';

const uuid = new ParseUUIDPipe();

/** docs/05 C3 + docs/11 §16.10. */
@Controller('admin/vendors')
@Apps('ADMIN')
export class AdminVendorsController {
  constructor(private readonly svc: AdminVendorsService) {}

  @Get() @RequirePermissions('vendor:read')
  list(@Query() q: AdminVendorListQuery) {
    return this.svc.list(q);
  }

  @Post() @RequirePermissions('vendor:verify')
  create(@CurrentUser() u: AuthUser, @Body() dto: AdminCreateVendorDto) {
    return this.svc.create(u, dto);
  }

  @Patch(':id') @RequirePermissions('vendor:verify')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AdminUpdateVendorDto) {
    return this.svc.update(u, id, dto);
  }

  /** Soft delete (body carries the reason; audited). */
  @Delete(':id') @RequirePermissions('vendor:verify') @HttpCode(200)
  remove(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: AdminDeleteVendorDto) {
    return this.svc.remove(u, id, dto.reason);
  }

  @Get(':id') @RequirePermissions('vendor:read')
  detail(@Param('id', uuid) id: string) {
    return this.svc.detail(id);
  }

  @Get(':id/documents/:docId/url') @RequirePermissions('vendor:verify')
  documentUrl(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Param('docId', uuid) docId: string) {
    return this.svc.documentUrl(u, id, docId);
  }

  @Post(':id/verification') @RequirePermissions('vendor:verify') @HttpCode(200)
  verify(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: VerificationDto) {
    return this.svc.verify(u, id, dto);
  }

  @Patch(':id/commission') @RequirePermissions('commission:write')
  commission(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: CommissionOverrideDto) {
    return this.svc.setCommission(u, id, dto.rate_bps);
  }
}
