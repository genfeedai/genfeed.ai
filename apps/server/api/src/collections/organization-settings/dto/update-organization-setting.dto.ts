import { CreateOrganizationSettingDto } from '@api/collections/organization-settings/dto/create-organization-setting.dto';
import { ApiProperty, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

/** Turns one model on or off for the organization, by catalog key. */
export class OrganizationModelChangeDto {
  @IsString()
  @IsNotEmpty()
  @ApiProperty({ description: 'Catalog key of the model, e.g. google/veo-3' })
  readonly modelKey!: string;

  @IsBoolean()
  @ApiProperty({ description: 'true turns the model on, false turns it off' })
  readonly isEnabled!: boolean;
}

export class UpdateOrganizationSettingDto extends PartialType(
  CreateOrganizationSettingDto,
) {
  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Whether the style is marked as deleted',
    required: false,
  })
  readonly isDeleted?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description:
      'Whether this is the org owner’s first login. Set to false to mark onboarding complete.',
    required: false,
  })
  readonly isFirstLogin?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => OrganizationModelChangeDto)
  @IsOptional()
  @ApiProperty({
    description:
      'Models to turn on or off. Every catalog model is on unless turned off; a model outside the catalog (such as a legacy one) is off unless turned on. At least one model must stay on.',
    required: false,
    type: [OrganizationModelChangeDto],
  })
  readonly modelChanges?: OrganizationModelChangeDto[];
}
