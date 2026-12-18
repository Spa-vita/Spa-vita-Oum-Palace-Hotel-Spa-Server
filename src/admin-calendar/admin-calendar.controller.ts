import {
  Body,
  Controller,
  Get,
  Logger,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { RequirePermission } from '../auth/permissions/require-permission.decorator';
import { AdminCalendarService } from './admin-calendar.service';
import { CalendarQueryDto } from './dto/calendar-query.dto';
import { PatchCalendarCapacityDto } from './dto/patch-calendar-capacity.dto';
import { PatchCalendarCloseDto } from './dto/patch-calendar-close.dto';
import { PatchCalendarPriceDto } from './dto/patch-calendar-price.dto';

/**
 * Channel-manager style "Calendrier des chambres".
 * Nest paths (Next BFF mounts under /api): GET/PATCH /admin/calendar...
 */
@Controller('admin/calendar')
@UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
export class AdminCalendarController {
  private readonly logger = new Logger(AdminCalendarController.name);

  constructor(private readonly calendar: AdminCalendarService) {}

  @Get()
  @RequirePermission('disponibilites', 'view')
  async get(@Query() query: CalendarQueryDto) {
    this.logger.log(`GET /admin/calendar — ${query.from}→${query.to}`);
    return this.calendar.getCalendar(query.from, query.to);
  }

  @Patch('price')
  @RequirePermission('disponibilites', 'manage')
  async patchPrice(@Body() dto: PatchCalendarPriceDto) {
    this.logger.log(
      `PATCH /admin/calendar/price — room=${dto.roomId} ${dto.from}→${dto.to} price=${dto.flexiblePrice}`,
    );
    return this.calendar.patchPrice(dto);
  }

  @Patch('capacity')
  @RequirePermission('disponibilites', 'manage')
  async patchCapacity(@Body() dto: PatchCalendarCapacityDto) {
    this.logger.log(
      `PATCH /admin/calendar/capacity — room=${dto.roomId} ${dto.from}→${dto.to} capacity=${dto.capacity}`,
    );
    return this.calendar.patchCapacity(dto);
  }

  @Patch('close')
  @RequirePermission('disponibilites', 'manage')
  async patchClose(@Body() dto: PatchCalendarCloseDto) {
    this.logger.log(
      `PATCH /admin/calendar/close — room=${dto.roomId} ${dto.from}→${dto.to} closed=${dto.closed}`,
    );
    return this.calendar.patchClose(dto);
  }
}
