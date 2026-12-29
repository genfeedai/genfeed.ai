import { PlatformElementDto } from '@api/shared/dto/element/platform-element.dto';
import {
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsEnum, IsOptional } from 'class-validator';

export class CreateElementStyleDto extends PlatformElementDto {
  @ApiProperty({
    description: 'Array of model keys this style applies to',
    enum: Object.values(MODEL_KEYS),
    enumName: 'ModelKey',
    example: [CLOUD_QUALITY_IMAGE_MODEL_KEY],
    isArray: true,
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsEnum(Object.values(MODEL_KEYS), { each: true })
  models?: string[];
}
