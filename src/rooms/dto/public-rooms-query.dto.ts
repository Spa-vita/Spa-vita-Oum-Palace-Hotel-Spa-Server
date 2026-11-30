import { IsOptional, Matches } from 'class-validator';

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

export class PublicRoomsQueryDto {
  @IsOptional()
  @Matches(DATE_YYYY_MM_DD, {
    message: 'date must be YYYY-MM-DD',
  })
  date?: string;
}
