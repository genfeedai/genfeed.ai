import {
  AGENT_LOCAL_TURN_ID_PATTERN,
  AGENT_REMOTE_MESSAGE_MAX_LENGTH,
} from '@genfeedai/contracts/constants';
import type { IAgentRemoteControlSessionInput } from '@genfeedai/contracts/interfaces';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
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
