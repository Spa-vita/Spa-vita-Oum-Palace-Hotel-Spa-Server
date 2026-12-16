import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Min } from 'class-validator';

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

export class UpdateRoomPriceOverrideDto {
  @IsOptional()
  @Matches(DATE_YYYY_MM_DD, {
    message: 'startDate must be YYYY-MM-DD',
  })
  startDate?: string;

  @IsOptional()
  @Matches(DATE_YYYY_MM_DD, {
    message: 'endDate must be YYYY-MM-DD',
  })
  endDate?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  priceAmount?: number;
}
