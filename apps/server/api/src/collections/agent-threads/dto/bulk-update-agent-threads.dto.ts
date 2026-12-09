import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

/**
 * Body of the bulk thread update. It acts on the caller's own active threads,
 * never on ids from the body, so the brand only narrows what is archived:
 * the update is scoped to the caller's organization and user.
 */
export class BulkUpdateAgentThreadsDto {
  @ApiPropertyOptional({ enum: AgentThreadStatus })
  @IsOptional()
  @IsEnum(AgentThreadStatus)
  status?: AgentThreadStatus;

  @ApiPropertyOptional({ nullable: true, type: String })
  @IsOptional()
  @IsEntityId()
  brandId?: string | null;
}
