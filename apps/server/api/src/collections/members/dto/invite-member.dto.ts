import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsEmail, IsOptional, IsString } from 'class-validator';

export class InviteMemberDto {
  @IsEmail()
  @ApiProperty({ required: true })
  readonly email!: string;

  @IsOptional()
  @IsString()
  @ApiProperty({ required: false })
  readonly firstName?: string;

  @IsOptional()
  @IsString()
  @ApiProperty({ required: false })
  readonly lastName?: string;

  @IsOptional()
  @IsEntityId()
  @ApiProperty({ required: false })
  readonly roleId?: string;

  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  @ApiProperty({
    description:
      'Brand IDs the invitee can reach once they accept. Each must belong to the organization.',
    required: false,
    type: [String],
  })
  readonly brandIds?: string[];
}
