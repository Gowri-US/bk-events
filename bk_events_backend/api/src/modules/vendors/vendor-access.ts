import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { VendorStaffRole, VendorStatus } from '../../generated/prisma/enums.js';

/**
 * Vendor-scoped permissions (docs/06 §9.1, docs/04 B8). Separate from platform RBAC:
 * a user's power inside a vendor comes from vendor_staff.role, not from token roles.
 */
export const VENDOR_PERMISSIONS = {
  'profile:edit': ['OWNER', 'MANAGER'],
  'documents:manage': ['OWNER', 'MANAGER'],
  'verification:submit': ['OWNER'],
  'bank:manage': ['OWNER'],
  'staff:manage': ['OWNER', 'MANAGER'],
  'services:manage': ['OWNER', 'MANAGER'],
  'calendar:manage': ['OWNER', 'MANAGER', 'COORDINATOR'],
  'bookings:manage': ['OWNER', 'MANAGER', 'COORDINATOR'],
  'bookings:read_assigned': ['OWNER', 'MANAGER', 'COORDINATOR', 'CREW'],
  'finance:read': ['OWNER', 'ACCOUNTANT'],
  'payouts:request': ['OWNER'],
  'billing:manage': ['OWNER'],
  'vendor:read': ['OWNER', 'MANAGER', 'COORDINATOR', 'CREW', 'ACCOUNTANT'],
} as const satisfies Record<string, readonly VendorStaffRole[]>;

export type VendorPermission = keyof typeof VENDOR_PERMISSIONS;

export function vendorCan(role: VendorStaffRole, perm: VendorPermission): boolean {
  return (VENDOR_PERMISSIONS[perm] as readonly VendorStaffRole[]).includes(role);
}

/** Resolved by VendorContextGuard from `X-Vendor-Id` (or the user's only vendor). */
export interface VendorContext {
  vendorId: string;
  role: VendorStaffRole;
  status: VendorStatus;
}

export const VENDOR_PERMISSION = 'vendorPermission';
/** Requires vendor membership with this vendor-scoped permission. */
export const VendorPerm = (perm: VendorPermission) => SetMetadata(VENDOR_PERMISSION, perm);

export const CurrentVendor = createParamDecorator((_: unknown, ctx: ExecutionContext): VendorContext => {
  return ctx.switchToHttp().getRequest<{ vendor: VendorContext }>().vendor;
});
