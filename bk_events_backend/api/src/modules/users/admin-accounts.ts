import argon2 from 'argon2';
import { AppError } from '../../common/errors/app-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { ARGON2_OPTS } from '../auth/auth.service.js';

export interface NewAccountInput {
  full_name: string;
  phone: string;
  email?: string;
  password?: string;
}

/**
 * Creates a CUSTOMER-role user on behalf of an admin (admin "Add customer" / "Add vendor").
 * Phone is verified by the admin's act of creating the account; the person signs in with phone OTP,
 * or with email + password when both were given. Passwords are only ever stored as argon2id hashes.
 */
export async function createAccountByAdmin(tx: Prisma.TransactionClient, input: NewAccountInput) {
  const email = input.email?.trim().toLowerCase() || undefined;
  const clash = await tx.user.findFirst({
    where: { deletedAt: null, OR: [{ phone: input.phone }, ...(email ? [{ email }] : [])] },
    select: { phone: true, email: true },
  });
  if (clash) {
    const field = clash.phone === input.phone ? 'phone' : 'email';
    throw AppError.conflict(field === 'phone' ? 'PHONE_TAKEN' : 'EMAIL_TAKEN', `An account with this ${field} already exists`);
  }
  const role = await tx.role.findUnique({ where: { key: 'CUSTOMER' }, select: { id: true } });
  if (!role) throw new Error('CUSTOMER role missing — run the seed');
  const passwordHash = email && input.password ? await argon2.hash(input.password, ARGON2_OPTS) : null;
  return tx.user.create({
    data: {
      fullName: input.full_name.trim(),
      phone: input.phone,
      phoneVerifiedAt: new Date(),
      email: email ?? null,
      passwordHash,
      identities: { create: [{ provider: 'PHONE', providerUid: input.phone }, ...(passwordHash && email ? [{ provider: 'EMAIL' as const, providerUid: email }] : [])] },
      roles: { create: { roleId: role.id } },
    },
    select: { id: true, fullName: true, phone: true, email: true },
  });
}
