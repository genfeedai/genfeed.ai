import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Where the visitor came from, captured by the page on landing. */
export class EventAttributionDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly utmSource?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly utmMedium?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly utmCampaign?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly utmContent?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly utmTerm?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  readonly fbclid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  readonly gclid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly ref?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  readonly landingUrl?: string;
}
