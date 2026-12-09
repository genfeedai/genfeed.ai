import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const OVERLAY_POSITIONS = ['top', 'center', 'bottom'] as const;

/** Body of a text overlay on a video. */
export class TextOverlayBodyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1_000)
  readonly text!: string;

  @ApiPropertyOptional({ enum: OVERLAY_POSITIONS })
  @IsOptional()
  @IsIn(OVERLAY_POSITIONS)
  readonly position?: (typeof OVERLAY_POSITIONS)[number];

  @ApiPropertyOptional({
    description:
      "Font key (`poppins-bold`) or font family label. Defaults to the video's prompt font.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  readonly fontFamily?: string;
}
