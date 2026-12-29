import { CreateModelDto } from '@api/collections/models/dto/create-model.dto';
import { ApiProperty, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

/**
 * Registry review transitions reachable via `PATCH /models/:id`. Setting
 * `reviewStatus` routes the update to the matching registry-review service
 * method (approve/reject) instead of a plain field write. Other stored
 * values (`pending`, `discovered`) are owned by sync jobs, not the API.
 */
const MODEL_REVIEW_STATUS_TRANSITIONS = ['approved', 'rejected'] as const;

export type ModelReviewStatusTransition =
  (typeof MODEL_REVIEW_STATUS_TRANSITIONS)[number];

export class UpdateModelDto extends PartialType(CreateModelDto) {
  @IsBoolean()
  @IsOptional()
  @ApiProperty({
    description: 'Whether the model is marked as deleted',
    required: false,
  })
  readonly isDeleted?: boolean;

  @IsIn(MODEL_REVIEW_STATUS_TRANSITIONS)
  @IsOptional()
  @ApiProperty({
    description:
      'Registry review transition. Routes the update to approve/reject.',
    enum: MODEL_REVIEW_STATUS_TRANSITIONS,
    required: false,
  })
  readonly reviewStatus?: ModelReviewStatusTransition;

  @IsString()
  @IsOptional()
  @ApiProperty({
    description: 'Reason recorded when rejecting a discovered model',
    required: false,
  })
  readonly reason?: string;

  // Capability corrections an operator makes, usually on approval: the
  // provider schema did not state them (a reference limit only on the model
  // page) or Genfeed picks another default on purpose. Each one written is
  // kept through later catalog syncs.

  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(40)
  @IsOptional()
  @ApiProperty({ required: false, type: [String] })
  readonly aspectRatios?: string[];

  @IsString()
  @IsOptional()
  @ApiProperty({ required: false })
  readonly defaultAspectRatio?: string;

  @IsArray()
  @IsInt({ each: true })
  @ArrayMaxSize(120)
  @IsOptional()
  @ApiProperty({ required: false, type: [Number] })
  readonly durations?: number[];

  @IsInt()
  @Min(1)
  @IsOptional()
  @ApiProperty({ required: false })
  readonly defaultDuration?: number;

  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(20)
  @IsOptional()
  @ApiProperty({ required: false, type: [String] })
  readonly resolutions?: string[];

  @IsString()
  @IsOptional()
  @ApiProperty({ required: false })
  readonly defaultResolution?: string;

  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  @ApiProperty({ required: false })
  readonly maxReferences?: number;

  @IsInt()
  @Min(1)
  @Max(16)
  @IsOptional()
  @ApiProperty({ required: false })
  readonly maxOutputs?: number;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ required: false })
  readonly hasEndFrame?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ required: false })
  readonly hasAudioToggle?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ required: false })
  readonly hasSpeech?: boolean;

  @IsBoolean()
  @IsOptional()
  @ApiProperty({ required: false })
  readonly isReferencesMandatory?: boolean;
}
