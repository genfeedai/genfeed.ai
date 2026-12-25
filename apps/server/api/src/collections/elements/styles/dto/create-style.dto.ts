import { PlatformElementDto } from '@api/shared/dto/element/platform-element.dto';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsEnum, IsOptional } from 'class-validator';

export class CreateElementStyleDto extends PlatformElementDto {
  @ApiProperty({
    description: 'Array of model keys this style applies to',
    enum: Object.values(MODEL_KEYS),
    enumName: 'ModelKey',
    example: [MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_3, MODEL_KEYS.LEONARDOAI],
    isArray: true,
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsEnum(Object.values(MODEL_KEYS), { each: true })
  models?: string[];
}
