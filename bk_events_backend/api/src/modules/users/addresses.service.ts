import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error.js';
import { isForeignKeyViolation } from '../../common/errors/prisma-errors.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { PrismaClient } from '../../generated/prisma/client.js';

export interface AddressInput {
  label?: string;
  line1: string;
  line2?: string;
  locality_id?: string;
  city_id: string;
  postal_code?: string;
  lat?: number;
  lng?: number;
  is_default?: boolean;
}

export interface AddressRow {
  id: string;
  label: string | null;
  line1: string;
  line2: string | null;
  locality_id: string | null;
  city_id: string;
  postal_code: string | null;
  is_default: boolean;
  lat: number | null;
  lng: number | null;
}

type Tx = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;

/** Saved addresses (docs/03 A1). `location` is PostGIS geography, so it's read/written with raw SQL. */
@Injectable()
export class AddressesService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string): Promise<AddressRow[]> {
    return this.prisma.$queryRaw<AddressRow[]>`
      SELECT id, label, line1, line2, locality_id, city_id, postal_code, is_default,
             ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
        FROM addresses
       WHERE user_id = ${userId}::uuid AND deleted_at IS NULL
       ORDER BY is_default DESC, created_at DESC`;
  }

  async create(userId: string, input: AddressInput): Promise<AddressRow> {
    const id = await this.write(async (tx) => {
      const isFirst = (await tx.address.count({ where: { userId, deletedAt: null } })) === 0;
      const makeDefault = input.is_default || isFirst;
      if (makeDefault) await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      const row = await tx.address.create({
        data: {
          userId,
          label: input.label,
          line1: input.line1,
          line2: input.line2,
          localityId: input.locality_id,
          cityId: input.city_id,
          postalCode: input.postal_code,
          isDefault: makeDefault,
        },
        select: { id: true },
      });
      await setLocation(tx, row.id, input);
      return row.id;
    });
    return this.get(userId, id);
  }

  async update(userId: string, id: string, input: Partial<AddressInput>): Promise<AddressRow> {
    await this.assertOwned(userId, id);
    await this.write(async (tx) => {
      if (input.is_default) await tx.address.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      await tx.address.update({
        where: { id },
        data: {
          label: input.label,
          line1: input.line1,
          line2: input.line2,
          localityId: input.locality_id,
          cityId: input.city_id,
          postalCode: input.postal_code,
          isDefault: input.is_default === true ? true : undefined, // unset only by choosing another default
        },
      });
      await setLocation(tx, id, input);
    });
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    const addr = await this.assertOwned(userId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.address.update({ where: { id }, data: { deletedAt: new Date(), isDefault: false } });
      if (addr.isDefault) {
        const next = await tx.address.findFirst({ where: { userId, deletedAt: null }, orderBy: { createdAt: 'desc' } });
        if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
  }

  private async get(userId: string, id: string): Promise<AddressRow> {
    const row = (await this.list(userId)).find((a) => a.id === id);
    if (!row) throw AppError.notFound('Address');
    return row;
  }

  private async assertOwned(userId: string, id: string) {
    const addr = await this.prisma.address.findFirst({ where: { id, userId, deletedAt: null } });
    if (!addr) throw AppError.notFound('Address'); // 404 for others' records too
    return addr;
  }

  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(fn);
    } catch (e) {
      if (isForeignKeyViolation(e)) throw AppError.rule('Unknown city or locality', [{ field: 'city_id', issue: 'not_found' }]);
      throw e;
    }
  }
}

async function setLocation(tx: Tx, id: string, input: Partial<AddressInput>) {
  if (input.lat === undefined || input.lng === undefined) return;
  await tx.$executeRaw`
    UPDATE addresses SET location = ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)::geography
     WHERE id = ${id}::uuid`;
}
