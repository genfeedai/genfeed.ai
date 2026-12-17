import { RouterPriority } from '@genfeedai/contracts';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const NON_WHITESPACE_CHAR_PATTERN = /\S/u;

export class VideoExtendDto {
  @IsString()
  @MinLength(1)
  @MaxLength(10_000)
  @Matches(NON_WHITESPACE_CHAR_PATTERN, {
    message: 'prompt must contain visible text',
  })
  @ApiProperty({
    description: 'Direction for the generated continuation',
    example: 'Continue the camera move as the subject enters the next room',
  })
  readonly prompt!: string;

  @IsString()
  @MinLength(1)
  @IsOptional()
  @ApiProperty({
    description:
      'Allowlisted video generation model key; omit or set autoSelectModel to route automatically (prefers native extend models like Muse Video 2)',
    required: false,
  })
  readonly model?: string;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description:
      'Automatically choose the best video extension model (prefers native continuation models such as Muse Video 2 or Seedance 2.5)',
    required: false,
  })
  readonly autoSelectModel?: boolean;

  @IsEnum(RouterPriority)
  @IsOptional()
  @ApiProperty({
    default: RouterPriority.BALANCED,
    description: 'Optimization priority when autoSelectModel is enabled',
    enum: RouterPriority,
    enumName: 'RouterPriority',
    required: false,
  })
  readonly prioritize?: RouterPriority;

  @IsInt()
  @Min(1)
  @Max(30)
  @IsOptional()
  @ApiProperty({ default: 8, maximum: 30, minimum: 1, required: false })
  readonly duration?: number;
}
