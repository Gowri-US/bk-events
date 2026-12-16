import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import type { AuthUser } from '../auth/auth.types.js';
import { AddressesService } from './addresses.service.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';
import { UsersService } from './users.service.js';
import {
  AddressDto, ChangePhoneDto, DeleteAccountDto, DeviceTokenDto, PreferencesDto, RequestOtpDto, UpdateAddressDto, UpdateProfileDto,
} from './dto/users.dto.js';

/** Self-service endpoints for the signed-in user (docs/11-api.md §16.2). Always scoped to the token's user. */
@Controller('me')
@RequirePermissions('profile:manage')
export class MeController {
  constructor(
    private readonly users: UsersService,
    private readonly addresses: AddressesService,
    private readonly prefs: NotificationPreferencesService,
  ) {}

  @Get()
  me(@CurrentUser() u: AuthUser) {
    return this.users.getProfile(u.userId);
  }

  @Patch()
  update(@CurrentUser() u: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.users.updateProfile(u.userId, dto);
  }

  @Post('otp') @HttpCode(200)
  requestOtp(@CurrentUser() u: AuthUser, @Body() dto: RequestOtpDto, @Req() req: Request) {
    return this.users.requestOtp(u, dto.purpose, dto.phone, req.ip);
  }

  @Post('phone') @HttpCode(200)
  changePhone(@CurrentUser() u: AuthUser, @Body() dto: ChangePhoneDto) {
    return this.users.changePhone(u.userId, dto.phone, dto.code);
  }

  @Delete() @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Body() dto: DeleteAccountDto) {
    await this.users.deleteAccount(u, dto);
  }

  // ── Addresses ──
  @Get('addresses')
  async listAddresses(@CurrentUser() u: AuthUser) {
    return { data: await this.addresses.list(u.userId) };
  }

  @Post('addresses')
  createAddress(@CurrentUser() u: AuthUser, @Body() dto: AddressDto) {
    return this.addresses.create(u.userId, dto);
  }

  @Patch('addresses/:id')
  updateAddress(@CurrentUser() u: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateAddressDto) {
    return this.addresses.update(u.userId, id, dto);
  }

  @Delete('addresses/:id') @HttpCode(204)
  async deleteAddress(@CurrentUser() u: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.addresses.remove(u.userId, id);
  }

  // ── Devices (FCM) ──
  @Post('devices') @HttpCode(204)
  async registerDevice(@CurrentUser() u: AuthUser, @Body() dto: DeviceTokenDto) {
    await this.users.registerDevice(u, dto.fcm_token, dto.platform);
  }

  @Delete('devices') @HttpCode(204)
  async unregisterDevice(@CurrentUser() u: AuthUser, @Body() dto: DeviceTokenDto) {
    await this.users.unregisterDevice(u.userId, dto.fcm_token);
  }

  // ── Notification preferences ──
  @Get('notification-preferences')
  async getPrefs(@CurrentUser() u: AuthUser) {
    return { data: await this.prefs.get(u.userId) };
  }

  @Put('notification-preferences')
  async setPrefs(@CurrentUser() u: AuthUser, @Body() dto: PreferencesDto) {
    return { data: await this.prefs.set(u.userId, dto.items) };
  }
}
