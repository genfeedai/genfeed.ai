import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MinLength,
} from 'class-validator';

const PKCE_CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]+$/;

export class CreateDesktopAuthCodeDto {
  @IsString()
  @MinLength(32)
  codeChallenge!: string;

  @IsString()
  @IsIn(['S256'])
  codeChallengeMethod!: 'S256';

  @IsString()
  @IsOptional()
  returnTo?: string;

  @IsString()
  @MinLength(16)
  state!: string;
}

export class ExchangeDesktopAuthCodeDto {
  @IsString()
  @MinLength(16)
  code!: string;

  @IsString()
  @MinLength(43)
  @Matches(PKCE_CODE_VERIFIER_PATTERN)
  codeVerifier!: string;

  @IsString()
  @MinLength(16)
  state!: string;

  /**
   * Admin CLI login: return the Better Auth session only and mint no API key.
   * Accepted only for a code issued to a super admin.
   */
  @IsBoolean()
  @IsOptional()
  sessionOnly?: boolean;

  /** Mobile uses a normal user session and never needs a persistent API key. */
  @IsBoolean()
  @IsOptional()
  mobileSession?: boolean;
}

export class DesktopAuthCodeStatusDto {
  @IsString()
  @MinLength(16)
  state!: string;
}
