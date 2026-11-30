import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { RequirePermission } from '../auth/permissions/require-permission.decorator';
import { CreateRoomPriceOverrideDto } from './dto/create-room-price-override.dto';
import { RoomPriceOverridesService } from './room-price-overrides.service';

@Controller('admin/room-price-overrides')
@UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
export class RoomPriceOverridesController {
  private readonly logger = new Logger(RoomPriceOverridesController.name);

  constructor(private readonly overrides: RoomPriceOverridesService) {}

  @Get()
  @RequirePermission('disponibilites', 'view')
  async list(@Query('roomId') roomId?: string) {
    this.logger.log(
      `GET /admin/room-price-overrides${roomId ? ` — roomId=${roomId}` : ''}`,
    );
    const items = await this.overrides.list(roomId);
    return { items };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('disponibilites', 'manage')
  async create(@Body() dto: CreateRoomPriceOverrideDto) {
    this.logger.log(
      `POST /admin/room-price-overrides — room=${dto.room_id} ${dto.start_date}→${dto.end_date}`,
    );
    const item = await this.overrides.create(dto);
    return { item };
  }

  @Delete(':id')
  @RequirePermission('disponibilites', 'manage')
  async remove(@Param('id') id: string) {
    this.logger.log(`DELETE /admin/room-price-overrides/${id}`);
    await this.overrides.remove(id);
    return { ok: true as const };
  }
}
