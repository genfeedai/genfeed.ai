import {
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]+$/;

export class OAuthAuthorizeRequestDto {
  @IsString()
  @MaxLength(2048)
  client_id!: string;

  @IsString()
  @MaxLength(2048)
  redirect_uri!: string;

  @IsString()
  @IsIn(['code'])
  response_type!: 'code';

  @IsString()
  @Length(43, 43)
  @Matches(SAFE_IDENTIFIER_PATTERN)
  code_challenge!: string;

  @IsString()
  @IsIn(['S256'])
  code_challenge_method!: 'S256';

  /**
   * RFC 6749 §4.1.1 makes `state` RECOMMENDED, not required, and sets no
   * length floor. PKCE `S256` (mandatory above) is the CSRF protection, so
   * PKCE-only clients may omit it (#4553). The server stores only a hash of
   * it and echoes it back unchanged, and ChatGPT's connector sends one of
   * about 700 characters, so the cap matches the other 2048-character fields.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  scope?: string;

  @IsString()
  @MaxLength(2048)
  resource!: string;
}
