import { FORBID_NON_WHITELISTED } from '@api/helpers/pipes/validation.pipe';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { AGENT_LOCAL_TURN_ID_PATTERN } from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/**
 * The only execution-context fields an HTTP caller may set. Everything else on
 * `ToolExecutionContext` (validated scope, credit governance, workflow scoping,
 * agent mode, brand/thread/run identity, ...) is trusted by the executor and is
 * derived on the server. Unknown keys are rejected with 400, so a new
 * server-only context field is denied by default.
 */
export class ExecuteAgentToolContextDto {
  static readonly [FORBID_NON_WHITELISTED] = true;

  @ApiProperty({
    description:
      'Already-claimed MCP approval that authorizes this exact logical write',
    maxLength: 128,
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  approvedApprovalId?: string;

  @ApiProperty({
    description:
      'Brand the caller is acting in. Authorized against the authenticated organization on the server before it reaches the executor.',
    maxLength: 128,
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  brandId?: string;

  @ApiProperty({
    description:
      "Thread of a turn that runs on the caller's own CLI. Needs `turnId`. The caller must be able to write the thread; the cards the tool returns are kept for the turn.",
    maxLength: 64,
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  threadId?: string;

  @ApiProperty({
    description: 'The local CLI turn this call belongs to. Needs `threadId`.',
    maxLength: 64,
    required: false,
  })
  @IsOptional()
  @Matches(AGENT_LOCAL_TURN_ID_PATTERN)
  turnId?: string;
}

export class ExecuteAgentToolDto {
  static readonly [FORBID_NON_WHITELISTED] = true;

  @ApiProperty({ required: false, type: Object })
  @IsOptional()
  @IsObject()
  parameters?: Record<string, unknown>;

  @ApiProperty({ required: false, type: () => ExecuteAgentToolContextDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ExecuteAgentToolContextDto)
  context?: ExecuteAgentToolContextDto;
}
