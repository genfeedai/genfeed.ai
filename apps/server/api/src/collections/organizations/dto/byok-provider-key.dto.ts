import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

const BYOK_SECRET_MAX = 20_000;

/**
 * Body of a provider key check or save. A missing or blank key is answered by
 * the route itself ("API key is required"); this only keeps the types and
 * sizes honest.
 */
export class ByokProviderKeyDto {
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
