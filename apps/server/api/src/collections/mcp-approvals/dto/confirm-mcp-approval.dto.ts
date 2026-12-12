import { SCHEDULED_RELEASE_BATCH_MAX } from '@genfeedai/contracts/interfaces';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Min,
} from 'class-validator';

export class ConfirmMcpApprovalDto {
  @ApiProperty({
    description: "The requester's answer, given in their MCP client",
    enum: ['approve', 'decline'],
  })
  @IsIn(['approve', 'decline'])
  decision!: 'approve' | 'decline';

  @ApiPropertyOptional({
    description:
      'Positions of batch posts the requester left out on the review card; recorded with the approve',
    type: [Number],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SCHEDULED_RELEASE_BATCH_MAX)
  @IsInt({ each: true })
  @Min(0, { each: true })
  excludedIndexes?: number[];
}
