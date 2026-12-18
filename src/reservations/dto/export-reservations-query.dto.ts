import { IsIn, IsOptional } from 'class-validator';
import {
  ListReservationsQueryDto,
  type ReservationSegment,
} from './list-reservations-query.dto';

export const RESERVATION_EXPORT_FORMATS = ['csv', 'json'] as const;
export type ReservationExportFormatQuery =
  (typeof RESERVATION_EXPORT_FORMATS)[number];

/**
 * Export filters mirror the list (segment/search/dates) without pagination.
 * Omit limit/offset from the public contract — export returns the full set.
 */
export class ExportReservationsQueryDto extends ListReservationsQueryDto {
  @IsOptional()
  @IsIn([...RESERVATION_EXPORT_FORMATS])
  format?: ReservationExportFormatQuery;
}

export type ExportReservationsFilters = {
  segment?: ReservationSegment;
  search?: string;
  q?: string;
  from?: string;
  to?: string;
  format?: ReservationExportFormatQuery;
};
