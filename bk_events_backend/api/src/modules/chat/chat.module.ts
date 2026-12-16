import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import { Apps, CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import type { MsgKind } from '../../generated/prisma/enums.js';
import { AuthModule } from '../auth/auth.module.js';
import type { AuthUser } from '../auth/auth.types.js';
import { MediaModule } from '../media/media.controller.js';
import { CurrentVendor, VendorPerm, type VendorContext } from '../vendors/vendor-access.js';
import { VendorContextGuard } from '../vendors/vendor-context.guard.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { ChatGateway } from './chat.gateway.js';
import { ChatService } from './chat.service.js';

const uuid = new ParseUUIDPipe();

export class StartConversationDto {
  @IsUUID() vendor_id!: string;
  @IsOptional() @IsUUID() service_id?: string;
}

export class ListQuery {
  @IsOptional() @IsUUID() cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 20;
}

export class MessagesQuery {
  @IsOptional() @IsUUID() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 30;
}

export class SendMessageDto {
  @IsIn(['TEXT', 'IMAGE', 'BOOKING_CARD']) kind!: MsgKind;
  @ValidateIf((o: SendMessageDto) => o.kind === 'TEXT') @IsString() @Length(1, 2000) body?: string;
  @ValidateIf((o: SendMessageDto) => o.kind === 'IMAGE') @IsUUID() media_id?: string;
  @ValidateIf((o: SendMessageDto) => o.kind === 'BOOKING_CARD') @IsUUID() booking_id?: string;
}

/** Customer side (docs/11 §16.8). */
@Controller('conversations')
@Apps('CUSTOMER')
@RequirePermissions('booking:request')
export class CustomerChatController {
  constructor(private readonly chat: ChatService) {}

  @Post() @HttpCode(200)
  start(@CurrentUser() u: AuthUser, @Body() dto: StartConversationDto) {
    return this.chat.start(u, dto.vendor_id, dto.service_id);
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) {
    return this.chat.list({ side: 'customer', user: u }, q);
  }

  @Get(':id/messages')
  messages(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Query() q: MessagesQuery) {
    return this.chat.messages({ side: 'customer', user: u }, id, q);
  }

  @Post(':id/messages')
  send(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string, @Body() dto: SendMessageDto) {
    return this.chat.send({ side: 'customer', user: u }, id, dto);
  }

  @Post(':id/read') @HttpCode(200)
  read(@CurrentUser() u: AuthUser, @Param('id', uuid) id: string) {
    return this.chat.markRead({ side: 'customer', user: u }, id);
  }
}

/** Vendor team side: owner, managers and coordinators share the business inbox. */
@Controller('vendor/conversations')
@Apps('VENDOR')
@UseGuards(VendorContextGuard)
@VendorPerm('bookings:manage')
export class VendorChatController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Query() q: ListQuery) {
    return this.chat.list({ side: 'vendor', user: u, vendor: v }, q);
  }

  @Get(':id/messages')
  messages(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Query() q: MessagesQuery) {
    return this.chat.messages({ side: 'vendor', user: u, vendor: v }, id, q);
  }

  @Post(':id/messages')
  send(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string, @Body() dto: SendMessageDto) {
    return this.chat.send({ side: 'vendor', user: u, vendor: v }, id, dto);
  }

  @Post(':id/read') @HttpCode(200)
  read(@CurrentUser() u: AuthUser, @CurrentVendor() v: VendorContext, @Param('id', uuid) id: string) {
    return this.chat.markRead({ side: 'vendor', user: u, vendor: v }, id);
  }
}

@Module({
  imports: [AuthModule, MediaModule, VendorsModule],
  controllers: [CustomerChatController, VendorChatController],
  providers: [ChatService, ChatGateway],
})
export class ChatModule {}
