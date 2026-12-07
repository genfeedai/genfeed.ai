import { CreateRoleDto } from '@api/collections/roles/dto/create-role.dto';
import { ApiProperty, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

/**
 * A role key is the role's identity: access checks read it, so it is set on
 * create and never edited afterwards.
 */
export class UpdateRoleDto extends PartialType(
  OmitType(CreateRoleDto, ['key'] as const),
) {
  @IsOptional()
  @IsBoolean()
  @ApiProperty({
    description: 'Whether the role is marked as deleted',
    required: false,
  })
  readonly isDeleted?: boolean;
}
