import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const MYSHOPIFY_DOMAIN_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/i;

export class ShopifyProductVariantDto {
  @ApiProperty()
  @IsString()
  @MaxLength(50)
  readonly price!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  readonly title?: string;
}

/** Body of a product created on a Shopify store with the caller's token. */
export class ShopifyCreateProductDto {
  @ApiProperty({ example: 'acme.myshopify.com' })
  @IsString()
  @Matches(MYSHOPIFY_DOMAIN_PATTERN)
  readonly shop!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(4096)
  readonly accessToken!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(255)
  readonly title!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(500_000)
  readonly bodyHtml!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(2048, { each: true })
  readonly images!: string[];

  @ApiPropertyOptional({ type: [ShopifyProductVariantDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ShopifyProductVariantDto)
  readonly variants?: ShopifyProductVariantDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(250)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  readonly tags?: string[];
}
