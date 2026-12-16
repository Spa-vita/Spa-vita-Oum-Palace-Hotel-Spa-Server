import { Controller, Get, Logger, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { RequirePermission } from '../auth/permissions/require-permission.decorator';
import { AdminOverviewService } from './admin-overview.service';

@Controller('admin/overview')
@UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
export class AdminOverviewController {
  private readonly logger = new Logger(AdminOverviewController.name);

  constructor(private readonly overview: AdminOverviewService) {}

  @Get('stats')
  @RequirePermission('dashboard', 'view')
  async stats() {
    this.logger.log('GET /admin/overview/stats');
    return this.overview.getStats();
  }
}
