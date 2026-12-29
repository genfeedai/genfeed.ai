import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsOptional } from 'class-validator';

/** What the caller picks when adding a marketplace item to their workspace. */
export class MarketplaceInstallDto {
  @IsOptional()
  @IsEntityId()
  @ApiProperty({
    description:
      'Brand a workflow listing starts with. Required for workflow listings. It must belong to the active organization and be one the caller can access. Other listing types ignore it.',
    required: false,
  })
  readonly brandId?: string;
}
