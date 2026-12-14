import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty } from 'class-validator';

/** What the MCP server knows about the member whose card was answered. */
export class CreateMcpApprovalCardSessionDto {
  @ApiProperty({ description: "The member's MCP session key id" })
  @IsEntityId()
  @IsNotEmpty()
  apiKeyId!: string;

  @ApiProperty({ description: 'The member who answered the card' })
  @IsEntityId()
  @IsNotEmpty()
  userId!: string;
}
