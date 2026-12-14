import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** What the MCP server knows about the member whose card was answered. */
export class CreateMcpApprovalCardSessionDto {
  @ApiProperty({ description: "The member's MCP session key id" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  apiKeyId!: string;

  @ApiProperty({ description: 'The member who answered the card' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  userId!: string;
}
