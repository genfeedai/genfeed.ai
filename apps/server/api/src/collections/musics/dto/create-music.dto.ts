import { CreateIngredientDto } from '@api/collections/ingredients/dto/create-ingredient.dto';
import { toCommaSeparatedStrings } from '@api/helpers/dto/comma-separated-strings.transform';
import { IsRequestedSkillSlugs } from '@api/helpers/validation/requested-skill-slugs.validator';
import { IsModelKeyOrTraining } from '@api/helpers/validators/model-key-or-training.validator';
import { RouterPriority } from '@genfeedai/contracts';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateMusicDto extends CreateIngredientDto {
  @IsRequestedSkillSlugs()
  @ApiProperty({ required: false, type: [String] })
  readonly requestedSkillSlugs?: string[];

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Automatically select the best model based on the prompt. If true, the model parameter will be ignored.',
    required: false,
  })
  readonly autoSelectModel?: boolean;

  @IsEnum(RouterPriority)
  @IsOptional()
  @ApiProperty({
    default: RouterPriority.BALANCED,
    description:
      'Priority for auto model routing: quality, speed, cost, or balanced.',
    enum: RouterPriority,
    enumName: 'RouterPriority',
    required: false,
  })
  readonly prioritize?: RouterPriority;

  @IsString()
  @ApiProperty({
    description: 'Description of the music to generate',
    required: true,
  })
  readonly text!: string;

  @IsOptional()
  @IsNumber()
  @Min(4)
  @Max(90)
  @ApiProperty({
    default: 10,
    description: 'Duration in seconds',
    maximum: 90,
    minimum: 4,
    required: false,
  })
  readonly duration?: number;

  @IsOptional()
  @IsString()
  @IsModelKeyOrTraining({
    message: 'Invalid model: must be ModelKey or genfeedai/<id>',
  })
  @ApiProperty({
    description: 'Model key or genfeedai/<id>',
    type: String,
    required: false,
  })
  readonly model?: string;

  @IsOptional()
  @IsNumber()
  @ApiProperty({ description: 'Random seed for generation', required: false })
  readonly seed?: number;

  @IsOptional()
  @IsString()
  @ApiProperty({
    default: 'melody',
    description: 'Model version: melody, large, etc.',
    required: false,
  })
  readonly modelVersion?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(500)
  @ApiProperty({
    default: 250,
    description: 'Top-k sampling parameter',
    required: false,
  })
  readonly topK?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  @ApiProperty({
    default: 0,
    description: 'Top-p sampling parameter',
    required: false,
  })
  readonly topP?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(2)
  @ApiProperty({
    default: 1,
    description: 'Temperature for sampling',
    required: false,
  })
  readonly temperature?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(10)
  @ApiProperty({
    default: 3,
    description: 'Classifier free guidance strength',
    required: false,
  })
  readonly classifierFreeGuidance?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(4)
  @ApiProperty({
    default: 1,
    description: 'Number of musics to generate',
    maximum: 4,
    minimum: 1,
    required: false,
  })
  readonly outputs?: number;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'If true, wait for generation to complete before returning the result. Defaults to false (returns immediately with placeholder).',
    required: false,
  })
  readonly waitForCompletion?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Request a purely instrumental track with no vocals. Only honored by providers that support vocals/lyrics (Eleven Music, Lyria 3 Pro, Mureka V9); ignored by instrumental-only providers (MusicGen).',
    required: false,
  })
  readonly instrumental?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @ApiProperty({
    description:
      'Explicit lyrics/composition text (verses, chorus, structure). Only honored by providers that support lyrics (Eleven Music, Lyria 3 Pro, Mureka V9); ignored — and should not be sent — when `instrumental` is true or the resolved model has no vocal/lyrics support.',
    required: false,
  })
  readonly lyrics?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @ApiProperty({
    description:
      'Genre/style descriptors (e.g. "synthwave, upbeat, 80s retro"). Folded into the generation prompt — every music provider responds to genre language in plain text, unlike lyrics/instrumental which need a provider-aware field.',
    required: false,
  })
  readonly style?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  @ApiProperty({
    description:
      'Human/eval goal for the track (stored on the structured prompt, never sent to the music model)',
    required: false,
  })
  readonly intent?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  @ApiProperty({
    description: 'Primary musical genre and sub-genre',
    required: false,
  })
  readonly genre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  @ApiProperty({
    description: 'Emotional tone and energy level for the music track',
    required: false,
  })
  readonly mood?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  @ApiProperty({
    description: 'Tempo / BPM and rhythmic feel (e.g. "118 BPM, steady pulse")',
    required: false,
  })
  readonly tempo?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Transform(toCommaSeparatedStrings)
  @ApiProperty({
    description: 'Specific instruments and sonic textures',
    required: false,
    type: [String],
  })
  readonly instruments?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(400)
  @ApiProperty({
    description: 'Arrangement structure arc (intro, build, hook, outro)',
    required: false,
  })
  readonly structure?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  @ApiProperty({
    description: 'Vocal style or "Instrumental only"',
    required: false,
  })
  readonly vocals?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Transform(toCommaSeparatedStrings)
  @ApiProperty({
    description: 'Sonic clichés or artifacts to avoid',
    required: false,
    type: [String],
  })
  readonly avoid?: string[];

  @IsOptional()
  @IsBoolean()
  @ApiProperty({
    description:
      'Override saved prompt enhancement for this music generation. False skips LLM enhancement while preserving explicit structured slots.',
    required: false,
  })
  readonly harness?: boolean;

  @IsOptional()
  @IsIn(['raw'])
  @ApiProperty({
    description:
      'Explicit opt-out from brand identity resolution for this generation',
    enum: ['raw'],
    required: false,
  })
  readonly brandMode?: 'raw';
}
