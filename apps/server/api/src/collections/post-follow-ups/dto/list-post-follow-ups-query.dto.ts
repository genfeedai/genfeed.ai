import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { PostFollowUpStatus } from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

export class ListPostFollowUpsQueryDto {
  @IsEntityId()
  @ApiProperty()
  readonly brandId!: string;

  @IsOptional()
  @IsEntityId()
  @ApiProperty({ required: false })
  readonly sourcePostId?: string;

  @IsOptional()
  @IsEnum(PostFollowUpStatus)
  @ApiProperty({ enum: PostFollowUpStatus, required: false })
  readonly status?: PostFollowUpStatus;
}
