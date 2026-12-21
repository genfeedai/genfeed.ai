import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/** What the caller picks when adding a marketplace item to their workspace. */
export class MarketplaceInstallDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @ApiProperty({
    description:
      'Brand a workflow listing starts with. It must belong to the active organization and be one the caller can access. Other listing types ignore it.',
    required: false,
  })
  readonly brandId?: string;
}
