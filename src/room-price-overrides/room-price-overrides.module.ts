import { Module } from '@nestjs/common';
import { PublicRoomQuoteController } from './public-room-quote.controller';
import { RoomPriceOverridesController } from './room-price-overrides.controller';
import { RoomPriceOverridesService } from './room-price-overrides.service';

@Module({
  controllers: [RoomPriceOverridesController, PublicRoomQuoteController],
  providers: [RoomPriceOverridesService],
  exports: [RoomPriceOverridesService],
})
export class RoomPriceOverridesModule {}
