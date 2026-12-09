import {
  AGENT_MEMORY_CONTENT_TYPES,
  AGENT_MEMORY_KINDS,
  AGENT_MEMORY_LEGACY_SCOPE_ALIASES,
  AGENT_MEMORY_SCOPES,
  type AgentMemoryContentType,
  type AgentMemoryKind,
  type AgentMemoryScope,
} from '@api/collections/agent-memories/schemas/agent-memory.schema';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const MEMORY_CONTENT_MAX = 20_000;
const MEMORY_SUMMARY_MAX = 500;
const MEMORY_TAGS_MAX = 50;
const MEMORY_TAG_MAX = 64;
const MEMORY_LABEL_MAX = 200;
const MEMORY_URL_MAX = 2_048;

/**
 * Body of a memory the member or the agent saves. Who saves it and in which
 * organization come from the authenticated request, never from the body. The
 * brand, campaign, message and content it points at must be in that
 * organization (AgentMemoriesService.createMemory).
 */
export class CreateAgentMemoryDto {
  @ApiProperty({ description: 'The text to remember' })
  @IsString()
  @MinLength(1)
  @MaxLength(MEMORY_CONTENT_MAX)
  content!: string;

  @ApiPropertyOptional({ enum: AGENT_MEMORY_KINDS })
  @IsOptional()
  @IsIn(AGENT_MEMORY_KINDS)
  kind?: AgentMemoryKind;

  @ApiPropertyOptional({
    description: 'personal, brand or org (legacy: user, campaign)',
  })
  @IsOptional()
  @IsIn([
    ...AGENT_MEMORY_SCOPES,
    ...Object.keys(AGENT_MEMORY_LEGACY_SCOPE_ALIASES),
  ])
  scope?: AgentMemoryScope;

  @ApiPropertyOptional({ enum: AGENT_MEMORY_CONTENT_TYPES })
  @IsOptional()
  @IsIn(AGENT_MEMORY_CONTENT_TYPES)
  contentType?: AgentMemoryContentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEntityId()
  brandId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEntityId()
  campaignId?: string;

  @ApiPropertyOptional({ description: 'A thread message of this organization' })
  @IsOptional()
  @IsEntityId()
  sourceMessageId?: string;

  @ApiPropertyOptional({
    description: 'A post, ingredient or campaign of this organization',
  })
  @IsOptional()
  @IsEntityId()
  sourceContentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MEMORY_SUMMARY_MAX)
  summary?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MEMORY_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(MEMORY_TAG_MAX, { each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MEMORY_LABEL_MAX)
  platform?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MEMORY_LABEL_MAX)
  sourceType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MEMORY_URL_MAX)
  sourceUrl?: string;

  @ApiPropertyOptional({ maximum: 1, minimum: 0 })
  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  @Max(1)
  importance?: number;

  @ApiPropertyOptional({ maximum: 1, minimum: 0 })
  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  @Max(1)
  confidence?: number;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  performanceSnapshot?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  saveToContextMemory?: boolean;
}
