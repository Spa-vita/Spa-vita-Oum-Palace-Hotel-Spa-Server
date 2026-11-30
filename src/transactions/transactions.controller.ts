import {
  Controller,
  DefaultValuePipe,
  Get,
  Logger,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { RequirePermission } from '../auth/permissions/require-permission.decorator';
import { TransactionsService } from './transactions.service';

@Controller('admin/transactions')
@UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
export class TransactionsController {
  private readonly logger = new Logger(TransactionsController.name);

  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  @RequirePermission('finance', 'view')
  async list(
    @Query('limit', new DefaultValuePipe(200), ParseIntPipe) limit: number,
  ) {
    this.logger.log(`GET /admin/transactions — limit=${limit}`);
    const items = await this.transactions.list(limit);
    return { items };
  }
}
