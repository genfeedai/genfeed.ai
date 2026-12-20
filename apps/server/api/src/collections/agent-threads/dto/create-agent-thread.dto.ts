import {
  IsModelChoices,
  MODEL_CHOICES_API_SCHEMA,
} from '@api/helpers/validation/model-choices.validator';
import type { ModelChoices } from '@genfeedai/contracts/constants';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateAgentThreadDto {
  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsString()
  readonly brandId?: string | null;

  @ApiPropertyOptional({
    ...MODEL_CHOICES_API_SCHEMA,
    description:
      'What this conversation makes each type with, picked before it existed. A type left out is on Auto.',
  })
  @IsOptional()
  @IsModelChoices()
  readonly modelChoices?: ModelChoices;

  @ApiPropertyOptional({
    description:
      'Runtime that executes this thread (e.g. `local/claude-cli` for turns run on the desktop user’s own CLI subscription).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  readonly runtimeKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  readonly source?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  readonly title?: string;
}
