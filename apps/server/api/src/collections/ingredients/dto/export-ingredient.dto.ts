import {
  WATERMARK_VARIANTS,
  type WatermarkVariant,
} from '@genfeedai/contracts/interfaces';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

/** Body of a preview export. */
export class ExportIngredientDto {
  @ApiPropertyOptional({
    description: 'Watermark variant; defaults to `default`',
    enum: WATERMARK_VARIANTS,
  })
  @IsOptional()
  @IsIn(WATERMARK_VARIANTS)
  readonly variant?: WatermarkVariant;
}
