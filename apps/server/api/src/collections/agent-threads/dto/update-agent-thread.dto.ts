import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const MEMORY_ENTRY_IDS_MAX = 100;
const REQUESTED_MODEL_MAX = 200;
const RUNTIME_KEY_MAX = 64;
const SYSTEM_PROMPT_MAX = 20_000;
const TITLE_MAX = 300;

/**
 * Body of the thread metadata update. `pickAgentThreadMetadata` keeps only
 * these fields, so a client cannot rewrite a column the API owns.
 */
export class UpdateAgentThreadDto {
  @ApiPropertyOptional({ enum: AgentThreadStatus })
  @IsOptional()
  @IsEnum(AgentThreadStatus)
  status?: AgentThreadStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPinned?: boolean;

  @ApiPropertyOptional({
    description: 'Memories of this organization to pin to the thread',
    type: [String],
  })
  @IsOptional()
  @ArrayMaxSize(MEMORY_ENTRY_IDS_MAX)
  @IsEntityId({ each: true })
  memoryEntryIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(REQUESTED_MODEL_MAX)
  requestedModel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(RUNTIME_KEY_MAX)
  runtimeKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(SYSTEM_PROMPT_MAX)
  systemPrompt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  title?: string;
}
