import { Body, Controller, Get, HttpCode, Injectable, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import argon2 from 'argon2';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { PERMISSIONS } from '../../common/auth/permissions.js';
import { RbacService } from '../../common/auth/rbac.service.js';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/prisma-errors.js';
import { AuditService } from '../../infra/audit/audit.service.js';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';

const ADMIN_SCOPE = { scope: 'ADMIN' as const };
const uuid = new ParseUUIDPipe();

export class CreateAdminDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(1, 120) full_name!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsString({ each: true }) role_keys!: string[];
  /** Shared out-of-band; the admin enrols an authenticator on first sign-in. */
  @IsString() @Length(12, 128) temp_password!: string;
}

export class UpdateAdminDto {
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsString({ each: true }) role_keys?: string[];
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED']) status?: 'ACTIVE' | 'SUSPENDED';
}

export class RoleDto {
  @Matches(/^[A-Z][A-Z0-9_]{2,49}$/) key!: string;
  @IsString() @Length(2, 100) name!: string;
  @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) permissions!: string[];
}

export class UpdateRoleDto {
  @IsOptional() @IsString() @Length(2, 100) name?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) permissions?: string[];
}

/** Admin users & roles (docs/05 C9). Super-admin only (`admin:manage`). */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    const users = await this.prisma.user.findMany({
      where: { deletedAt: null, roles: { some: { role: ADMIN_SCOPE } } },
      include: { roles: { where: { role: ADMIN_SCOPE }, include: { role: { select: { key: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    return users.map((u) => ({ id: u.id, email: u.email, full_name: u.fullName, status: u.status, roles: u.roles.map((r) => r.role.key), mfa_enrolled: !!u.mfaSecretEnc, last_login_at: u.lastLoginAt }));
  }

  async create(actor: AuthUser, dto: CreateAdminDto) {
    const roles = await this.adminRoles(dto.role_keys);
    const email = dto.email.toLowerCase();
    const passwordHash = await argon2.hash(dto.temp_password, { type: argon2.argon2id });
    const user = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findFirst({ where: { email, deletedAt: null } });
      const u = existing
        ? await tx.user.update({ where: { id: existing.id }, data: { passwordHash, fullName: existing.fullName ?? dto.full_name, mfaSecretEnc: null } })
        : await tx.user.create({ data: { email, fullName: dto.full_name, passwordHash, identities: { create: { provider: 'EMAIL', providerUid: email } } } });
      await tx.userRole.createMany({ data: roles.map((r) => ({ userId: u.id, roleId: r.id, grantedBy: actor.userId })), skipDuplicates: true });
      await this.audit.record(actor, 'admin_user.create', 'user', u.id, { after: { email, roles: dto.role_keys } }, tx);
      return u;
    });
    return { id: user.id, email, roles: dto.role_keys, mfa_enrolled: false };
  }

  async update(actor: AuthUser, id: string, dto: UpdateAdminDto) {
    const target = await this.prisma.user.findFirst({ where: { id, deletedAt: null, roles: { some: { role: ADMIN_SCOPE } } }, include: { roles: { include: { role: true } } } });
    if (!target) throw AppError.notFound('Admin user');
    const before = target.roles.filter((r) => r.role.scope === 'ADMIN').map((r) => r.role.key);
    const after = dto.role_keys ?? before;
    const losesSuper = before.includes('SUPER_ADMIN') && (!after.includes('SUPER_ADMIN') || dto.status === 'SUSPENDED');
    if (losesSuper) {
      if (id === actor.userId) throw AppError.rule('You cannot remove your own super-admin access');
      const supers = await this.prisma.user.count({ where: { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { key: 'SUPER_ADMIN' } } } } });
      if (supers <= 1) throw AppError.rule('At least one active super admin is required');
    }
    const roles = dto.role_keys ? await this.adminRoles(dto.role_keys) : null;
    await this.prisma.$transaction(async (tx) => {
      if (roles) {
        await tx.userRole.deleteMany({ where: { userId: id, role: ADMIN_SCOPE } });
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id, grantedBy: actor.userId })) });
      }
      if (dto.status) await tx.user.update({ where: { id }, data: { status: dto.status } });
      // Role or status changes take effect now: existing admin sessions end.
      await tx.authSession.updateMany({ where: { userId: id, app: 'ADMIN', revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record(actor, 'admin_user.update', 'user', id, { before: { roles: before, status: target.status }, after: { roles: after, status: dto.status ?? target.status } }, tx);
    });
    return { id, roles: after, status: dto.status ?? target.status };
  }

  async resetMfa(actor: AuthUser, id: string) {
    const target = await this.prisma.user.findFirst({ where: { id, roles: { some: { role: ADMIN_SCOPE } } } });
    if (!target) throw AppError.notFound('Admin user');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { mfaSecretEnc: null } }),
      this.prisma.authSession.updateMany({ where: { userId: id, app: 'ADMIN', revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.record(actor, 'admin_user.reset_mfa', 'user', id);
    return { id, mfa_enrolled: false };
  }

  // ── Roles ──
  async roles() {
    const rows = await this.prisma.role.findMany({ where: ADMIN_SCOPE, include: { permissions: { include: { permission: { select: { key: true } } } }, _count: { select: { users: true } } }, orderBy: { key: 'asc' } });
    return {
      roles: rows.map((r) => ({ id: r.id, key: r.key, name: r.name, system: r.isSystem, users: r._count.users, permissions: r.permissions.map((p) => p.permission.key).sort() })),
      permissions: Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description })),
    };
  }

  async createRole(actor: AuthUser, dto: RoleDto) {
    const permIds = await this.permissionIds(dto.permissions);
    try {
      const r = await this.prisma.role.create({
        data: { key: dto.key, name: dto.name, scope: 'ADMIN', isSystem: false, permissions: { create: permIds.map((permissionId) => ({ permissionId })) } },
      });
      this.rbac.invalidate();
      await this.audit.record(actor, 'role.create', 'role', r.id, { after: dto });
      return { id: r.id, key: r.key };
    } catch (e) {
      if (isUniqueViolation(e)) throw AppError.conflict('SLUG_TAKEN', 'A role with this key exists');
      throw e;
    }
  }

  /** System roles are reconciled by the seed; only custom roles are editable. */
  async updateRole(actor: AuthUser, id: string, dto: UpdateRoleDto) {
    const r = await this.prisma.role.findFirst({ where: { id, ...ADMIN_SCOPE } });
    if (!r) throw AppError.notFound('Role');
    if (r.isSystem) throw AppError.rule('System roles cannot be edited; create a custom role instead');
    const permIds = dto.permissions ? await this.permissionIds(dto.permissions) : null;
    await this.prisma.$transaction(async (tx) => {
      if (dto.name) await tx.role.update({ where: { id }, data: { name: dto.name } });
      if (permIds) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({ data: permIds.map((permissionId) => ({ roleId: id, permissionId })) });
      }
      await this.audit.record(actor, 'role.update', 'role', id, { after: dto }, tx);
    });
    this.rbac.invalidate();
    return { id, key: r.key };
  }

  private async adminRoles(keys: string[]) {
    const roles = await this.prisma.role.findMany({ where: { key: { in: keys }, ...ADMIN_SCOPE } });
    if (roles.length !== new Set(keys).size) throw AppError.rule('Unknown admin role', [{ field: 'role_keys', issue: 'not_found' }]);
    return roles;
  }

  private async permissionIds(keys: string[]) {
    const unknown = keys.filter((k) => !(k in PERMISSIONS));
    if (unknown.length) throw AppError.rule('Unknown permission', unknown.map((k) => ({ field: 'permissions', issue: k.slice(0, 50) })));
    if (keys.includes('admin:manage')) throw AppError.rule('admin:manage is reserved for SUPER_ADMIN');
    const rows = await this.prisma.permission.findMany({ where: { key: { in: keys } }, select: { id: true } });
    return rows.map((r) => r.id);
  }
}

@Controller('admin')
@Apps('ADMIN')
@RequirePermissions('admin:manage')
export class AdminUsersController {
  constructor(private readonly svc: AdminUsersService) {}

  @Get('users')
  async list() {
    return { data: await this.svc.list() };
  }

  @Post('users')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateAdminDto) {
    return this.svc.create(u, dto);
  }

  @Patch('users/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateAdminDto) {
    return this.svc.update(u, id, dto);
  }

  @Post('users/:id/reset-mfa') @HttpCode(200)
  resetMfa(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.svc.resetMfa(u, id);
  }

  @Get('roles')
  roles() {
    return this.svc.roles();
  }

  @Post('roles')
  createRole(@CurrentUser() u: AuthUser, @Body() dto: RoleDto) {
    return this.svc.createRole(u, dto);
  }

  @Patch('roles/:id')
  updateRole(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateRoleDto) {
    return this.svc.updateRole(u, id, dto);
  }
}

@Module({ imports: [AuthModule], controllers: [AdminUsersController], providers: [AdminUsersService] })
export class AdminUsersModule {}
