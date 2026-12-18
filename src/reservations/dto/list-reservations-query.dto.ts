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

/** Operational PMS-style segments (not mutually exclusive). */
export const RESERVATION_SEGMENTS = [
  'toutes',
  'arrivees_jour',
  'departs_jour',
  'en_sejour',
  'a_venir',
  'a_appeler',
  'non_payees',
  'payees',
  'annulees',
] as const;

export type ReservationSegment = (typeof RESERVATION_SEGMENTS)[number];

export class ListReservationsQueryDto {
  /**
   * Status filter. Default `all` includes pending.
   * Legacy `?all=true` still means all statuses.
   * Ignored when `segment` is set to a non-`toutes` value.
   */
  @IsOptional()
  @IsIn([...RESERVATION_LIST_STATUSES])
  status?: ReservationListStatus;

  /**
   * Operational segment filter for `items` (default `toutes`).
   * Badge `counts` always return every segment under the same search/date filters.
   */
  @IsOptional()
  @IsIn([...RESERVATION_SEGMENTS])
  segment?: ReservationSegment;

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

  /** Sort field (currently only createdAt). */
  @IsOptional()
  @IsIn(['createdAt'])
  sort?: 'createdAt';

  /** Sort direction for `sort` (default desc). */
  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}
