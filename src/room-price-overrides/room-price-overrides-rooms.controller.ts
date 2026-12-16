import {
  Body,
  Controller,
  Logger,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { RequirePermission } from '../auth/permissions/require-permission.decorator';
import { UpdateRoomPriceOverrideDto } from './dto/update-room-price-override.dto';
import { RoomPriceOverridesService } from './room-price-overrides.service';

/** Nested under /admin/rooms — update an existing seasonal override. */
@Controller('admin/rooms')
@UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
export class RoomPriceOverridesRoomsController {
  private readonly logger = new Logger(RoomPriceOverridesRoomsController.name);

  constructor(private readonly overrides: RoomPriceOverridesService) {}

  @Patch(':roomId/price-overrides/:id')
  @RequirePermission('chambres', 'manage')
  async update(
    @Param('roomId') roomId: string,
    @Param('id') id: string,
    @Body() dto: UpdateRoomPriceOverrideDto,
  ) {
    this.logger.log(
      `PATCH /admin/rooms/${roomId}/price-overrides/${id}`,
    );
    return this.overrides.update(roomId, id, dto);
  }
}
