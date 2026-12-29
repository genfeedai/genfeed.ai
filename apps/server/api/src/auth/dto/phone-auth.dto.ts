import {
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/** 32 random bytes as base64url. */
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class PhoneSignInRequestDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  requestId!: string;
}

export class ConfirmPhoneSignInDto extends PhoneSignInRequestDto {
  /** The number the person reads on their phone. */
  @IsInt()
  @Min(10)
  @Max(99)
  number!: number;
}

export class ScanPhoneSignInDto {
  @IsString()
  @Matches(SECRET_PATTERN)
  code!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  deviceName!: string;
}

export class CollectPhoneSessionDto extends PhoneSignInRequestDto {
  @IsString()
  @Matches(SECRET_PATTERN)
  phoneSecret!: string;
}
