import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard.js';
import { PermissionsGuard } from '../../common/auth/permissions.guard.js';
import { RbacService } from '../../common/auth/rbac.service.js';
import { AdminAuthController } from './admin-auth.controller.js';
import { AdminAuthService } from './admin-auth.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { GoogleVerifier } from './google-verifier.js';
import { OtpService } from './otp.service.js';
import { TokenService } from './token.service.js';

@Module({
  controllers: [AuthController, AdminAuthController],
  providers: [
    AuthService,
    AdminAuthService,
    OtpService,
    TokenService,
    GoogleVerifier,
    // SmsProvider comes from the global MessagingModule (console in dev, MSG91 when SMS_PROVIDER=msg91).
    RbacService,
    // Order matters: authenticate first, then authorize.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [AuthService, TokenService, OtpService, RbacService],
})
export class AuthModule {}
