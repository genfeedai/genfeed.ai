import {
  AGENT_MEMORY_CONTENT_TYPES,
  AGENT_MEMORY_KINDS,
  AGENT_MEMORY_LEGACY_SCOPE_ALIASES,
  AGENT_MEMORY_SCOPES,
  type AgentMemoryContentType,
  type AgentMemoryKind,
  type AgentMemoryScope,
} from '@api/collections/agent-memories/schemas/agent-memory.schema';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const CONTENT_MAX = 20_000;
const SHORT_FIELD_MAX = 500;
const TAGS_MAX = 50;
const TAG_MAX = 64;

/** What a client may send as the scope: the current scopes and the old names. */
const ACCEPTED_SCOPES: readonly string[] = [
  ...AGENT_MEMORY_SCOPES,
  ...Object.keys(AGENT_MEMORY_LEGACY_SCOPE_ALIASES),
];

/**
 * Body of a new memory entry. Who owns it and in which organization come from
 * the signed-in caller, never from the body.
 */
export class CreateAgentMemoryDto {
  @ApiProperty({ description: 'The memory text' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(CONTENT_MAX)
  readonly content!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_FIELD_MAX)
  readonly summary?: string;

  @ApiProperty({ required: false, type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(TAG_MAX, { each: true })
  readonly tags?: string[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_FIELD_MAX)
  readonly campaignId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_FIELD_MAX)
  readonly brandId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_FIELD_MAX)
  readonly sourceMessageId?: string;

  @ApiProperty({ enum: AGENT_MEMORY_KINDS, required: false })
  @IsOptional()
  @IsIn(AGENT_MEMORY_KINDS)
  readonly kind?: AgentMemoryKind;

  @ApiProperty({ required: false, type: String })
  @IsOptional()
  @IsIn(ACCEPTED_SCOPES)
  readonly scope?: AgentMemoryScope;

  @ApiProperty({ enum: AGENT_MEMORY_CONTENT_TYPES, required: false })
  @IsOptional()
  @IsIn(AGENT_MEMORY_CONTENT_TYPES)
  readonly contentType?: AgentMemoryContentType;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_FIELD_MAX)
  readonly platform?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_FIELD_MAX)
  readonly sourceType?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  readonly sourceUrl?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(SHORT_FIELD_MAX)
  readonly sourceContentId?: string;

  @ApiProperty({
    description: 'Clamped to 0..1 by the service',
    required: false,
  })
  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  readonly importance?: number;

  @ApiProperty({
    description: 'Clamped to 0..1 by the service',
    required: false,
  })
  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false })
  readonly confidence?: number;

  @ApiProperty({ required: false, type: Object })
  @IsOptional()
  @IsObject()
  readonly performanceSnapshot?: Record<string, unknown>;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  readonly saveToContextMemory?: boolean;
}
