import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { AgentType } from '@genfeedai/contracts';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateScheduledConversationDto {
  @ApiProperty({
    description: 'Name shown on the Scheduled page',
    example: 'Weekly content plan',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  readonly label!: string;

  @ApiProperty({
    description: 'The message sent to the agent on every run',
    example: "Plan this week's content",
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  readonly prompt!: string;

  @ApiProperty({
    description: 'Cron expression, e.g. "0 18 * * 0" for Sundays at 6:00 PM',
    example: '0 18 * * 0',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  readonly schedule!: string;

  @ApiProperty({
    description: 'IANA timezone the cron runs in',
    example: 'Europe/Paris',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  readonly timezone!: string;

  @ApiProperty({
    default: AgentType.GENERAL,
    description: 'The agent that answers the conversation',
    enum: AgentType,
    required: false,
  })
  @IsOptional()
  @IsEnum(AgentType)
  readonly agentType?: AgentType;

  @ApiProperty({
    default: true,
    description: 'False saves the schedule paused',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  readonly isEnabled?: boolean;

  @ApiProperty({
    description:
      'Brand the conversation runs for; defaults to the session brand',
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  readonly brandId?: string;
}
