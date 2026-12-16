import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { ConfigModule } from './config/config.module.js';
import { AuditModule } from './infra/audit/audit.service.js';
import { EncryptionModule } from './infra/crypto/encryption.service.js';
import { StorageModule } from './infra/storage/storage.service.js';
import { RealtimeModule } from './infra/realtime/realtime.bus.js';
import { MessagingModule } from './infra/messaging/providers.js';
import { PrismaModule } from './infra/prisma/prisma.module.js';
import { AdminOpsModule } from './modules/admin/admin-ops.module.js';
import { BannersModule } from './modules/admin/banners.module.js';
import { AdminUsersModule } from './modules/admin/admin-users.module.js';
import { SupportModule } from './modules/support/support.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CategoriesModule } from './modules/categories/categories.module.js';
import { MediaModule } from './modules/media/media.controller.js';
import { AvailabilityModule } from './modules/availability/availability.module.js';
import { BookingsModule } from './modules/bookings/bookings.module.js';
import { EventsModule } from './modules/events/events.controller.js';
import { CouponsModule } from './modules/payments/coupons.module.js';
import { ReconciliationModule } from './modules/payments/reconciliation.module.js';
import { InvoicesModule } from './modules/invoices/invoices.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { ReviewsModule } from './modules/reviews/reviews.module.js';
import { RfqsModule } from './modules/rfqs/rfqs.module.js';
import { PayoutsModule } from './modules/payouts/payouts.module.js';
import { SearchModule } from './modules/search/search.module.js';
import { ServicesModule } from './modules/services/services.module.js';
import { VendorsModule } from './modules/vendors/vendors.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { AdminListingsModule } from './modules/services/admin-listings.module.js';
import { InvitationsModule } from './modules/invitations/invitations.module.js';
import { HealthController } from './modules/health/health.controller.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Traces/errors/metrics via NestJS Observe. Run `npx @nestjs/observe link` to write keys into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
    ConfigModule,
    PrismaModule,
    AuditModule,
    EncryptionModule,
    StorageModule,
    RealtimeModule,
    MessagingModule,
    SettingsModule,
    AuthModule,
    UsersModule,
    CategoriesModule,
    MediaModule,
    VendorsModule,
    ServicesModule,
    AdminListingsModule,
    AvailabilityModule,
    EventsModule,
    InvitationsModule,
    BookingsModule,
    PaymentsModule,
    BillingModule,
    CouponsModule,
    ReconciliationModule,
    InvoicesModule,
    PayoutsModule,
    SearchModule,
    NotificationsModule,
    ReviewsModule,
    RfqsModule,
    ChatModule,
    AdminUsersModule,
    AdminOpsModule,
    BannersModule,
    SupportModule,
    // Feature modules (docs/08-architecture.md §13.2) are added under src/modules/<name>/.
  ],
  controllers: [HealthController],
})
export class AppModule {}
