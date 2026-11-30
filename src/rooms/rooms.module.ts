import { Module } from '@nestjs/common';
import { RoomPriceOverridesModule } from '../room-price-overrides/room-price-overrides.module';
import { MediaStorageService } from './media-storage.service';
import { PublicRoomsController } from './public-rooms.controller';
import { RoomsController } from './rooms.controller';
import { RoomsService } from './rooms.service';

@Module({
  imports: [RoomPriceOverridesModule],
  controllers: [PublicRoomsController, RoomsController],
  providers: [RoomsService, MediaStorageService],
  exports: [RoomsService],
})
export class RoomsModule {}
