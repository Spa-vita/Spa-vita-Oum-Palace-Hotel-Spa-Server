import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

export const RESERVATION_LIST_STATUSES = [
  'pending',
  'paid',
  'confirmed',
  'cancelled',
  'all',
] as const;

export type ReservationListStatus =
  (typeof RESERVATION_LIST_STATUSES)[number];

export class ListReservationsQueryDto {
  /**
   * Status filter. Default `all` includes pending.
   * Legacy `?all=true` still means all statuses.
   */
  @IsOptional()
  @IsIn([...RESERVATION_LIST_STATUSES])
  status?: ReservationListStatus;

  /** Legacy: `all=true` returns every status (same as status=all). */
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true' || value === '1' ? 'true' : value,
  )
  @IsIn(['true', 'false'])
  all?: 'true' | 'false';

  /** Search reference, guest name, email, phone. */
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  q?: string;

  /** Stay check-in lower bound (summary.fromISO date). */
  @IsOptional()
  @Matches(DATE_YYYY_MM_DD, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  /** Stay check-in upper bound (summary.fromISO date). */
  @IsOptional()
  @Matches(DATE_YYYY_MM_DD, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
