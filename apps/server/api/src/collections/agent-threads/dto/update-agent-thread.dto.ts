import { AgentThreadStatus } from '@genfeedai/contracts';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const TITLE_MAX = 500;
const MODEL_KEY_MAX = 200;
const SYSTEM_PROMPT_MAX = 50_000;
const MEMORY_ENTRIES_MAX = 100;

/** Body of a thread metadata or status change. */
export class UpdateAgentThreadDto {
  @ApiPropertyOptional({ enum: AgentThreadStatus })
  @IsOptional()
  @IsEnum(AgentThreadStatus)
  readonly status?: AgentThreadStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  readonly isPinned?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MEMORY_ENTRIES_MAX)
  @IsString({ each: true })
  readonly memoryEntryIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MODEL_KEY_MAX)
  readonly requestedModel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(MODEL_KEY_MAX)
  readonly runtimeKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(SYSTEM_PROMPT_MAX)
  readonly systemPrompt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  readonly title?: string;
}

/** Body of the bulk archive of the caller's own threads. */
export class BulkUpdateAgentThreadsDto {
  @ApiPropertyOptional({ enum: AgentThreadStatus })
  @IsOptional()
  @IsEnum(AgentThreadStatus)
  readonly status?: AgentThreadStatus;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  readonly brandId?: string | null;
}
