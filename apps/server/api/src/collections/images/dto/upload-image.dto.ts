import { AssetScope, IngredientCategory } from '@genfeedai/contracts';
import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

export class UploadImageDto {
  @IsEnum(IngredientCategory)
  @ApiProperty({
    description: 'Category of the ingredient to upload',
    enum: IngredientCategory,
    enumName: 'IngredientCategory',
    required: true,
  })
  readonly category!: IngredientCategory;

  @IsEnum(AssetScope)
  @IsOptional()
  @ApiProperty({
    description:
      'Who can see the upload: `USER` keeps it to the uploader. Everyone with access to the brand when left out.',
    enum: AssetScope,
    enumName: 'AssetScope',
    required: false,
  })
  readonly scope?: AssetScope;
}
