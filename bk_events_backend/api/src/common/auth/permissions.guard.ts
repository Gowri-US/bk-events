import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AppKind } from '../../generated/prisma/enums.js';
import type { AuthUser } from '../../modules/auth/auth.types.js';
import { AppError } from '../errors/app-error.js';
import { ALLOWED_APPS, IS_PUBLIC, REQUIRED_PERMISSIONS } from './decorators.js';
import { RbacService } from './rbac.service.js';

/** Runs after JwtAuthGuard (registration order in AuthModule). Enforces @Apps and @RequirePermissions. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rbac: RbacService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const user = ctx.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user) throw AppError.unauthorized();

    const apps = this.reflector.getAllAndOverride<AppKind[] | undefined>(ALLOWED_APPS, targets);
    if (apps?.length && !apps.includes(user.app)) {
      throw new AppError('FORBIDDEN', 'Not available in this app', HttpStatus.FORBIDDEN);
    }

    // Handler-level and class-level requirements both apply.
    const required = [
      ...(this.reflector.get<string[] | undefined>(REQUIRED_PERMISSIONS, ctx.getClass()) ?? []),
      ...(this.reflector.get<string[] | undefined>(REQUIRED_PERMISSIONS, ctx.getHandler()) ?? []),
    ];
    if (!(await this.rbac.hasAll(user.roles, required))) {
      throw new AppError('FORBIDDEN', 'You do not have permission to do this', HttpStatus.FORBIDDEN);
    }
    return true;
  }
}
