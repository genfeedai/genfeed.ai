import { IsIn, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const PUSH_DEVICE_PLATFORMS = ['ios', 'android'] as const;
const EXPO_PUSH_TOKEN_PATTERN = /^(?:Exponent|Expo)PushToken\[[^\s\]]+\]$/;

export class RegisterPushDeviceDto {
  @IsIn(PUSH_DEVICE_PLATFORMS)
  platform!: (typeof PUSH_DEVICE_PLATFORMS)[number];

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @Matches(EXPO_PUSH_TOKEN_PATTERN, {
    message: 'token must be a valid Expo push token',
  })
  token!: string;
}

export class UnregisterPushDeviceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  token!: string;
}
