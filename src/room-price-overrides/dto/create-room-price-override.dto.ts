import { Type } from 'class-transformer';
import { IsInt, IsString, Matches, Min, MinLength } from 'class-validator';

const DATE_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

export class CreateRoomPriceOverrideDto {
  @IsString()
  @MinLength(1)
  room_id!: string;

  @Matches(DATE_YYYY_MM_DD, {
    message: 'start_date must be YYYY-MM-DD',
  })
  start_date!: string;

  @Matches(DATE_YYYY_MM_DD, {
    message: 'end_date must be YYYY-MM-DD',
  })
  end_date!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  price_amount!: number;
}
