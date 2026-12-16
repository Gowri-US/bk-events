import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppError } from '../../common/errors/app-error.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { VENDOR_PERMISSION, vendorCan, type VendorContext, type VendorPermission } from './vendor-access.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves the acting vendor for `/vendor/*` routes: `X-Vendor-Id` header, or the user's only membership.
 * Membership = active vendor_staff row (owners have one too). Then checks @VendorPerm. Data isolation:
 * services must scope every query by `req.vendor.vendorId` (docs/12 §17.2).
 */
@Injectable()
export class VendorContextGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { user: AuthUser; vendor?: VendorContext }>();
    const header = req.headers['x-vendor-id'];
    const requested = typeof header === 'string' && header ? header : undefined;
    if (requested && !UUID.test(requested)) throw AppError.rule('Invalid X-Vendor-Id', [{ field: 'X-Vendor-Id', issue: 'invalid_uuid' }]);

    const memberships = await this.prisma.vendorStaff.findMany({
      where: {
        userId: req.user.userId,
        status: 'ACTIVE',
        deletedAt: null,
        vendor: { deletedAt: null, status: { not: 'DEACTIVATED' } },
        ...(requested && { vendorId: requested }),
      },
      select: { vendorId: true, role: true, vendor: { select: { status: true } } },
      take: 2,
    });
    if (memberships.length === 0) {
      throw new AppError(requested ? 'NOT_FOUND' : 'FORBIDDEN', requested ? 'Vendor not found' : 'No vendor business on this account', requested ? HttpStatus.NOT_FOUND : HttpStatus.FORBIDDEN);
    }
    if (memberships.length > 1) throw AppError.rule('Several businesses: send X-Vendor-Id', [{ field: 'X-Vendor-Id', issue: 'required' }]);

    const m = memberships[0];
    const perm = this.reflector.getAllAndOverride<VendorPermission | undefined>(VENDOR_PERMISSION, [ctx.getHandler(), ctx.getClass()]);
    if (perm && !vendorCan(m.role, perm)) {
      throw new AppError('FORBIDDEN', 'Your role in this business does not allow this', HttpStatus.FORBIDDEN);
    }
    req.vendor = { vendorId: m.vendorId, role: m.role, status: m.vendor.status };
    return true;
  }
}
