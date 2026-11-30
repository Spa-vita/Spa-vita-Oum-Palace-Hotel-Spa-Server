import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import type { AdminRequestUser } from '../auth/permissions/permissions.guard';
import { RequirePermission } from '../auth/permissions/require-permission.decorator';
import { AdminUsersService } from './admin-users.service';
import { CreateAdminUserDto } from './dto/create-admin-user.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';

@Controller('admin/users')
@UseGuards(AuthGuard('jwt-admin'), PermissionsGuard)
@RequirePermission('users', 'manage')
export class AdminUsersController {
  private readonly logger = new Logger(AdminUsersController.name);

  constructor(private readonly adminUsers: AdminUsersService) {}

  @Get()
  async list() {
    this.logger.log('GET /admin/users');
    return this.adminUsers.listPublic();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateAdminUserDto) {
    this.logger.log(`POST /admin/users — email=${dto.email}`);
    return this.adminUsers.createWithPermissions(dto);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateAdminUserDto) {
    this.logger.log(`PATCH /admin/users/${id}`);
    return this.adminUsers.update(id, dto);
  }

  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @Req() req: { user: AdminRequestUser },
  ) {
    this.logger.log(`DELETE /admin/users/${id}`);
    await this.adminUsers.remove(id, req.user.userId);
    return { ok: true as const };
  }
}
