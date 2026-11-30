import { SetMetadata } from '@nestjs/common';
import { AdminModule } from './permissions.types';

export const PERMISSION_KEY = 'admin_permission';

export type RequiredPermission = {
  module: AdminModule;
  minLevel: 'view' | 'manage';
};

/** Require at least `minLevel` on `module` (manage implies view). */
export const RequirePermission = (
  module: AdminModule,
  minLevel: 'view' | 'manage',
) => SetMetadata(PERMISSION_KEY, { module, minLevel } satisfies RequiredPermission);
