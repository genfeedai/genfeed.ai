import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty } from 'class-validator';

/**
 * The member's MCP session key the card was answered under. The member is the
 * key's owner, so the MCP server sends no user id.
 */
export class CreateMcpApprovalCardSessionDto {
  @ApiProperty({ description: "The member's MCP session key id" })
  @IsEntityId()
  @IsNotEmpty()
  apiKeyId!: string;
}
