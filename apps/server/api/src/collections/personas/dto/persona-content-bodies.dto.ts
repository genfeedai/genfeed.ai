import { PostCategory } from '@genfeedai/contracts';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const ID_MAX = 100;
const DESCRIPTION_MAX = 10_000;
const INGREDIENTS_MAX = 50;

/** Body of a persona content plan request. Days are clamped to 1..90. */
export class GeneratePersonaContentPlanDto {
  @ApiProperty({ description: 'How many days to plan' })
  @IsNumber({ allowInfinity: false, allowNaN: false })
  readonly days!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(ID_MAX)
  readonly credentialId?: string;
}

/** Body of a persona publish to every connected channel. */
export class PublishPersonaContentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(DESCRIPTION_MAX)
  readonly description!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(INGREDIENTS_MAX)
  @IsString({ each: true })
  readonly ingredientIds?: string[];

  @ApiPropertyOptional({ enum: PostCategory })
  @IsOptional()
  @IsEnum(PostCategory)
  readonly category?: PostCategory;

  @ApiPropertyOptional({ description: 'ISO 8601 date and time' })
  @IsOptional()
  @IsDateString()
  readonly scheduledDate?: string;
}
