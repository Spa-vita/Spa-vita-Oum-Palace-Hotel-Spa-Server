import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AdminUsersModule } from './admin-users/admin-users.module';
import { AuthModule } from './auth/auth.module';
import { PermissionsModule } from './auth/permissions/permissions.module';
import { HealthModule } from './health/health.module';
import { PaymentModule } from './payment/payment.module';
import { ReservationsModule } from './reservations/reservations.module';
import { RoomsModule } from './rooms/rooms.module';
import { DatabaseModule } from './database/database.module';
import { RoomUnitsModule } from './room-units/room-units.module';
import { AvailabilityBlocksModule } from './availability-blocks/availability-blocks.module';
import { NotificationsModule } from './notifications/notifications.module';
import { TransactionsModule } from './transactions/transactions.module';
import { RoomPriceOverridesModule } from './room-price-overrides/room-price-overrides.module';
import { AdminOverviewModule } from './admin-overview/admin-overview.module';
import { AdminCalendarModule } from './admin-calendar/admin-calendar.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    DatabaseModule,
    ThrottlerModule.forRoot({
      throttlers: [
        {
          ttl: 60_000,
          limit: 200,
        },
      ],
      errorMessage:
        'Too many attempts from this address. Please try again later.',
    }),
    PermissionsModule,
    AdminUsersModule,
    AuthModule,
    HealthModule,
    PaymentModule,
    ReservationsModule,
    RoomsModule,
    RoomUnitsModule,
    AvailabilityBlocksModule,
    NotificationsModule,
    TransactionsModule,
    RoomPriceOverridesModule,
    AdminOverviewModule,
    AdminCalendarModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
