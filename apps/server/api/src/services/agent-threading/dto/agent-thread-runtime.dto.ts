import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { AGENT_LOCAL_TURN_ID_PATTERN } from '@genfeedai/contracts/constants';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class BranchAgentThreadDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(AGENT_LOCAL_TURN_ID_PATTERN)
  sourceTurnId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string;
}

const WORK_OBJECT_ACTIONS = [
  'view',
  'edit',
  'review',
  'skip',
  'cancel',
] as const;
const WORK_OBJECT_BODY_MAX = 100_000;
const WORK_OBJECT_ROWS_MAX = 500;
const SESSION_KEY_MAX = 200;
const INPUT_ANSWER_MAX = 20_000;
const INPUT_OPTIONS_MAX = 50;
const UI_ACTION_NAME_MAX = 120;

/**
 * The brand the client believes the thread is in, and the context version it
 * read. Both are checked against the thread: AgentScopeContextService refuses a
 * brand that is not the thread's, and a stale version with 409.
 */
export class AgentThreadScopeBodyDto {
  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsEntityId()
  brandId?: string | null;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedContextVersion?: number;
}

/** Body of an action on a work object of a thread. */
export class AgentWorkObjectActionDto extends AgentThreadScopeBodyDto {
  @ApiProperty({ enum: WORK_OBJECT_ACTIONS })
  @IsIn(WORK_OBJECT_ACTIONS)
  action!: (typeof WORK_OBJECT_ACTIONS)[number];

  @ApiProperty({ description: 'The revision the client read' })
  @IsInt()
  @Min(0)
  revision!: number;

  @ApiProperty({
    description: 'A key the client chose for this viewing session',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(SESSION_KEY_MAX)
  sessionId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(WORK_OBJECT_BODY_MAX)
  body?: string;

  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(WORK_OBJECT_ROWS_MAX)
  @IsObject({ each: true })
  rows?: Record<string, string>[];
}

/** Body of the answer to a pending input request of a thread. */
export class AgentInputRequestResponseDto extends AgentThreadScopeBodyDto {
  @ApiProperty()
  @IsString()
  @MaxLength(INPUT_ANSWER_MAX)
  answer!: string;

  @ApiPropertyOptional({
    description:
      'Keys of the options the request offered, not rows. request_input sets no length limit on a key, so none is set here; the answer is matched against the pending request.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(INPUT_OPTIONS_MAX)
  @IsString({ each: true })
  optionIds?: string[];
}

/**
 * Body of a thread UI action. The payload belongs to the action; each action
 * handler reads the fields it needs from it.
 */
export class AgentThreadUiActionDto extends AgentThreadScopeBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(UI_ACTION_NAME_MAX)
  action!: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;
}
