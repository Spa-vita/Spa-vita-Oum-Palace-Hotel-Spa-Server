import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { DatabaseService } from '../database/database.service';
import { normalizePermissions } from '../auth/permissions/permissions.types';
import { AdminUser, AdminUserPublic } from './admin-user.types';
import { CreateAdminUserDto } from './dto/create-admin-user.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';

const BCRYPT_ROUNDS = 12;

interface AdminUserRow {
  id: string;
  email: string;
  password_hash: string;
  permissions: unknown;
  created_at: string | Date;
}

const SELECT_COLS = 'id, email, password_hash, permissions, created_at';

function toIso(value: string | Date): string {
  return typeof value === 'string' ? value : value.toISOString();
}

function mapRow(row: AdminUserRow): AdminUser {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    permissions: normalizePermissions(row.permissions),
    createdAt: new Date(row.created_at),
  };
}

function toPublic(user: AdminUser): AdminUserPublic {
  return {
    id: user.id,
    email: user.email,
    permissions: user.permissions,
    created_at: user.createdAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: string; message?: string };
  if (e.code === '23505') return true;
  const msg = e.message?.toLowerCase?.() ?? '';
  return msg.includes('duplicate') || msg.includes('unique');
}

function isInvalidUuid(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { code?: string }).code === '22P02';
}

@Injectable()
export class AdminUsersService {
  private readonly logger = new Logger(AdminUsersService.name);

  constructor(private readonly db: DatabaseService) {}

  async count(): Promise<number> {
    const { rows } = await this.db.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM admin_users',
    );
    return Number(rows[0]?.count ?? 0);
  }

  async findByEmail(email: string): Promise<AdminUser | null> {
    const normalized = email.trim().toLowerCase();
    const { rows } = await this.db.query<AdminUserRow>(
      `SELECT ${SELECT_COLS}
       FROM admin_users
       WHERE email = $1
       LIMIT 1`,
      [normalized],
    );
    const data = rows[0] ?? null;
    return data ? mapRow(data) : null;
  }

  async findById(id: string): Promise<AdminUser | null> {
    try {
      const { rows } = await this.db.query<AdminUserRow>(
        `SELECT ${SELECT_COLS}
         FROM admin_users
         WHERE id = $1
         LIMIT 1`,
        [id],
      );
      const data = rows[0] ?? null;
      return data ? mapRow(data) : null;
    } catch (e) {
      if (isInvalidUuid(e)) return null;
      throw e;
    }
  }

  async listPublic(): Promise<AdminUserPublic[]> {
    try {
      const { rows } = await this.db.query<AdminUserRow>(
        `SELECT ${SELECT_COLS}
         FROM admin_users
         ORDER BY created_at ASC`,
      );
      return rows.map((row) => toPublic(mapRow(row)));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`listPublic() database error: ${message}`);
      throw new InternalServerErrorException('Failed to list admin users');
    }
  }

  async create(email: string, plainPassword: string): Promise<AdminUser> {
    const passwordHash = await bcrypt.hash(plainPassword, BCRYPT_ROUNDS);
    const { rows } = await this.db.query<AdminUserRow>(
      `INSERT INTO admin_users (email, password_hash)
       VALUES ($1, $2)
       RETURNING ${SELECT_COLS}`,
      [email.trim().toLowerCase(), passwordHash],
    );
    const data = rows[0];
    if (!data) {
      throw new Error('Failed to create admin user');
    }
    return mapRow(data);
  }

  async createWithPermissions(
    dto: CreateAdminUserDto,
  ): Promise<AdminUserPublic> {
    const email = dto.email.trim().toLowerCase();
    const permissions = normalizePermissions(dto.permissions);
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    try {
      const { rows } = await this.db.query<AdminUserRow>(
        `INSERT INTO admin_users (email, password_hash, permissions)
         VALUES ($1, $2, $3::jsonb)
         RETURNING ${SELECT_COLS}`,
        [email, passwordHash, JSON.stringify(permissions)],
      );
      const data = rows[0];
      if (!data) {
        throw new InternalServerErrorException('Failed to create admin user');
      }
      return toPublic(mapRow(data));
    } catch (e) {
      if (e instanceof InternalServerErrorException) throw e;
      if (isUniqueViolation(e)) {
        throw new ConflictException(`Email "${email}" already exists`);
      }
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`createWithPermissions() database error: ${message}`);
      throw new InternalServerErrorException('Failed to create admin user');
    }
  }

  async update(
    id: string,
    dto: UpdateAdminUserDto,
  ): Promise<AdminUserPublic> {
    if (dto.permissions === undefined && dto.password === undefined) {
      throw new BadRequestException(
        'At least one of permissions or password is required',
      );
    }

    const current = await this.findById(id);
    if (!current) {
      throw new NotFoundException(`Admin user "${id}" not found`);
    }

    const nextPermissions =
      dto.permissions !== undefined
        ? normalizePermissions(dto.permissions)
        : current.permissions;

    if (
      current.permissions.users === 'manage' &&
      nextPermissions.users !== 'manage'
    ) {
      await this.assertNotLastUsersManager(id);
    }

    const patch: Record<string, unknown> = {};
    if (dto.permissions !== undefined) {
      patch.permissions = nextPermissions;
    }
    if (dto.password !== undefined) {
      patch.password_hash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    }

    const setClauses: string[] = [];
    const values: unknown[] = [];
    let i = 1;
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'permissions') {
        setClauses.push(`${key} = $${i}::jsonb`);
        values.push(JSON.stringify(value));
      } else {
        setClauses.push(`${key} = $${i}`);
        values.push(value);
      }
      i += 1;
    }
    values.push(id);

    try {
      const { rows } = await this.db.query<AdminUserRow>(
        `UPDATE admin_users SET ${setClauses.join(', ')}
         WHERE id = $${i}
         RETURNING ${SELECT_COLS}`,
        values,
      );
      const data = rows[0] ?? null;
      if (!data) {
        throw new NotFoundException(`Admin user "${id}" not found`);
      }
      return toPublic(mapRow(data));
    } catch (e) {
      if (
        e instanceof NotFoundException ||
        e instanceof ForbiddenException ||
        e instanceof BadRequestException
      ) {
        throw e;
      }
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`update() database error: ${message}`);
      throw new InternalServerErrorException('Failed to update admin user');
    }
  }

  async remove(id: string, callerId: string): Promise<void> {
    if (id === callerId) {
      throw new ForbiddenException('Cannot delete your own account');
    }

    const target = await this.findById(id);
    if (!target) {
      throw new NotFoundException(`Admin user "${id}" not found`);
    }

    if (target.permissions.users === 'manage') {
      await this.assertNotLastUsersManager(id);
    }

    try {
      const { rows } = await this.db.query<{ id: string }>(
        `DELETE FROM admin_users WHERE id = $1 RETURNING id`,
        [id],
      );
      if (!rows[0]) {
        throw new NotFoundException(`Admin user "${id}" not found`);
      }
    } catch (e) {
      if (e instanceof NotFoundException || e instanceof ForbiddenException) {
        throw e;
      }
      if (isInvalidUuid(e)) {
        throw new NotFoundException(`Admin user "${id}" not found`);
      }
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`remove() database error: ${message}`);
      throw new InternalServerErrorException('Failed to delete admin user');
    }
  }

  async validatePassword(
    plain: string,
    passwordHash: string,
  ): Promise<boolean> {
    return bcrypt.compare(plain, passwordHash);
  }

  private async assertNotLastUsersManager(excludeId: string): Promise<void> {
    const { rows } = await this.db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM admin_users
       WHERE id <> $1
         AND permissions->>'users' = 'manage'`,
      [excludeId],
    );
    const remaining = Number(rows[0]?.count ?? 0);
    if (remaining < 1) {
      throw new ForbiddenException(
        'Cannot remove the last account with users:manage',
      );
    }
  }
}
