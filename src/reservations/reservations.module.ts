import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { RoomPriceOverridesModule } from '../room-price-overrides/room-price-overrides.module';
import { RoomsModule } from '../rooms/rooms.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { AdminReservationsController } from './admin-reservations.controller';
import { ReservationsController } from './reservations.controller';
import { ReservationsService } from './reservations.service';

@Module({
  imports: [
    RoomsModule,
    RoomPriceOverridesModule,
    NotificationsModule,
    TransactionsModule,
  ],
  controllers: [ReservationsController, AdminReservationsController],
  providers: [ReservationsService],
})
export class ReservationsModule {}


