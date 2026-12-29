import {
  Equals,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const APPLE_DEVICE_TOKEN_PATTERN = /^(?:[0-9a-f]{2}){32,}$/i;

export class RegisterPushDeviceDto {
  /** Only Apple delivery exists, so an Android phone has nothing to register. */
  @Equals('ios')
  platform!: 'ios';

  @IsString()
  @MaxLength(255)
  @Matches(APPLE_DEVICE_TOKEN_PATTERN, {
    message: 'token must be an Apple device token',
  })
  token!: string;
}

export class UnregisterPushDeviceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  token!: string;
}
