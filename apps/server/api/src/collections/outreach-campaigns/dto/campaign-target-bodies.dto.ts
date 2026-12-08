import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const URL_MAX = 2_048;
const DISCOVER_LIMIT_MAX = 200;

/** Body of a target URL check. */
export class ParseCampaignTargetUrlDto {
  @ApiProperty({ description: 'URL of a post or profile' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(URL_MAX)
  readonly url!: string;
}

/** Body of a target discovery run. The limit defaults to 50. */
export class DiscoverCampaignTargetsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  readonly addToCampaign?: boolean;

  @ApiPropertyOptional({ maximum: DISCOVER_LIMIT_MAX, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(DISCOVER_LIMIT_MAX)
  readonly limit?: number;
}
