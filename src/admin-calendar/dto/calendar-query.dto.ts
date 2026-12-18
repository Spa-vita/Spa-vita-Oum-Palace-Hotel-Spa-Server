import { Matches } from 'class-validator';

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

export class CalendarQueryDto {
  @Matches(DATE_YYYY_MM_DD, { message: 'from must be YYYY-MM-DD' })
  from!: string;

  @Matches(DATE_YYYY_MM_DD, { message: 'to must be YYYY-MM-DD' })
  to!: string;
}
