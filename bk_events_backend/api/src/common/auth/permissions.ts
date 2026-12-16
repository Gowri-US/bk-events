/**
 * Permission catalogue + system role definitions (docs/06-roles-workflows.md §9).
 * Source of truth for the seed (prisma/seed.ts). Naming: `<resource>:<action>`.
 * Customer/vendor data access is enforced by ownership policies in services (customer_id / vendor_id scoping);
 * permissions gate *capabilities*, mainly for admins. Vendor staff roles live on vendor_staff (VendorsModule).
 */
export const PERMISSIONS = {
  'profile:manage': 'Manage own profile, addresses, devices, preferences',
  'event:manage': 'Create and manage own events',
  'booking:request': 'Request and pay for bookings',
  'review:write': 'Review completed bookings',
  'vendor:onboard': 'Register a vendor business',

  'dashboard:read': 'View admin dashboard KPIs',
  'customer:read': 'View customers',
  'customer:write': 'Edit, suspend, anonymize customers',
  'vendor:read': 'View vendors',
  'vendor:verify': 'Review KYC, approve/reject/suspend vendors',
  'commission:write': 'Change commission rules and vendor overrides',
  'category:write': 'Manage categories, attributes, capacity ranges, event types',
  'category:booking_model': 'Change a category booking model',
  'service:moderate': 'Approve, reject, hide, feature services',
  'booking:read': 'View all bookings',
  'booking:create': 'Create manual bookings',
  'booking:write': 'Extend holds, add notes',
  'booking:cancel': 'Cancel bookings with policy or override',
  'dispute:resolve': 'Resolve disputes',
  'payment:read': 'View payments and reconciliation',
  'refund:request': 'Request refund overrides',
  'refund:approve': 'Approve refunds and overrides',
  'payout:approve': 'Approve payout batches',
  'payout:execute': 'Execute payout batches',
  'report:read': 'View and export reports',
  'content:write': 'Banners, coupons, notification templates',
  'coupon:fund_approve': 'Approve platform-funded coupon budgets',
  'settings:write': 'Change platform settings and tax/fee config',
  'support:manage': 'Handle support tickets',
  'admin:manage': 'Manage admin users and roles',
  'audit:read': 'View audit logs',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;

export interface RoleDefinition {
  key: string;
  name: string;
  scope: 'CUSTOMER' | 'VENDOR' | 'ADMIN';
  permissions: PermissionKey[] | '*';
}

const ALL = '*' as const;

export const SYSTEM_ROLES: RoleDefinition[] = [
  {
    key: 'CUSTOMER',
    name: 'Customer',
    scope: 'CUSTOMER',
    permissions: ['profile:manage', 'event:manage', 'booking:request', 'review:write', 'vendor:onboard'],
  },
  { key: 'SUPER_ADMIN', name: 'Super admin', scope: 'ADMIN', permissions: ALL },
  {
    key: 'OPERATIONS_ADMIN',
    name: 'Operations admin',
    scope: 'ADMIN',
    permissions: [
      'profile:manage', 'dashboard:read', 'customer:read', 'customer:write', 'vendor:read', 'service:moderate',
      'booking:read', 'booking:create', 'booking:write', 'booking:cancel', 'dispute:resolve', 'refund:request',
      'payment:read', 'report:read', 'support:manage', 'audit:read',
    ],
  },
  {
    key: 'FINANCE_ADMIN',
    name: 'Finance admin',
    scope: 'ADMIN',
    permissions: [
      'profile:manage', 'dashboard:read', 'vendor:read', 'booking:read', 'payment:read', 'refund:approve',
      'payout:approve', 'payout:execute', 'commission:write', 'settings:write', 'coupon:fund_approve',
      'report:read', 'audit:read',
    ],
  },
  {
    key: 'VENDOR_SUPPORT_ADMIN',
    name: 'Vendor support admin',
    scope: 'ADMIN',
    permissions: ['profile:manage', 'dashboard:read', 'vendor:read', 'vendor:verify', 'service:moderate', 'booking:read', 'support:manage', 'audit:read'],
  },
  {
    key: 'CONTENT_MANAGER',
    name: 'Content manager',
    scope: 'ADMIN',
    permissions: ['profile:manage', 'dashboard:read', 'category:write', 'content:write'],
  },
];

export function permissionsOf(role: RoleDefinition): PermissionKey[] {
  return role.permissions === ALL ? (Object.keys(PERMISSIONS) as PermissionKey[]) : role.permissions;
}
