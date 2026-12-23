import { AGENT_LOCAL_TURN_ID_PATTERN } from '@genfeedai/contracts/constants';
import type { IAgentLocalTurnStartInput } from '@genfeedai/contracts/interfaces';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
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
