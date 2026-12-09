import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { PostCategory } from '@genfeedai/contracts';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const PERSONA_POST_DESCRIPTION_MAX = 20_000;
const PERSONA_POST_INGREDIENTS_MAX = 50;

/** Body of a persona publication. The persona and organization come from the route and the session. */
export class PublishPersonaContentDto {
  @ApiProperty({ description: 'The caption of the post on every platform' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PERSONA_POST_DESCRIPTION_MAX)
  description!: string;

  @ApiPropertyOptional({
    description: 'Ingredients of the organization to attach to each post',
    type: [String],
  })
  @IsOptional()
  @ArrayMaxSize(PERSONA_POST_INGREDIENTS_MAX)
  @IsEntityId({ each: true })
  ingredientIds?: string[];

  @ApiPropertyOptional({ enum: PostCategory })
  @IsOptional()
  @IsEnum(PostCategory)
  category?: PostCategory;

  @ApiPropertyOptional({ description: 'ISO 8601 date and time' })
  @IsOptional()
  @IsDateString()
  scheduledDate?: string;
}
