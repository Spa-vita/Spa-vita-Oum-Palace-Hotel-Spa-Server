import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsObject,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ACCESS_LEVELS } from '../../auth/permissions/permissions.types';

class PermissionsDto {
  @IsIn([...ACCESS_LEVELS])
  dashboard!: (typeof ACCESS_LEVELS)[number];

  @IsIn([...ACCESS_LEVELS])
  reservations!: (typeof ACCESS_LEVELS)[number];

  @IsIn([...ACCESS_LEVELS])
  disponibilites!: (typeof ACCESS_LEVELS)[number];

  @IsIn([...ACCESS_LEVELS])
  chambres!: (typeof ACCESS_LEVELS)[number];

  @IsIn([...ACCESS_LEVELS])
  finance!: (typeof ACCESS_LEVELS)[number];

  @IsIn([...ACCESS_LEVELS])
  users!: (typeof ACCESS_LEVELS)[number];
}

export class CreateAdminUserDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => PermissionsDto)
  permissions!: PermissionsDto;
}

export { PermissionsDto };
