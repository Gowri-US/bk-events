/**
 * OPT-IN demo catalogue for local testing — never run in production.
 *   npm run db:seed:demo
 * Creates: event types, 3 categories (SLOT venue, TEAM photography, QUOTE_ONLY decor), 6 demo vendors in different
 * states (ACTIVE / PENDING sign-ups / SUSPENDED) with logos, cover photos and published listings with photo galleries,
 * and 8 demo customers. Main vendor-app login: +919000000001. Photos are https://picsum.photos placeholders.
 * Bookings/payments are created separately by `npm run db:seed:demo-activity` (runs the real booking engine).
 * Idempotent: rows are matched by slug/key and skipped if they already exist. Requires `npm run db:seed` first.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaClient, type BookingModel, type PriceModel, type ResourceType, type VendorStatus } from '../src/generated/prisma/client.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data with NODE_ENV=production');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

const VENDOR_PHONE = '+919000000001';
const time = (hm: string) => new Date(`1970-01-01T${hm}:00.000Z`);
const photo = (seed: string, w = 1200, h = 800) => `https://picsum.photos/seed/bk-${seed}/${w}/${h}`;

const EVENT_TYPES = [
  { key: 'wedding', name: 'Wedding', budget: { 'venues': 40, 'photography': 15, 'decoration': 15 } },
  { key: 'engagement', name: 'Engagement', budget: { 'venues': 45, 'photography': 20, 'decoration': 15 } },
  { key: 'birthday', name: 'Birthday', budget: { 'venues': 40, 'photography': 20, 'decoration': 25 } },
  { key: 'corporate', name: 'Corporate event', budget: { 'venues': 60, 'photography': 15, 'decoration': 10 } },
];

type Attr = { key: string; label: string; type: 'NUMBER' | 'BOOLEAN' | 'TEXT'; unit?: string; card?: boolean; filter?: boolean };
const CATEGORIES: Array<{ slug: string; name: string; model: BookingModel; prices: PriceModel[]; instant: boolean; sac: string; attrs: Attr[] }> = [
  {
    slug: 'venues', name: 'Venues & Halls', model: 'SLOT', prices: ['FLAT'], instant: false, sac: '997212',
    attrs: [
      { key: 'seating_capacity', label: 'Seating capacity', type: 'NUMBER', unit: 'guests', card: true, filter: true },
      { key: 'air_conditioned', label: 'Air conditioned', type: 'BOOLEAN', card: true, filter: true },
      { key: 'parking_slots', label: 'Car parking', type: 'NUMBER', unit: 'cars' },
    ],
  },
  {
    slug: 'photography', name: 'Photography', model: 'TEAM', prices: ['FLAT', 'PER_HOUR'], instant: true, sac: '998383',
    attrs: [
      { key: 'team_size', label: 'Team size', type: 'NUMBER', unit: 'people', card: true },
      { key: 'drone', label: 'Drone shots', type: 'BOOLEAN', card: true, filter: true },
      { key: 'delivery_days', label: 'Album delivery', type: 'NUMBER', unit: 'days' },
    ],
  },
  {
    slug: 'decoration', name: 'Decoration', model: 'QUOTE_ONLY', prices: ['FLAT'], instant: false, sac: '998596',
    attrs: [{ key: 'themes', label: 'Themes', type: 'TEXT', card: true }],
  },
];

type Svc = {
  vendor?: string;
  slug: string; category: string; title: string; description: string; attributes: Record<string, string | number | boolean>; instant: boolean; minGuests?: number; maxGuests?: number;
  packages: Array<{ name: string; description: string; priceModel: PriceModel; rupees: number; includedHours?: number }>;
  addons: Array<{ name: string; priceModel: PriceModel; rupees: number; maxQty?: number }>;
  resource?: { type: ResourceType; name: string; seating?: number; rules: Array<{ name?: string; start: string; end: string }> };
};
const SERVICES: Svc[] = [
  {
    slug: 'demo-lakeview-convention-centre', category: 'venues', title: 'Lakeview Convention Centre',
    description: 'Air-conditioned hall by the backwaters with stage, green rooms and dining for 250.',
    attributes: { seating_capacity: 500, air_conditioned: true, parking_slots: 120 }, instant: false, minGuests: 50, maxGuests: 500,
    packages: [
      { name: 'Hall only', description: 'Hall, stage, chairs and green rooms', priceModel: 'FLAT', rupees: 75000 },
      { name: 'Hall + basic decor', description: 'Hall with stage decor and entrance arch', priceModel: 'FLAT', rupees: 110000 },
    ],
    addons: [{ name: 'Extra hour', priceModel: 'FLAT', rupees: 8000, maxQty: 3 }, { name: 'Generator backup', priceModel: 'FLAT', rupees: 6000, maxQty: 1 }],
    resource: { type: 'HALL', name: 'Main hall', seating: 500, rules: [{ name: 'Morning', start: '08:00', end: '14:00' }, { name: 'Evening', start: '16:00', end: '22:00' }] },
  },
  {
    slug: 'demo-golden-frames-photography', category: 'photography', title: 'Golden Frames Photography',
    description: 'Candid and traditional wedding photography with cinematic highlights video.',
    attributes: { team_size: 4, drone: true, delivery_days: 30 }, instant: true,
    packages: [
      { name: 'Half-day coverage', description: '1 photographer, 4 hours, 300 edited photos', priceModel: 'FLAT', rupees: 25000, includedHours: 4 },
      { name: 'Full-day wedding', description: '2 photographers + 1 videographer, highlights film, album', priceModel: 'FLAT', rupees: 65000, includedHours: 10 },
    ],
    addons: [{ name: 'Drone coverage', priceModel: 'FLAT', rupees: 10000, maxQty: 1 }, { name: 'Extra printed album', priceModel: 'FLAT', rupees: 7500, maxQty: 3 }],
    resource: { type: 'TEAM', name: 'Wedding crew', rules: [{ start: '06:00', end: '23:00' }] },
  },
  {
    slug: 'demo-petal-and-light-decor', category: 'decoration', title: 'Petal & Light Decor',
    description: 'Custom floral and lighting decor for weddings, receptions and birthdays. Tell us your theme for a quote.',
    attributes: { themes: 'Traditional, floral, minimal, fairy lights' }, instant: false,
    packages: [], addons: [],
  },
  {
    vendor: 'demo-backwater-pavilion', slug: 'demo-backwater-pavilion-hall', category: 'venues', title: 'Backwater Pavilion',
    description: 'Open-air lakeside pavilion with a covered dining hall — ideal for receptions and engagement parties.',
    attributes: { seating_capacity: 300, air_conditioned: false, parking_slots: 60 }, instant: false, minGuests: 30, maxGuests: 300,
    packages: [
      { name: 'Pavilion — half day', description: 'Pavilion, lawn and dining hall for 6 hours', priceModel: 'FLAT', rupees: 55000 },
      { name: 'Pavilion — full day', description: 'Whole venue 8 AM – 10 PM, bridal room included', priceModel: 'FLAT', rupees: 95000 },
    ],
    addons: [{ name: 'Lakeside photo deck', priceModel: 'FLAT', rupees: 5000, maxQty: 1 }],
    resource: { type: 'HALL', name: 'Pavilion', seating: 300, rules: [{ name: 'Day', start: '09:00', end: '15:00' }, { name: 'Night', start: '17:00', end: '23:00' }] },
  },
  {
    vendor: 'demo-candid-clicks-studio', slug: 'demo-candid-clicks-photography', category: 'photography', title: 'Candid Clicks Studio',
    description: 'Story-telling candid photography and same-day edit reels for weddings and birthdays.',
    attributes: { team_size: 3, drone: false, delivery_days: 21 }, instant: true,
    packages: [
      { name: 'Birthday shoot', description: '1 photographer, 3 hours, 200 photos', priceModel: 'FLAT', rupees: 15000, includedHours: 3 },
      { name: 'Wedding candid', description: '2 photographers, 8 hours, reels + album', priceModel: 'FLAT', rupees: 48000, includedHours: 8 },
    ],
    addons: [{ name: 'Same-day edit reel', priceModel: 'FLAT', rupees: 6000, maxQty: 1 }],
    resource: { type: 'TEAM', name: 'Candid team', rules: [{ start: '06:00', end: '23:00' }] },
  },
  {
    vendor: 'demo-grand-plaza-banquets', slug: 'demo-grand-plaza-banquet-hall', category: 'venues', title: 'Grand Plaza Banquet Hall',
    description: 'City-centre banquet hall with valet parking. (Demo: vendor is suspended, so customers cannot see it.)',
    attributes: { seating_capacity: 800, air_conditioned: true, parking_slots: 200 }, instant: false, minGuests: 100, maxGuests: 800,
    packages: [{ name: 'Banquet hall', description: 'Hall with stage, AV and green rooms', priceModel: 'FLAT', rupees: 150000 }],
    addons: [],
    resource: { type: 'HALL', name: 'Grand hall', seating: 800, rules: [{ name: 'Evening', start: '17:00', end: '23:00' }] },
  },
];

/** Demo businesses in the states an admin works with. `pending` vendors have requested categories awaiting approval. */
const VENDORS: Array<{ slug: string; name: string; phone: string; owner: string; city: string; status: VendorStatus; about: string; categories: string[] }> = [
  { slug: 'demo-kochi-events-co', name: 'Kochi Events Co (demo)', phone: VENDOR_PHONE, owner: 'Demo Vendor', city: 'kochi', status: 'ACTIVE', about: 'Full-service event company: venue, photography and decor under one roof.', categories: ['venues', 'photography', 'decoration'] },
  { slug: 'demo-backwater-pavilion', name: 'Backwater Pavilion', phone: '+919000000011', owner: 'Anil Menon', city: 'kochi', status: 'ACTIVE', about: 'Family-run lakeside venue since 2008.', categories: ['venues'] },
  { slug: 'demo-candid-clicks-studio', name: 'Candid Clicks Studio', phone: '+919000000012', owner: 'Divya Nair', city: 'kochi', status: 'ACTIVE', about: 'Award-winning candid wedding photographers.', categories: ['photography'] },
  { slug: 'demo-grand-plaza-banquets', name: 'Grand Plaza Banquets', phone: '+919000000013', owner: 'Rahul Varghese', city: 'kochi', status: 'SUSPENDED', about: 'Banquet hall in the city centre.', categories: ['venues'] },
  { slug: 'demo-bloom-decor-studio', name: 'Bloom Decor Studio', phone: '+919000000014', owner: 'Sneha Pillai', city: 'thiruvananthapuram', status: 'PENDING', about: 'Floral and theme decor. New sign-up waiting for approval.', categories: ['decoration'] },
  { slug: 'demo-malabar-lights-sound', name: 'Malabar Lights & Sound', phone: '+919000000015', owner: 'Faisal K', city: 'kozhikode', status: 'PENDING', about: 'Stage lighting, LED walls and sound. New sign-up waiting for approval.', categories: ['decoration', 'photography'] },
];

/** Demo customers. A past (revoked) session records the platform each one "used", for the admin's Platform column. */
const CUSTOMERS: Array<{ phone: string; name: string; email?: string; city: string; platform: 'android' | 'ios' | 'web'; daysAgo: number }> = [
  { phone: '+919000000101', name: 'Aisha Rahman', email: 'aisha.demo@example.com', city: 'kochi', platform: 'android', daysAgo: 1 },
  { phone: '+919000000102', name: 'Rohan Thomas', city: 'kochi', platform: 'ios', daysAgo: 2 },
  { phone: '+919000000103', name: 'Meera Krishnan', email: 'meera.demo@example.com', city: 'thiruvananthapuram', platform: 'web', daysAgo: 3 },
  { phone: '+919000000104', name: 'Joseph Mathew', city: 'kochi', platform: 'android', daysAgo: 5 },
  { phone: '+919000000105', name: 'Lakshmi Iyer', city: 'thrissur', platform: 'android', daysAgo: 8 },
  { phone: '+919000000106', name: 'Arjun Das', email: 'arjun.demo@example.com', city: 'kozhikode', platform: 'ios', daysAgo: 12 },
  { phone: '+919000000107', name: 'Fathima Beevi', city: 'kochi', platform: 'web', daysAgo: 20 },
  { phone: '+919000000108', name: 'Vishnu Prasad', city: 'kochi', platform: 'android', daysAgo: 30 },
];

async function main() {
  const kochi = await prisma.city.findUnique({ where: { slug: 'kochi' } });
  if (!kochi) throw new Error('City "kochi" missing — run `npm run db:seed` first.');
  const policy = await prisma.cancellationPolicy.findFirst({ where: { vendorId: null, name: 'Moderate' } });
  const customerRole = await prisma.role.findUnique({ where: { key: 'CUSTOMER' } });
  if (!policy || !customerRole) throw new Error('Reference data missing — run `npm run db:seed` first.');

  for (const [i, e] of EVENT_TYPES.entries()) {
    await prisma.eventType.upsert({ where: { key: e.key }, create: { key: e.key, name: { en: e.name }, budgetTemplate: e.budget, sort: i }, update: {} });
  }

  const cats: Record<string, string> = {};
  for (const [i, c] of CATEGORIES.entries()) {
    const row = await prisma.category.upsert({
      where: { slug: c.slug },
      create: {
        slug: c.slug, name: { en: c.name }, bookingModel: c.model, allowedPriceModels: c.prices, instantBookAllowed: c.instant, sacCode: c.sac, sort: i,
        attributes: {
          create: c.attrs.map((a, j) => ({
            key: a.key, label: { en: a.label }, dataType: a.type, appliesTo: 'SERVICE', unit: a.unit, showOnCard: !!a.card, isFilterable: !!a.filter, sort: j,
          })),
        },
      },
      update: {},
    });
    cats[c.slug] = row.id;
  }

  const cities = Object.fromEntries((await prisma.city.findMany({ select: { id: true, slug: true } })).map((c) => [c.slug, c.id]));
  const userFor = async (phone: string, name: string, cityId: string | undefined, email?: string) =>
    (await prisma.user.findFirst({ where: { phone, deletedAt: null } })) ??
    (await prisma.user.create({
      data: { phone, fullName: name, email, phoneVerifiedAt: new Date(), defaultCityId: cityId, roles: { create: { roleId: customerRole.id } }, identities: { create: { provider: 'PHONE', providerUid: phone } } },
    }));

  // Vendors: owners sign in to the vendor app with phone OTP (code printed in the API log).
  const vendorIds: Record<string, string> = {};
  for (const [i, d] of VENDORS.entries()) {
    const cityId = cities[d.city] ?? kochi.id;
    const owner = await userFor(d.phone, d.owner, cityId);
    const approved = d.status === 'ACTIVE' || d.status === 'SUSPENDED';
    const existing = await prisma.vendor.findUnique({ where: { slug: d.slug } });
    const v =
      existing ??
      (await prisma.vendor.create({
        data: {
          ownerUserId: owner.id, businessName: d.name, slug: d.slug, legalType: 'PROPRIETORSHIP', description: { en: d.about }, phone: d.phone,
          email: `${d.slug.replace(/^demo-/, '')}@example.com`, cityId, status: d.status, verifiedAt: approved ? new Date() : null,
          // Spread sign-up times so the admin's activity feed and "waiting" columns look realistic.
          createdAt: new Date(Date.now() - (VENDORS.length - i) * 26 * 3_600_000),
          categories: { create: d.categories.map((slug) => ({ categoryId: cats[slug], status: approved ? ('APPROVED' as const) : ('PENDING' as const) })) },
          serviceAreas: { create: { cityId } },
          staff: { create: { userId: owner.id, role: 'OWNER', status: 'ACTIVE' } },
          verificationLogs: { create: { toStatus: d.status, actorId: owner.id, note: 'demo seed' } },
        },
      }));
    // Logo + cover (only fills empty slots, never overwrites a real upload).
    if (!v.logoUrl || !v.coverUrl) {
      await prisma.vendor.update({ where: { id: v.id }, data: { logoUrl: v.logoUrl ?? photo(`${d.slug}-logo`, 240, 240), coverUrl: v.coverUrl ?? photo(`${d.slug}-cover`, 1600, 500) } });
    }
    vendorIds[d.slug] = v.id;
  }

  for (const s of SERVICES) {
    if (await prisma.service.findUnique({ where: { slug: s.slug } })) {
      console.log(`skip ${s.slug} (exists)`);
      continue;
    }
    const cheapest = s.packages.length ? Math.min(...s.packages.map((p) => p.rupees)) : null;
    const vendor = { id: vendorIds[s.vendor ?? 'demo-kochi-events-co']! };
    await prisma.$transaction(async (tx) => {
      const svc = await tx.service.create({
        data: {
          vendorId: vendor.id, categoryId: cats[s.category], slug: s.slug, title: { en: s.title }, description: { en: s.description }, attributes: s.attributes,
          cityId: kochi.id, status: 'PUBLISHED', publishedAt: new Date(), priceFromMinor: cheapest === null ? null : BigInt(cheapest * 100),
          minGuests: s.minGuests, maxGuests: s.maxGuests, instantBook: s.instant, cancellationPolicyId: policy.id,
          packages: { create: s.packages.map((p, i) => ({ name: { en: p.name }, description: { en: p.description }, priceModel: p.priceModel, priceMinor: BigInt(p.rupees * 100), includedHours: p.includedHours, sort: i })) },
          addons: { create: s.addons.map((a) => ({ name: { en: a.name }, priceModel: a.priceModel, priceMinor: BigInt(a.rupees * 100), maxQty: a.maxQty })) },
        },
      });
      if (s.resource) {
        const r = s.resource;
        const res = await tx.resource.create({
          data: {
            vendorId: vendor.id, resourceType: r.type, name: r.name, capacityMode: 'EXCLUSIVE', seatingCapacity: r.seating,
            rules: { create: [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => r.rules.map((x) => ({ weekday, slotName: x.name ? { en: x.name } : undefined, startTime: time(x.start), endTime: time(x.end) }))) },
          },
        });
        await tx.serviceResource.create({ data: { serviceId: svc.id, resourceId: res.id } });
      }
      // Same full-text document the vendor publish flow builds (vendor-services.service.ts refreshSearch).
      await tx.$executeRaw`
        UPDATE services s SET search_vector =
            setweight(to_tsvector('simple', coalesce(s.title->>'en', '')), 'A')
         || setweight(to_tsvector('simple', coalesce(c.name->>'en', '')), 'B')
         || setweight(to_tsvector('simple', coalesce(s.description->>'en', '')), 'C')
          FROM categories c WHERE c.id = s.category_id AND s.id = ${svc.id}::uuid`;
    });
    console.log(`created ${s.slug}`);
  }

  // Photo galleries for demo listings that have none yet.
  for (const s of SERVICES) {
    const svc = await prisma.service.findUnique({ where: { slug: s.slug }, select: { id: true, _count: { select: { media: true } } } });
    if (!svc || svc._count.media > 0) continue;
    await prisma.serviceMedia.createMany({
      data: [1, 2, 3, 4].map((n, i) => ({ serviceId: svc.id, kind: 'IMAGE' as const, url: photo(`${s.slug}-${n}`), thumbUrl: photo(`${s.slug}-${n}`, 480, 320), width: 1200, height: 800, sort: i, status: 'READY' as const })),
    });
  }

  // Customers (+ one past, revoked session each so the admin "Platform used" column has data).
  for (const c of CUSTOMERS) {
    const exists = await prisma.user.findFirst({ where: { phone: c.phone, deletedAt: null }, select: { id: true } });
    if (exists) continue;
    const at = new Date(Date.now() - c.daysAgo * 86_400_000);
    await prisma.user.create({
      data: {
        phone: c.phone, fullName: c.name, email: c.email, phoneVerifiedAt: at, defaultCityId: cities[c.city], createdAt: at, lastLoginAt: at,
        roles: { create: { roleId: customerRole.id } },
        identities: { create: { provider: 'PHONE', providerUid: c.phone } },
        sessions: {
          create: {
            app: 'CUSTOMER', platform: c.platform, deviceName: 'demo device', refreshTokenHash: randomBytes(32).toString('hex'), familyId: randomUUID(),
            expiresAt: at, revokedAt: at, createdAt: at,
          },
        },
      },
    });
  }

  console.log(`Demo data ready. Vendor app logins: ${VENDORS.map((v) => `${v.phone} (${v.name}, ${v.status})`).join(', ')}. OTP is printed in the API log.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
