import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser, Public } from '../../common/auth/decorators.js';
import { AuthService } from './auth.service.js';
import { OtpService } from './otp.service.js';
import type { AuthUser, ClientContext } from './auth.types.js';
import { EmailLoginDto, EmailRegisterDto, GoogleLoginDto, LogoutDto, RefreshDto, SendOtpDto, VendorSignupStartDto, VendorSignupVerifyDto, VerifyOtpDto } from './dto/auth.dto.js';

/** docs/11-api.md §16.1 */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly otp: OtpService,
  ) {}

  @Public() @Post('otp/send') @HttpCode(200)
  sendOtp(@Body() dto: SendOtpDto, @Req() req: Request) {
    return this.otp.send(dto.phone, 'LOGIN', clientOf(req).ip);
  }

  @Public() @Post('otp/verify') @HttpCode(200)
  verifyOtp(@Body() dto: VerifyOtpDto, @Req() req: Request) {
    return this.auth.loginWithPhone(dto.phone, dto.code, dto.app, dto.device ?? {}, clientOf(req));
  }

  /** Vendor app sign-up, step 1: checks phone/email are free, sends an OTP to the phone. */
  @Public() @Post('vendor/signup/start') @HttpCode(200)
  vendorSignupStart(@Body() dto: VendorSignupStartDto, @Req() req: Request) {
    return this.auth.startVendorSignup(dto, clientOf(req).ip);
  }

  /** Step 2: same form + OTP code → account (phone + email/password) and VENDOR tokens. */
  @Public() @Post('vendor/signup/verify')
  vendorSignupVerify(@Body() dto: VendorSignupVerifyDto, @Req() req: Request) {
    const { device, ...input } = dto;
    return this.auth.completeVendorSignup(input, device ?? {}, clientOf(req));
  }

  @Public() @Post('email/register')
  registerEmail(@Body() dto: EmailRegisterDto, @Req() req: Request) {
    return this.auth.registerEmail(dto.email.toLowerCase(), dto.password, dto.full_name.trim(), dto.app, dto.device ?? {}, clientOf(req));
  }

  @Public() @Post('email/login') @HttpCode(200)
  loginEmail(@Body() dto: EmailLoginDto, @Req() req: Request) {
    return this.auth.loginEmail(dto.email.toLowerCase(), dto.password, dto.app, dto.device ?? {}, clientOf(req));
  }

  @Public() @Post('google') @HttpCode(200)
  google(@Body() dto: GoogleLoginDto, @Req() req: Request) {
    return this.auth.loginGoogle(dto.id_token, dto.app, dto.device ?? {}, clientOf(req));
  }

  @Public() @Post('refresh') @HttpCode(200)
  refresh(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.auth.refresh(dto.refresh_token, clientOf(req));
  }

  @Post('logout') @HttpCode(204)
  async logout(@CurrentUser() user: AuthUser, @Body() dto: LogoutDto) {
    await this.auth.logout(user, dto.all_devices ?? false);
  }

  @Get('sessions')
  async sessions(@CurrentUser() user: AuthUser) {
    return { data: await this.auth.listSessions(user) };
  }

  @Delete('sessions/:id') @HttpCode(204)
  async revoke(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.auth.revokeSession(user, id);
  }
}

function clientOf(req: Request): ClientContext {
  return { ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 500) };
}
