import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSION_KEY, RequiredPermission } from './require-permission.decorator';
import {
  AdminPermissions,
  hasPermission,
  normalizePermissions,
} from './permissions.types';

export type AdminRequestUser = {
  userId: string;
  email: string;
  permissions: AdminPermissions;
};

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<RequiredPermission | undefined>(
      PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      user?: Partial<AdminRequestUser> & { permissions?: unknown };
    }>();
    const user = request.user;
    const permissions = normalizePermissions(user?.permissions);

    if (!hasPermission(permissions, required.module, required.minLevel)) {
      throw new ForbiddenException(
        `Insufficient permission: ${required.module} requires ${required.minLevel}`,
      );
    }
    return true;
  }
}
