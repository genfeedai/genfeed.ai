import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  ArticleCategory,
  ArticleStatus,
  AssetScope,
} from '@genfeedai/contracts';
import { ARTICLE_SLUG_PATTERN } from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateArticleDto {
  @ApiProperty({
    description: 'Article label (display title; persisted as label, not title)',
    maxLength: 200,
  })
  @IsString()
  @MaxLength(200)
  label!: string;

  @ApiProperty({
    description:
      'URL-friendly slug (lowercase letters, numbers, and hyphens only)',
    example: 'my-article-title',
  })
  @IsString()
  @Matches(ARTICLE_SLUG_PATTERN, {
    message: 'Slug must contain only lowercase letters, numbers, and hyphens',
  })
  slug!: string;

  @ApiProperty({
    description: 'Article summary',
    maxLength: 500,
  })
  @IsString()
  @MaxLength(500)
  summary!: string;

  @ApiProperty({
    description:
      'Full article content as HTML. Article.content stores HTML only; Markdown is converted before it is saved.',
    maxLength: 1_000_000,
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1_000_000)
  content?: string;

  @ApiProperty({
    description: 'Article category',
    enum: ArticleCategory,
    enumName: 'ArticleCategory',
    required: false,
  })
  @IsOptional()
  @IsEnum(ArticleCategory)
  category?: ArticleCategory;

  @ApiProperty({
    description: 'Article status',
    enum: ArticleStatus,
    enumName: 'ArticleStatus',
    required: false,
  })
  @IsOptional()
  @IsEnum(ArticleStatus)
  status?: ArticleStatus;

  @ApiProperty({
    description: 'Array of tag IDs',
    required: false,
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  tags?: string[];

  @ApiProperty({
    description: 'Absolute URL of the article cover image',
    example: 'https://cdn.genfeed.ai/assets/articles/my-article.jpg',
    required: false,
  })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  coverImageUrl?: string;

  @ApiProperty({
    description: 'Article access scope',
    enum: AssetScope,
    enumName: 'AssetScope',
    required: false,
  })
  @IsOptional()
  @IsEnum(AssetScope)
  scope?: AssetScope;

  @ApiProperty({
    description: 'Publication date (ISO 8601 format)',
    example: '2025-10-16T12:00:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  publishedAt?: string;

  @ApiProperty({
    description:
      "Brand that owns the article. On create it defaults to the caller's active brand. On update it names the brand the article lives in, when that is not the caller's active brand. It must belong to the caller's organization and be one the caller can use.",
    required: false,
  })
  @IsOptional()
  @IsEntityId()
  brandId?: string;
}
