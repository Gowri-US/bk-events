import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AddressesService } from './addresses.service.js';
import { MeController } from './me.controller.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [AuthModule],
  controllers: [MeController],
  providers: [UsersService, AddressesService, NotificationPreferencesService],
  exports: [UsersService],
})
export class UsersModule {}
