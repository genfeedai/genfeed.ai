import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

const USER_STANDINGS = [
  'active',
  'churned',
  'banned',
  'deletionRequested',
] as const;
export type UserStanding = (typeof USER_STANDINGS)[number];

/**
 * Query DTO for the superadmin user list.
 * Inherits pagination, sorting and the deleted filter from BaseQueryDto.
 */
export class UsersQueryDto extends BaseQueryDto {
  @ApiProperty({
    description: 'Search across email, name, and handle',
    maxLength: 100,
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiProperty({
    description: 'Only users in this standing',
    enum: USER_STANDINGS,
    required: false,
  })
  @IsOptional()
  @IsIn(USER_STANDINGS)
  standing?: UserStanding;
}
