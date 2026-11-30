import { Matches } from 'class-validator';

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

export class RoomQuoteQueryDto {
  @Matches(DATE_YYYY_MM_DD, {
    message: 'checkIn must be YYYY-MM-DD',
  })
  checkIn!: string;

  @Matches(DATE_YYYY_MM_DD, {
    message: 'checkOut must be YYYY-MM-DD',
  })
  checkOut!: string;
}
