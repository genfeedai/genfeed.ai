import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const NON_WHITESPACE_CHAR_PATTERN = /\S/;

/** An admin's ban of one user; no `days` means the ban never expires. */
export class BanUserDto {
  @IsString()
  @IsNotEmpty()
  @Matches(NON_WHITESPACE_CHAR_PATTERN, { message: 'reason must not be blank' })
  @MaxLength(500)
  @ApiProperty({ maxLength: 500 })
  readonly reason!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  @ApiProperty({
    description: 'Ban length in days; omit for a permanent ban',
    maximum: 365,
    minimum: 1,
    required: false,
  })
  readonly days?: number;
}
