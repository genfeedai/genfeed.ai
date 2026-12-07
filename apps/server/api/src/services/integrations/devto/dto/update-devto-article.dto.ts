import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class UpdateDevtoArticleDto {
  @ApiPropertyOptional({
    description: 'AI disclosure level dev.to accepts; omitted leaves it as is',
  })
  @IsOptional()
  @IsString()
  readonly aiDisclosureLevel?: string;

  @ApiPropertyOptional({
    description: 'New article body in Markdown; omitted leaves it as is',
  })
  @IsOptional()
  @IsString()
  readonly bodyMarkdown?: string;

  @ApiProperty({
    description: 'Connected dev.to credential that owns the article',
  })
  @IsEntityId()
  readonly credentialId!: string;

  @ApiPropertyOptional({
    description: 'New article title; omitted leaves it as is',
  })
  @IsOptional()
  @IsString()
  readonly title?: string;
}
