import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class BrandsQueryDto extends BaseQueryDto {
  @ApiProperty({
    description: 'Case-insensitive search over the brand name and slug',
    required: false,
  })
  @IsOptional()
  @IsString()
  search?: string;
}
