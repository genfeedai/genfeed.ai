import {
  ORGANIZATION_DESCRIPTION_MAX_LENGTH,
  ORGANIZATION_NAME_MAX_LENGTH,
  SELF_SERVICE_API_KEY_SCOPES,
} from '@genfeedai/contracts/constants';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]+$/;
const SIX_DIGIT_CODE_PATTERN = /^\d{6}$/;
const GENFEED_API_KEY_PATTERN = /^gf_(?:live|test)_[A-Za-z0-9_-]+$/;

const REGISTRATION_TYPES = [
  'anonymous',
  'identity_assertion',
  'service_auth',
] as const;

function trimText({ value }: TransformFnParams): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class RegisterAgentAuthDto {
  @ApiProperty({ enum: REGISTRATION_TYPES })
  @IsIn(REGISTRATION_TYPES)
  readonly type!: (typeof REGISTRATION_TYPES)[number];

  @ApiPropertyOptional({ enum: ['verified_email'] })
  @ValidateIf((dto: RegisterAgentAuthDto) => dto.type === 'identity_assertion')
  @IsIn(['verified_email'])
  readonly assertion_type?: 'verified_email';

  @ApiPropertyOptional({ example: 'user@example.com' })
  @ValidateIf((dto: RegisterAgentAuthDto) => dto.type === 'identity_assertion')
  @IsEmail()
  readonly assertion?: string;

  @ApiPropertyOptional({ example: 'user@example.com' })
  @ValidateIf((dto: RegisterAgentAuthDto) => dto.type === 'service_auth')
  @IsEmail()
  readonly login_hint?: string;

  @ApiPropertyOptional({
    description:
      'The brand the workspace is for. Required when registering without an email.',
    maxLength: ORGANIZATION_NAME_MAX_LENGTH,
  })
  @Transform(trimText)
  @ValidateIf((dto: RegisterAgentAuthDto) => dto.type === 'anonymous')
  @IsString()
  @MinLength(1)
  @MaxLength(ORGANIZATION_NAME_MAX_LENGTH)
  readonly brand_name?: string;

  @ApiPropertyOptional({
    description:
      'One sentence on what the brand does. Required when registering without an email.',
    maxLength: ORGANIZATION_DESCRIPTION_MAX_LENGTH,
  })
  @Transform(trimText)
  @ValidateIf((dto: RegisterAgentAuthDto) => dto.type === 'anonymous')
  @IsString()
  @MinLength(1)
  @MaxLength(ORGANIZATION_DESCRIPTION_MAX_LENGTH)
  readonly brand_description?: string;

  @ApiProperty({ enum: ['api_key'] })
  @IsIn(['api_key'])
  readonly requested_credential_type!: 'api_key';

  @ApiPropertyOptional({
    enum: SELF_SERVICE_API_KEY_SCOPES,
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @IsIn([...SELF_SERVICE_API_KEY_SCOPES], { each: true })
  readonly requested_scopes?: string[];
}

export class CompleteAgentAuthClaimDto {
  @IsString()
  @MinLength(32)
  @Matches(SAFE_IDENTIFIER_PATTERN)
  readonly claim_attempt_token!: string;

  @IsString()
  @Matches(SIX_DIGIT_CODE_PATTERN)
  readonly user_code!: string;
}

export class InspectAgentAuthClaimDto {
  @IsString()
  @MinLength(32)
  @Matches(SAFE_IDENTIFIER_PATTERN)
  readonly claim_attempt_token!: string;
}

export class ExchangeAgentAuthClaimDto {
  @IsString()
  @MinLength(32)
  @Matches(SAFE_IDENTIFIER_PATTERN)
  readonly claim_token!: string;
}

/** The Stripe Checkout session id the payment left in the claim page's link. */
export class AgentSignupClaimDto {
  @IsString()
  @MinLength(16)
  @MaxLength(255)
  @Matches(SAFE_IDENTIFIER_PATTERN)
  readonly checkout_session!: string;
}

export class RevokeAgentAuthCredentialDto {
  @IsString()
  @MinLength(32)
  @Matches(GENFEED_API_KEY_PATTERN)
  readonly token!: string;
}
