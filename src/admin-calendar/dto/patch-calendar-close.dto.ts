import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, Matches } from 'class-validator';
import { ALLOWED_ROOM_IDS } from '../../reservations/dto/create-reservation.dto';

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

export class PatchCalendarCloseDto {
  @IsIn([...ALLOWED_ROOM_IDS])
  roomId!: (typeof ALLOWED_ROOM_IDS)[number];

  @Matches(DATE_YYYY_MM_DD, { message: 'from must be YYYY-MM-DD' })
  from!: string;

  @Matches(DATE_YYYY_MM_DD, { message: 'to must be YYYY-MM-DD' })
  to!: string;

  @Transform(({ value }) => value === true || value === 'true' || value === 1)
  @IsBoolean()
  closed!: boolean;
}
