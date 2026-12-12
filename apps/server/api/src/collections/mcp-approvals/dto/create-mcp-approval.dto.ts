import {
  DEFAULT_MAX_JSON_BYTES,
  MaxJsonBytes,
} from '@api/collections/mcp-approvals/validators/max-json-bytes.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateMcpApprovalDto {
  @ApiProperty({ description: 'Name of the MCP tool to be executed' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  toolName!: string;

  @ApiProperty({
    additionalProperties: true,
    description: 'Arguments to pass to the MCP tool',
    type: 'object',
  })
  @IsObject()
  @MaxJsonBytes(DEFAULT_MAX_JSON_BYTES)
  arguments!: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Return an approval of this exact call that ran in the last few minutes instead of opening a new one, so a confirmation that follows an answered review card does not run the action twice.',
  })
  @IsOptional()
  @IsBoolean()
  isRecentRunIncluded?: boolean;
}
