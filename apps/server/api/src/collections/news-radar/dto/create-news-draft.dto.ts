import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { Platform } from '@genfeedai/contracts';
import type { INewsDraftRequest } from '@genfeedai/contracts/interfaces';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateNewsDraftDto implements INewsDraftRequest {
  @IsEntityId()
  @ApiProperty({ description: 'The brand the draft is written for' })
  readonly brandId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  @ApiProperty({ description: 'The headline of the story' })
  readonly title!: string;

  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2000)
  @ApiProperty({ description: 'Where the story was published' })
  readonly url!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  @ApiProperty({ description: 'What the story says', required: false })
  readonly summary?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @ApiProperty({ description: 'Who published the story', required: false })
  readonly sourceName?: string;

  @IsOptional()
  @IsEnum(Platform)
  @ApiProperty({
    description:
      'The network a post or image is drafted for; X when omitted. An article is always drafted as an X Article.',
    enum: Platform,
    enumName: 'Platform',
    required: false,
  })
  readonly platform?: Platform;

  @IsUUID('4')
  @ApiProperty({
    description:
      'Idempotency key (UUID v4). A repeat returns the original draft.',
  })
  readonly requestKey!: string;
}
