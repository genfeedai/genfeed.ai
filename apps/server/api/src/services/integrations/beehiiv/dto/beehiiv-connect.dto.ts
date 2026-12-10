import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Body of the Beehiiv key-based connect. The brand is looked up inside the
 * caller's organization before the key is used; a blank key is refused by the
 * controller with the shared connect error.
 */
export class BeehiivConnectDto {
  @ApiProperty({ description: 'The Beehiiv API key' })
  @IsString()
  @MaxLength(500)
  readonly apiKey!: string;

  @ApiProperty({ description: 'The brand the publication is connected to' })
  @IsEntityId()
  readonly brandId!: string;

  @ApiPropertyOptional({
    description: 'The Beehiiv publication to use; the first one when absent',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  readonly publicationId?: string;
}
