import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import { ModelCategory, RouterPriority } from '@genfeedai/contracts';
import {
  IMAGE_EDIT_SIZES,
  type ImageEditSize,
} from '@genfeedai/contracts/constants';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

const ESTIMATE_CATEGORIES = [
  ModelCategory.IMAGE,
  ModelCategory.IMAGE_EDIT,
  ModelCategory.MUSIC,
  ModelCategory.VIDEO,
] as const;
type EstimateCategory = (typeof ESTIMATE_CATEGORIES)[number];

/**
 * #4672 Manual-mode review card estimate request (#4813 adds the aspect ratio
 * so dimensional pricing quotes the executed dimensions). `organizationId` is never
 * accepted here — the controller resolves it from the authenticated user so
 * a caller cannot price (or, worse, learn about) another organization's
 * enabled models.
 */
export class EstimateGenerationCreditsDto {
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @ApiProperty({ required: false })
  readonly modelKey?: string;

  @IsString()
  @IsNotEmpty()
  @ValidateIf(
    (dto: EstimateGenerationCreditsDto) =>
      dto.autoSelectModel === true &&
      !dto.modelKey &&
      dto.category !== ModelCategory.IMAGE_EDIT &&
      dto.category !== ModelCategory.MUSIC,
  )
  @ApiProperty({
    description:
      'The prompt as the Agent wrote it. Required for Auto. Without it, a request that names no model is quoted only when a default model is saved.',
    example: 'A futuristic city at sunset with flying cars',
    required: false,
  })
  readonly prompt?: string;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description:
      'Auto was picked: the router chooses and saved default models are passed over',
    required: false,
  })
  readonly autoSelectModel?: boolean;

  @IsEntityId()
  @IsOptional()
  @ApiProperty({
    description:
      'Brand whose saved default models apply when no model is named',
    required: false,
  })
  readonly brandId?: string;

  @IsIn(ESTIMATE_CATEGORIES)
  @ApiProperty({
    description: 'Image, image edit, music or video',
    enum: ESTIMATE_CATEGORIES,
    example: ModelCategory.IMAGE,
  })
  readonly category!: EstimateCategory;

  @IsEnum(RouterPriority)
  @IsOptional()
  @ApiProperty({
    default: RouterPriority.BALANCED,
    enum: RouterPriority,
    enumName: 'RouterPriority',
    required: false,
  })
  readonly prioritize?: RouterPriority;

  @IsNumber()
  @IsOptional()
  @Min(1)
  @Max(90)
  @ApiProperty({
    description:
      'Duration in seconds. Video uses the submitted length; music sends it only when the model bills by time, up to the music generation cap.',
    maximum: 90,
    minimum: 1,
    required: false,
  })
  readonly duration?: number;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Max(8)
  @ApiProperty({
    default: 1,
    maximum: 8,
    minimum: 1,
    required: false,
  })
  readonly outputs?: number;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @ApiProperty({
    description:
      'Aspect ratio the Agent request executes with (e.g. "1:1", "16:9"); drives per-megapixel pricing dimensions',
    example: '1:1',
    required: false,
  })
  readonly aspectRatio?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Video resolution option (e.g. "1080p", "4k")',
    required: false,
  })
  readonly resolution?: string;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Image quality tier ("standard" | "hd")',
    required: false,
  })
  readonly quality?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUrl(
    {
      protocols: ['http', 'https'],
      require_protocol: true,
      require_tld: false,
    },
    { each: true },
  )
  @ApiProperty({ required: false, type: [String] })
  readonly referenceUrls?: string[];

  @IsOptional()
  @IsIn(IMAGE_EDIT_SIZES)
  @ApiProperty({ required: false, enum: IMAGE_EDIT_SIZES })
  readonly editSize?: ImageEditSize;

  @IsInt()
  @IsOptional()
  @Min(64)
  @Max(8192)
  @ApiProperty({
    description: 'Executed pixel width; send with height to quote exact size',
    required: false,
  })
  readonly width?: number;

  @IsInt()
  @IsOptional()
  @Min(64)
  @Max(8192)
  @ApiProperty({
    description: 'Executed pixel height; send with width to quote exact size',
    required: false,
  })
  readonly height?: number;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Video audio toggle; priced as the audio selector',
    required: false,
  })
  readonly isAudioEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'The request starts from an image; Auto picks a model for it',
    required: false,
  })
  readonly hasImageInput?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'The video has an end frame; Auto picks a model that takes it',
    required: false,
  })
  readonly requiresEndFrame?: boolean;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Words spoken in the video; Auto picks a model with sound',
    required: false,
  })
  readonly speech?: string;
}
