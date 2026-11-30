import { Controller, Get, Logger, Param, Query } from '@nestjs/common';
import { RoomQuoteQueryDto } from './dto/room-quote-query.dto';
import { RoomPriceOverridesService } from './room-price-overrides.service';

/** Public read-only nightly quote. No auth. */
@Controller('rooms')
export class PublicRoomQuoteController {
  private readonly logger = new Logger(PublicRoomQuoteController.name);

  constructor(private readonly overrides: RoomPriceOverridesService) {}

  @Get(':id/quote')
  async quote(@Param('id') id: string, @Query() query: RoomQuoteQueryDto) {
    this.logger.log(
      `GET /rooms/${id}/quote — ${query.checkIn}→${query.checkOut}`,
    );
    return this.overrides.quote(id, query.checkIn, query.checkOut);
  }
}
