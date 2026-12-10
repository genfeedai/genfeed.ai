import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/**
 * Body of an Opus Pro video generation. The parameters are the template's own
 * and differ per template, so they are checked as an object and passed on.
 */
export class OpusProGenerateVideoDto {
  @ApiProperty({ description: 'The Opus Pro template id' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly templateId!: string;

  @ApiPropertyOptional({ type: Object })
  @IsOptional()
  @IsObject()
  readonly params?: Record<string, unknown>;
}
