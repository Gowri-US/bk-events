import { Controller, Get } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Apps, Public, RequirePermissions } from './decorators.js';
import { PERMISSIONS, SYSTEM_ROLES, permissionsOf } from './permissions.js';
import { PermissionsGuard } from './permissions.guard.js';
import { RbacService } from './rbac.service.js';

@Controller('x')
@RequirePermissions('booking:read')
class Ctl {
  @Get() read() {}
  @Get('cancel') @RequirePermissions('booking:cancel') cancel() {}
  @Get('open') @Public() open() {}
  @Get('vendor') @Apps('VENDOR') vendorOnly() {}
}

/** Fake RBAC backed by the real system role catalogue. */
function rbac(): RbacService {
  const prisma: any = {
    rolePermission: {
      findMany: async () =>
        SYSTEM_ROLES.flatMap((r) => permissionsOf(r).map((p) => ({ role: { key: r.key }, permission: { key: p } }))),
    },
  };
  return new RbacService(prisma);
}

function ctx(handler: keyof Ctl, user?: { roles: string[]; app: string }) {
  return {
    getHandler: () => Ctl.prototype[handler],
    getClass: () => Ctl,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as any;
}

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector(), rbac());

  it('allows a role holding class + handler permissions', async () => {
    await expect(guard.canActivate(ctx('cancel', { roles: ['OPERATIONS_ADMIN'], app: 'ADMIN' }))).resolves.toBe(true);
  });

  it('requires handler permission on top of class permission', async () => {
    // Vendor support can read bookings but not cancel them.
    await expect(guard.canActivate(ctx('read', { roles: ['VENDOR_SUPPORT_ADMIN'], app: 'ADMIN' }))).resolves.toBe(true);
    await expect(guard.canActivate(ctx('cancel', { roles: ['VENDOR_SUPPORT_ADMIN'], app: 'ADMIN' }))).rejects.toMatchObject({ status: 403 });
  });

  it('denies customers admin capabilities', async () => {
    await expect(guard.canActivate(ctx('read', { roles: ['CUSTOMER'], app: 'CUSTOMER' }))).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('super admin has every permission', async () => {
    await expect(guard.canActivate(ctx('cancel', { roles: ['SUPER_ADMIN'], app: 'ADMIN' }))).resolves.toBe(true);
  });

  it('skips public routes and rejects missing user otherwise', async () => {
    await expect(guard.canActivate(ctx('open'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx('read'))).rejects.toMatchObject({ status: 401 });
  });

  it('enforces @Apps', async () => {
    await expect(guard.canActivate(ctx('vendorOnly', { roles: ['SUPER_ADMIN'], app: 'CUSTOMER' }))).rejects.toMatchObject({ status: 403 });
    await expect(guard.canActivate(ctx('vendorOnly', { roles: ['SUPER_ADMIN'], app: 'VENDOR' }))).resolves.toBe(true);
  });
});

describe('role catalogue', () => {
  it('only references known permissions and unique role keys', () => {
    const keys = new Set(Object.keys(PERMISSIONS));
    for (const r of SYSTEM_ROLES) for (const p of permissionsOf(r)) expect(keys.has(p)).toBe(true);
    expect(new Set(SYSTEM_ROLES.map((r) => r.key)).size).toBe(SYSTEM_ROLES.length);
  });

  it('keeps money approval separate from operations (docs/06 §9.3)', () => {
    const ops = permissionsOf(SYSTEM_ROLES.find((r) => r.key === 'OPERATIONS_ADMIN')!);
    expect(ops).not.toContain('refund:approve');
    expect(ops).not.toContain('payout:execute');
  });
});
