import { toCommaSeparatedStrings } from '@api/helpers/dto/comma-separated-strings.transform';
import { IsRequestedSkillSlugs } from '@api/helpers/validation/requested-skill-slugs.validator';
import { RouterPriority, VoiceProvider } from '@genfeedai/contracts';
import { SPEECH_VOICE_PROVIDERS } from '@genfeedai/contracts/constants';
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

export class GenerateVoiceDto {
  @IsString()
  @ApiProperty({
    description: 'The text to convert to speech',
    required: true,
  })
  readonly text!: string;

  @IsRequestedSkillSlugs()
  @ApiProperty({ required: false, type: [String] })
  readonly requestedSkillSlugs?: string[];

  @IsString()
  @ApiProperty({
    description:
      'Voice to speak with: an ElevenLabs voice id from the Genfeed voice catalog, or a HeyGen Voice id from /heygen/speech-voices',
    required: true,
  })
  readonly voiceId!: string;

  @IsIn(SPEECH_VOICE_PROVIDERS)
  @IsOptional()
  @ApiProperty({
    default: VoiceProvider.ELEVENLABS,
    description: 'The voice catalog `voiceId` belongs to',
    enum: SPEECH_VOICE_PROVIDERS,
    required: false,
  })
  readonly voiceProvider?: VoiceProvider;

  @IsString()
  @IsOptional()
  @MaxLength(128)
  @ApiProperty({
    description:
      'Speech model key; it must speak voices from `voiceProvider`. Omitted, the router picks one.',
    required: false,
  })
  readonly model?: string;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'Route to the best speech model for the voice. If true, `model` is ignored.',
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
  @IsOptional()
  @MaxLength(128)
  @ApiProperty({
    description: 'Confirmed agent action identity for durable reconciliation',
    required: false,
  })
  readonly sourceActionId?: string;

  @IsNumber()
  @IsOptional()
  @Min(0.7)
  @Max(1.25)
  @ApiProperty({
    default: 1.0,
    description:
      'Speech speed multiplier: 0.75-1.25 for HeyGen Voice, 0.7-1.2 for ElevenLabs Multilingual v2 and Flash v2.5. Eleven v4 models speak at 1 only.',
    required: false,
  })
  readonly speed?: number;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: false,
    description:
      'If true, wait for generation to complete before returning the result.',
    required: false,
  })
  readonly waitForCompletion?: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(400)
  @ApiProperty({
    description:
      'Human/eval goal for the voiceover (stored on the structured prompt, never spoken aloud)',
    required: false,
  })
  readonly intent?: string;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    default: true,
    description:
      'Keep spoken words byte-for-byte verbatim (default true). Set false only to let enhancement polish spoken cadence/phrasing.',
    required: false,
  })
  readonly isVerbatim?: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(400)
  @ApiProperty({
    description:
      'Vocal delivery tone and emotion (e.g. "warm, conversational, confident")',
    required: false,
  })
  readonly delivery?: string;

  @IsString()
  @IsOptional()
  @MaxLength(400)
  @ApiProperty({
    description:
      'Speaking pace cue (e.g. "measured", "energetic 1.1x"). Maps to provider speed when numeric speed is omitted.',
    required: false,
  })
  readonly pacing?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  @Transform(toCommaSeparatedStrings)
  @ApiProperty({
    description: 'Key words or short phrases to emphasize',
    required: false,
    type: [String],
  })
  readonly emphasis?: string[];

  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description:
      'Override saved prompt enhancement for this voice generation. False skips LLM enhancement while preserving explicit structured slots.',
    required: false,
  })
  readonly harness?: boolean;

  @IsIn(['raw'])
  @IsOptional()
  @ApiProperty({
    description:
      'Explicit opt-out from brand identity resolution for this generation',
    enum: ['raw'],
    required: false,
  })
  readonly brandMode?: 'raw';
}
