import { Type } from 'class-transformer';
import { IsIn, IsInt, Matches, Min } from 'class-validator';
import { ALLOWED_ROOM_IDS } from '../../reservations/dto/create-reservation.dto';

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

export class PatchCalendarCapacityDto {
  @IsIn([...ALLOWED_ROOM_IDS])
  roomId!: (typeof ALLOWED_ROOM_IDS)[number];

  @Matches(DATE_YYYY_MM_DD, { message: 'from must be YYYY-MM-DD' })
  from!: string;

  @Matches(DATE_YYYY_MM_DD, { message: 'to must be YYYY-MM-DD' })
  to!: string;

  /** Rooms en vente for each night in [from, to] inclusive. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  capacity!: number;
}
