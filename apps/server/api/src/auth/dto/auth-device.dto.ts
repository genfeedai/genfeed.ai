import { IsString, MaxLength, MinLength } from 'class-validator';

export class SignOutDeviceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  deviceId!: string;
}
