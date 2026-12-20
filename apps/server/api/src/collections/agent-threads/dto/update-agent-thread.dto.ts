import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { IsModelChoices } from '@api/helpers/validation/model-choices.validator';
import { AgentThreadStatus } from '@genfeedai/contracts';
import type { ModelChoices } from '@genfeedai/contracts/constants';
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

  @ApiPropertyOptional({
    additionalProperties: {
      properties: {
        choiceId: { type: 'string' },
        modelKey: { type: 'string' },
      },
      type: 'object',
    },
    description:
      'What this conversation makes each type with, replacing the earlier picks. A type left out is on Auto.',
    type: 'object',
  })
  @IsOptional()
  @IsModelChoices()
  modelChoices?: ModelChoices;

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
