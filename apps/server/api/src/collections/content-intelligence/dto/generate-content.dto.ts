import { KnowledgeSelectionDto } from '@api/collections/contexts/dto/knowledge-selection.dto';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  ContentIntelligencePlatform,
  ContentPatternType,
  TemplateCategory,
} from '@genfeedai/contracts';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** How many variations a request gets when it names no number. */
export const DEFAULT_CONTENT_VARIATIONS = 3;

export class GenerateContentDto {
  @IsEnum(ContentIntelligencePlatform)
  @ApiProperty({
    description: 'Target platform for the generated content',
    enum: ContentIntelligencePlatform,
    enumName: 'ContentIntelligencePlatform',
  })
  platform!: ContentIntelligencePlatform;

  @IsString()
  @MaxLength(2000)
  @ApiProperty({
    description: 'Topic or subject for the content',
    example: 'Building a personal brand on LinkedIn',
  })
  topic!: string;

  @IsOptional()
  @IsEnum(ContentPatternType)
  @ApiProperty({
    description: 'Type of pattern to use for generation',
    enum: ContentPatternType,
    enumName: 'ContentPatternType',
    required: false,
  })
  patternType?: ContentPatternType;

  @IsOptional()
  @IsEnum(TemplateCategory)
  @ApiProperty({
    description: 'Template category to use',
    enum: TemplateCategory,
    enumName: 'TemplateCategory',
    required: false,
  })
  templateCategory?: TemplateCategory;

  @IsOptional()
  @IsEntityId()
  @ApiProperty({
    description: 'Specific pattern ID to use for generation',
    required: false,
  })
  patternId?: string;

  @IsOptional()
  @IsEntityId()
  @ApiProperty({
    description: 'Playbook ID to use for generation guidelines',
    required: false,
  })
  playbookId?: string;

  // Required in effect (#5219): generation always runs in an explicit brand
  // context. Left `@IsOptional()` here only so `GenerateController` can apply
  // an API key's validated `defaultBrandId` before rejecting — every other
  // caller (app, agent, workflow nodes) must always send it explicitly.
  @IsOptional()
  @IsEntityId()
  @ApiProperty({
    description: 'Brand ID to generate for.',
    required: true,
  })
  brandId?: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(10)
  @ApiProperty({
    default: DEFAULT_CONTENT_VARIATIONS,
    description: 'Number of content variations to generate',
    maximum: 10,
    minimum: 1,
    required: false,
  })
  variationsCount?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ApiProperty({
    description: 'Additional context or instructions',
    required: false,
    type: [String],
  })
  additionalContext?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ApiProperty({
    description: 'Hashtags to include in the content',
    required: false,
    type: [String],
  })
  hashtags?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => KnowledgeSelectionDto)
  @ApiPropertyOptional({
    description:
      'Explicit Knowledge sources, spaces or purposes to ground this generation on',
    type: KnowledgeSelectionDto,
  })
  knowledge?: KnowledgeSelectionDto;
}
