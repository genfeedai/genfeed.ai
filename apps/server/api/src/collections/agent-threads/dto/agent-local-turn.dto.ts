import {
  ExternalAgentTurnToolCallDto,
  MAX_USER_MESSAGE_LENGTH,
} from '@api/collections/agent-threads/dto/append-external-agent-turn.dto';
import {
  AGENT_EXTERNAL_RUNTIME_KEY_VALUES,
  AGENT_LOCAL_TURN_ID_PATTERN,
  AGENT_LOCAL_TURN_LIVE_MAX_EVENTS,
  AGENT_LOCAL_TURN_LIVE_MAX_TEXT,
  type AgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants';
import type {
  IAgentLocalTurnLiveBatch,
  IAgentLocalTurnLiveStart,
  IAgentLocalTurnStartInput,
} from '@genfeedai/contracts/interfaces';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class StartAgentLocalTurnDto implements IAgentLocalTurnStartInput {
  @ApiProperty({
    description: 'Name shown for this computer. Never its hostname.',
    maxLength: 80,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  readonly deviceName!: string;

  @ApiProperty({ description: 'Random id of this Desktop installation.' })
  @IsUUID()
  readonly installKey!: string;

  @ApiPropertyOptional({
    description: 'Takes the thread over from another computer that is idle.',
  })
  @IsOptional()
  @IsBoolean()
  readonly isContinuedHere?: boolean;

  @ApiProperty()
  @Matches(AGENT_LOCAL_TURN_ID_PATTERN)
  readonly turnId!: string;
}

export class AgentLocalTurnFenceDto {
  @ApiProperty({ description: 'The fence the turn was started with.' })
  @IsInt()
  @Min(1)
  readonly fence!: number;
}

export class AgentLocalTurnLiveStartDto implements IAgentLocalTurnLiveStart {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly model?: string;

  @ApiProperty({ enum: AGENT_EXTERNAL_RUNTIME_KEY_VALUES })
  @IsIn(AGENT_EXTERNAL_RUNTIME_KEY_VALUES)
  readonly runtimeKey!: AgentExternalRuntimeKey;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_USER_MESSAGE_LENGTH)
  readonly userMessage!: string;
}

export class AgentLocalTurnTextDto {
  @ApiProperty({ enum: ['text'] })
  @Equals('text')
  readonly type!: 'text';

  @ApiProperty()
  @IsString()
  @MaxLength(AGENT_LOCAL_TURN_LIVE_MAX_TEXT)
  readonly text!: string;
}

export class AgentLocalTurnToolStartedDto {
  @ApiProperty({ enum: ['tool-started'] })
  @Equals('tool-started')
  readonly type!: 'tool-started';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  readonly argsSummary?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly id!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly name!: string;
}

export class AgentLocalTurnToolFinishedDto extends ExternalAgentTurnToolCallDto {
  @ApiProperty({ enum: ['tool-finished'] })
  @Equals('tool-finished')
  readonly type!: 'tool-finished';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  readonly id!: string;
}

export class AgentLocalTurnLiveDto
  extends AgentLocalTurnFenceDto
  implements IAgentLocalTurnLiveBatch
{
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  readonly sequence!: number;

  @ApiPropertyOptional({ type: AgentLocalTurnLiveStartDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AgentLocalTurnLiveStartDto)
  readonly start?: AgentLocalTurnLiveStartDto;

  @ApiProperty({ isArray: true, type: Object })
  @IsArray()
  @ArrayMaxSize(AGENT_LOCAL_TURN_LIVE_MAX_EVENTS)
  @ValidateNested({ each: true })
  @Type(() => AgentLocalTurnTextDto, {
    discriminator: {
      property: 'type',
      subTypes: [
        { name: 'text', value: AgentLocalTurnTextDto },
        { name: 'tool-started', value: AgentLocalTurnToolStartedDto },
        { name: 'tool-finished', value: AgentLocalTurnToolFinishedDto },
      ],
    },
    keepDiscriminatorProperty: true,
  })
  readonly events!: (
    | AgentLocalTurnTextDto
    | AgentLocalTurnToolFinishedDto
    | AgentLocalTurnToolStartedDto
  )[];
}
