import { Module } from '@nestjs/common';
import { PublicRoomQuoteController } from './public-room-quote.controller';
import { RoomPriceOverridesController } from './room-price-overrides.controller';
import { RoomPriceOverridesRoomsController } from './room-price-overrides-rooms.controller';
import { RoomPriceOverridesService } from './room-price-overrides.service';

@Module({
  controllers: [
    RoomPriceOverridesController,
    RoomPriceOverridesRoomsController,
    PublicRoomQuoteController,
  ],
  providers: [RoomPriceOverridesService],
  exports: [RoomPriceOverridesService],
})
export class RoomPriceOverridesModule {}
