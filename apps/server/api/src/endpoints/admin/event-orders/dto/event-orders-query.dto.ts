import { PaginationQueryDto } from '@api/helpers/dto/pagination-query.dto';
import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';

const EVENT_SLUG_PATTERN = /^[a-z0-9-]{1,64}$/u;

export class EventOrdersQueryDto extends PaginationQueryDto {
  @ApiProperty({
    description: 'Only orders of this event page, for example "christmas"',
    required: false,
  })
  @IsOptional()
  @IsString()
  @Matches(EVENT_SLUG_PATTERN)
  slug?: string;

  @ApiProperty({
    description: 'Only orders created at or after this ISO date',
    required: false,
  })
  @IsOptional()
  @IsString()
  since?: string;
}
