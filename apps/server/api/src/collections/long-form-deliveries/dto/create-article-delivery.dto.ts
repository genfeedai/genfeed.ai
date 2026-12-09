import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  ARTICLE_DELIVERY_MODES,
  type ArticleDeliveryMode,
} from '@genfeedai/contracts/constants';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, ValidateIf } from 'class-validator';

export class CreateArticleDeliveryDto {
  @ApiProperty({
    description:
      'Connected Ghost, WordPress, Medium, Dev.to or X account of the article brand to deliver the article to.',
  })
  @IsEntityId()
  readonly credentialId!: string;

  @ApiPropertyOptional({
    description:
      '`publish` publishes immediately (default), `draft` creates a provider draft where supported (X, Dev.to), `schedule` publishes at `scheduledDate`.',
    enum: ARTICLE_DELIVERY_MODES,
  })
  @IsOptional()
  @IsIn(ARTICLE_DELIVERY_MODES)
  readonly mode?: ArticleDeliveryMode;

  @ApiPropertyOptional({
    description:
      'ISO publish time in the future. Required when `mode` is `schedule`; ignored otherwise.',
  })
  @ValidateIf((dto: CreateArticleDeliveryDto) => dto.mode === 'schedule')
  @IsDateString()
  readonly scheduledDate?: string;
}
