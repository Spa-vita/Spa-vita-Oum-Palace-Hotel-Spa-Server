export const ADMIN_MODULES = [
  'dashboard',
  'reservations',
  'disponibilites',
  'chambres',
  'finance',
  'users',
] as const;

export type AdminModule = (typeof ADMIN_MODULES)[number];

export const ACCESS_LEVELS = ['none', 'view', 'manage'] as const;

export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export type AdminPermissions = Record<AdminModule, AccessLevel>;

export const FULL_OWNER_PERMISSIONS: AdminPermissions = {
  dashboard: 'manage',
  reservations: 'manage',
  disponibilites: 'manage',
  chambres: 'manage',
  finance: 'manage',
  users: 'manage',
};

const LEVEL_RANK: Record<AccessLevel, number> = {
  none: 0,
  view: 1,
  manage: 2,
};

export function emptyPermissions(): AdminPermissions {
  return {
    dashboard: 'none',
    reservations: 'none',
    disponibilites: 'none',
    chambres: 'none',
    finance: 'none',
    users: 'none',
  };
}

export function isAccessLevel(value: unknown): value is AccessLevel {
  return (
    typeof value === 'string' &&
    (ACCESS_LEVELS as readonly string[]).includes(value)
  );
}

/** Normalize any jsonb/JWT blob into a full AdminPermissions map. */
export function normalizePermissions(raw: unknown): AdminPermissions {
  const out = emptyPermissions();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return out;
  }
  const obj = raw as Record<string, unknown>;
  for (const mod of ADMIN_MODULES) {
    const level = obj[mod];
    if (isAccessLevel(level)) {
      out[mod] = level;
    }
  }
  return out;
}

export function hasPermission(
  permissions: AdminPermissions | undefined,
  module: AdminModule,
  minLevel: 'view' | 'manage',
): boolean {
  const level = permissions?.[module] ?? 'none';
  return LEVEL_RANK[level] >= LEVEL_RANK[minLevel];
}
