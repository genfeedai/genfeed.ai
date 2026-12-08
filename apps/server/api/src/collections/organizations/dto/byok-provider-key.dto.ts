import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const BYOK_SECRET_MAX = 20_000;

/** Body of a provider key check. A blank key answers "API key is required". */
export class ValidateByokProviderKeyDto {
  @ApiPropertyOptional({ description: 'Provider API key' })
  @IsOptional()
  @IsString()
  @MaxLength(BYOK_SECRET_MAX)
  readonly apiKey?: string;

  @ApiPropertyOptional({ description: 'Provider API secret, where one exists' })
  @IsOptional()
  @IsString()
  @MaxLength(BYOK_SECRET_MAX)
  readonly apiSecret?: string;
}

/** Body of a provider key save. */
export class SaveByokProviderKeyDto {
  @ApiProperty({ description: 'Provider API key' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(BYOK_SECRET_MAX)
  readonly apiKey!: string;

  @ApiPropertyOptional({ description: 'Provider API secret, where one exists' })
  @IsOptional()
  @IsString()
  @MaxLength(BYOK_SECRET_MAX)
  readonly apiSecret?: string;
}
