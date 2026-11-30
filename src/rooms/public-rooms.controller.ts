import { Controller, Get, Logger, Query } from '@nestjs/common';
import { RoomPriceOverridesService } from '../room-price-overrides/room-price-overrides.service';
import { PublicRoomsQueryDto } from './dto/public-rooms-query.dto';
import { RoomsService } from './rooms.service';

/** API publique — chambres actives pour le site (visiteurs). */
@Controller('rooms')
export class PublicRoomsController {
  private readonly logger = new Logger(PublicRoomsController.name);

  constructor(
    private readonly rooms: RoomsService,
    private readonly overrides: RoomPriceOverridesService,
  ) {}

  @Get()
  async list(@Query() query: PublicRoomsQueryDto) {
    const date = query.date ?? RoomPriceOverridesService.todayUtc();
    this.logger.log(`GET /rooms (public) — date=${date}`);
    const rooms = await this.rooms.listPublished();
    const seasonal = await this.overrides.effectiveAmountsByRoomId(date);

    const items = rooms.map(({ updatedAt: _updatedAt, ...item }) => {
      const base = item.pricePerNight.amount;
      const effectivePriceAmount = seasonal.get(item.id) ?? base;
      return {
        ...item,
        effectivePriceAmount,
        isSeasonal: effectivePriceAmount !== base,
      };
    });
    return { items };
  }
}
