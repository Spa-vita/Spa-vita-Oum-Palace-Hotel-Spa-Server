import {
  Controller,
  Get,
  Header,
  Logger,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Response } from 'express';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { RequirePermission } from '../auth/permissions/require-permission.decorator';
import { ExportReservationsQueryDto } from './dto/export-reservations-query.dto';
import { ReservationsService } from './reservations.service';

@Controller('admin/reservations')
@UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
export class AdminReservationsController {
  private readonly logger = new Logger(AdminReservationsController.name);

  constructor(private readonly reservations: ReservationsService) {}

  /**
   * Export all rows for current filters (Exporter button).
   * GET /admin/reservations/export?segment=&search=&from=&to=&format=csv|json
   */
  @Get('export')
  @RequirePermission('reservations', 'view')
  @Header('Cache-Control', 'no-store')
  async export(
    @Query() query: ExportReservationsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    this.logger.log(
      `GET /admin/reservations/export — segment=${query.segment ?? 'toutes'} format=${query.format ?? 'csv'}`,
    );
    const exported = await this.reservations.export({
      segment: query.segment,
      search: query.search,
      q: query.q,
      from: query.from,
      to: query.to,
      status: query.status,
      all: query.all,
      sort: query.sort,
      order: query.order,
      format: query.format === 'json' ? 'json' : 'csv',
    });

    res.setHeader('Content-Type', exported.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${exported.filename}"`,
    );

    return new StreamableFile(Buffer.from(exported.body, 'utf8'));
  }
}
