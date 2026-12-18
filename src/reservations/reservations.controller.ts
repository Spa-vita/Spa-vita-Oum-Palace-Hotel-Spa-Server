import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { RequirePermission } from '../auth/permissions/require-permission.decorator';
import { CreateReservationDto } from './dto/create-reservation.dto';
import { ListReservationsQueryDto } from './dto/list-reservations-query.dto';
import { UpdateReservationStatusDto } from './dto/update-reservation-status.dto';
import { ReservationsService } from './reservations.service';

@Controller('reservations')
export class ReservationsController {
  private readonly logger = new Logger(ReservationsController.name);

  constructor(private readonly reservations: ReservationsService) {}

  /** Public: création d'une réservation depuis le site */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateReservationDto) {
    this.logger.log(
      `POST /reservations — guest=${dto.guest.email}, room=${dto.summary.roomId}, type=${dto.type}`,
    );
    return this.reservations.create(dto);
  }

  /**
   * Admin listing with PMS segment badges + table fields + footer aggregates.
   * ?segment=toutes|arrivees_jour|departs_jour|en_sejour|a_venir|a_appeler|non_payees|payees|annulees
   * ?status=pending|paid|confirmed|cancelled|all (ignored when segment ≠ toutes)
   * Optional: search|q, from, to, limit, offset, sort, order. Legacy ?all=true|false.
   * Response: { counts, items, aggregates, pagination }.
   * Export: GET /admin/reservations/export
   */
  @Get()
  @UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
  @RequirePermission('reservations', 'view')
  async list(@Query() query: ListReservationsQueryDto) {
    this.logger.log(
      `GET /reservations — admin list segment=${query.segment ?? 'toutes'} status=${query.status ?? 'all'}`,
    );
    const result = await this.reservations.list(query);
    this.logger.log(
      `GET /reservations — ${result.items.length}/${result.pagination.total} réservation(s)`,
    );
    return result;
  }

  /** Admin: détail par id ou référence (tous statuts, y compris pending). */
  @Get(':id')
  @UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
  @RequirePermission('reservations', 'view')
  async getOne(@Param('id') id: string) {
    this.logger.log(`GET /reservations/${id}`);
    const item = await this.reservations.findByIdOrReference(id);
    return { item };
  }

  /** Admin: modifier le status d'une réservation */
  @Patch(':id')
  @UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
  @RequirePermission('reservations', 'manage')
  async patchStatus(
    @Param('id') id: string,
    @Body() dto: UpdateReservationStatusDto,
  ) {
    this.logger.log(`PATCH /reservations/${id} — status=${dto.status}`);
    const item = await this.reservations.updateStatus(id, dto.status);
    return { item };
  }
}
