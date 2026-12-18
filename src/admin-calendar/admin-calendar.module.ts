import { Module } from '@nestjs/common';
import { RoomPriceOverridesModule } from '../room-price-overrides/room-price-overrides.module';
import { RoomsModule } from '../rooms/rooms.module';
import { AdminCalendarController } from './admin-calendar.controller';
import { AdminCalendarService } from './admin-calendar.service';

@Module({
  imports: [RoomsModule, RoomPriceOverridesModule],
  controllers: [AdminCalendarController],
  providers: [AdminCalendarService],
})
export class AdminCalendarModule {}
