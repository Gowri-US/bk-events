/**
 * Idempotent reference-data seed: permissions, system roles, role→permission links, India + Kerala launch cities.
 * Run: `npm run db:seed` (after `npm run db:migrate`). Safe to re-run; it reconciles system roles to the catalogue.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PERMISSIONS, SYSTEM_ROLES, permissionsOf } from '../src/common/auth/permissions.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

const KERALA_CITIES: Array<[slug: string, en: string, ml: string]> = [
  ['thiruvananthapuram', 'Thiruvananthapuram', 'തിരുവനന്തപുരം'],
  ['kochi', 'Kochi', 'കൊച്ചി'],
  ['kozhikode', 'Kozhikode', 'കോഴിക്കോട്'],
  ['thrissur', 'Thrissur', 'തൃശ്ശൂർ'],
];

const POLICY_TEMPLATES = [
  {
    name: 'Flexible',
    tiers: [{ min_days: 15, refund_pct: 100 }, { min_days: 7, refund_pct: 50 }, { min_days: 0, refund_pct: 0 }],
    vendorCancelPenaltyPct: 10,
  },
  {
    name: 'Moderate',
    tiers: [{ min_days: 30, refund_pct: 75 }, { min_days: 7, refund_pct: 25 }, { min_days: 0, refund_pct: 0 }],
    vendorCancelPenaltyPct: 10,
  },
  {
    name: 'Strict',
    tiers: [{ min_days: 60, refund_pct: 50 }, { min_days: 30, refund_pct: 25 }, { min_days: 0, refund_pct: 0 }],
    vendorCancelPenaltyPct: 10,
  },
];

async function main() {
  for (const [key, description] of Object.entries(PERMISSIONS)) {
    await prisma.permission.upsert({ where: { key }, create: { key, description }, update: { description } });
  }
  const permIds = new Map((await prisma.permission.findMany({ select: { id: true, key: true } })).map((p) => [p.key, p.id]));

  for (const def of SYSTEM_ROLES) {
    const role = await prisma.role.upsert({
      where: { key: def.key },
      create: { key: def.key, name: def.name, scope: def.scope, isSystem: true },
      update: { name: def.name, scope: def.scope, isSystem: true },
    });
    const wanted = permissionsOf(def).map((k) => permIds.get(k)!);
    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: wanted } } }),
      prisma.rolePermission.createMany({
        data: wanted.map((permissionId) => ({ roleId: role.id, permissionId })),
        skipDuplicates: true,
      }),
    ]);
  }

  await prisma.country.upsert({
    where: { code: 'IN' },
    create: { code: 'IN', name: { en: 'India', ml: 'ഇന്ത്യ' }, currency: 'INR', phonePrefix: '+91', taxRegime: 'IN_GST' },
    update: {},
  });
  for (const [slug, en, ml] of KERALA_CITIES) {
    await prisma.city.upsert({
      where: { slug },
      create: { slug, countryCode: 'IN', state: 'Kerala', name: { en, ml } },
      update: {},
    });
  }

  // First super admin (one-off): BOOTSTRAP_ADMIN_EMAIL + BOOTSTRAP_ADMIN_PASSWORD. Authenticator is enrolled at first sign-in.
  const bootEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.toLowerCase();
  const bootPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (bootEmail && bootPassword) {
    if (bootPassword.length < 12) throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters');
    const superRole = await prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
    const existing = await prisma.user.findFirst({ where: { email: bootEmail, deletedAt: null } });
    const user = existing ?? (await prisma.user.create({ data: { email: bootEmail, fullName: 'Super Admin', passwordHash: await argon2.hash(bootPassword, { type: argon2.argon2id }), identities: { create: { provider: 'EMAIL', providerUid: bootEmail } } } }));
    await prisma.userRole.upsert({ where: { userId_roleId: { userId: user.id, roleId: superRole.id } }, create: { userId: user.id, roleId: superRole.id }, update: {} });
    console.log(`Super admin ready: ${bootEmail}`);
  }

  // Platform cancellation-policy templates vendors can pick (docs/07 §11.10). Tiers apply to amount paid.
  for (const tpl of POLICY_TEMPLATES) {
    const existing = await prisma.cancellationPolicy.findFirst({ where: { vendorId: null, name: tpl.name } });
    if (!existing) await prisma.cancellationPolicy.create({ data: { vendorId: null, ...tpl } });
  }

  console.log(
    `Seeded ${Object.keys(PERMISSIONS).length} permissions, ${SYSTEM_ROLES.length} roles, ${KERALA_CITIES.length} cities, ${POLICY_TEMPLATES.length} policy templates.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
