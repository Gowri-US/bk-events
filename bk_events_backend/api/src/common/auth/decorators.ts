import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AppKind } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../../modules/auth/auth.types.js';
import type { PermissionKey } from './permissions.js';

export const IS_PUBLIC = 'isPublic';
export const REQUIRED_PERMISSIONS = 'requiredPermissions';
export const ALLOWED_APPS = 'allowedApps';

/** Opt a route out of the global JwtAuthGuard. Everything else requires a valid access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Caller must hold every listed permission (via token roles → role_permissions). */
export const RequirePermissions = (...permissions: PermissionKey[]) => SetMetadata(REQUIRED_PERMISSIONS, permissions);

/** Restrict a route/controller to tokens issued for these apps (e.g. vendor routes reject customer tokens). */
export const Apps = (...apps: AppKind[]) => SetMetadata(ALLOWED_APPS, apps);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<{ user: AuthUser }>().user;
});
