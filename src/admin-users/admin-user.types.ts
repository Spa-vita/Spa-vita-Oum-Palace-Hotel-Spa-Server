import { AdminPermissions } from '../auth/permissions/permissions.types';

export interface AdminUser {
  id: string;
  email: string;
  passwordHash: string;
  permissions: AdminPermissions;
  createdAt: Date;
}

/** Public shape for GET /admin/users (no password hash). */
export interface AdminUserPublic {
  id: string;
  email: string;
  permissions: AdminPermissions;
  created_at: string;
}
