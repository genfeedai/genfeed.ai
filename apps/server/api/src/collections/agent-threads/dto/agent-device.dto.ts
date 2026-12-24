import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  AGENT_LOCAL_TURN_ID_PATTERN,
  AGENT_PERMISSION_COMMAND_MAX_LENGTH,
  AGENT_PERMISSION_DECISIONS,
  AGENT_PERMISSION_KIND_MAX_LENGTH,
  AGENT_PERMISSION_TITLE_MAX_LENGTH,
  AGENT_REMOTE_MESSAGE_MAX_LENGTH,
  type AgentPermissionDecision,
} from '@genfeedai/contracts/constants';
import type {
  IAgentPermissionRequestInput,
  IAgentRemoteControlSessionInput,
} from '@genfeedai/contracts/interfaces';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class OpenAgentRemoteControlDto
  implements IAgentRemoteControlSessionInput
{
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

  @ApiProperty({ description: 'False only renews what is already on.' })
  @IsBoolean()
  readonly isTurningOn!: boolean;
}

export class AgentDeviceCheckInDto {
  @ApiProperty({ description: 'The short-lived credential of this computer.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  readonly credential!: string;
}

export class SendAgentRemoteMessageDto {
  @ApiProperty({ maxLength: AGENT_REMOTE_MESSAGE_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(AGENT_REMOTE_MESSAGE_MAX_LENGTH)
  readonly message!: string;

  @ApiProperty({ description: 'Names the turn. A repeat sends nothing new.' })
  @Matches(AGENT_LOCAL_TURN_ID_PATTERN)
  readonly turnId!: string;
}

export class OpenAgentPermissionRequestDto
  extends AgentDeviceCheckInDto
  implements IAgentPermissionRequestInput
{
  @ApiProperty({
    description: 'What would run. Null when only the title says it.',
    maxLength: AGENT_PERMISSION_COMMAND_MAX_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(AGENT_PERMISSION_COMMAND_MAX_LENGTH)
  readonly command: string | null = null;

  @ApiProperty({ description: 'False when this is not the whole text.' })
  @IsBoolean()
  readonly isAllowableRemotely!: boolean;

  @ApiProperty({ maxLength: AGENT_PERMISSION_KIND_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(AGENT_PERMISSION_KIND_MAX_LENGTH)
  readonly kind!: string;

  @ApiProperty({ description: 'Made by the computer. A repeat asks once.' })
  @Matches(AGENT_LOCAL_TURN_ID_PATTERN)
  readonly requestId!: string;

  @ApiProperty()
  @IsEntityId()
  readonly threadId!: string;

  @ApiProperty({ maxLength: AGENT_PERMISSION_TITLE_MAX_LENGTH })
  @IsString()
  @IsNotEmpty()
  @MaxLength(AGENT_PERMISSION_TITLE_MAX_LENGTH)
  readonly title!: string;

  @ApiProperty({ description: 'The turn that asks.' })
  @Matches(AGENT_LOCAL_TURN_ID_PATTERN)
  readonly turnId!: string;
}

export class AnswerAgentPermissionRequestDto {
  @ApiProperty({ enum: AGENT_PERMISSION_DECISIONS })
  @IsIn(AGENT_PERMISSION_DECISIONS)
  readonly decision!: AgentPermissionDecision;
}
