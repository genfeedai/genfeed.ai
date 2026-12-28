import { HARNESS_RULE_PLATFORMS } from '@genfeedai/contracts/constants';
import type {
  IHarnessAvoidFeedbackEntry,
  IHarnessGoodFeedbackEntry,
} from '@genfeedai/contracts/interfaces';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

class HarnessPlatformRuleDto {
  @IsString()
  @IsNotEmpty()
  text!: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsIn(HARNESS_RULE_PLATFORMS, { each: true })
  platforms!: string[];
}

class HarnessPlatformRulesDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HarnessPlatformRuleDto)
  bannedPhrases?: HarnessPlatformRuleDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HarnessPlatformRuleDto)
  guardrails?: HarnessPlatformRuleDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HarnessPlatformRuleDto)
  lineRules?: HarnessPlatformRuleDto[];
}

export class UpsertHarnessProfileDto {
  @IsString()
  brandId!: string;

  @IsString()
  label!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsIn(['brand', 'channel', 'company', 'founder'])
  scope!: 'brand' | 'channel' | 'company' | 'founder';

  @IsOptional()
  @IsIn(['active', 'draft'])
  status?: 'active' | 'draft';

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  platforms?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => HarnessPlatformRulesDto)
  platformRules?: HarnessPlatformRulesDto;

  @IsOptional()
  @IsObject()
  handles?: Record<string, string>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  audience?: string[];

  @IsOptional()
  @IsObject()
  thesis?: Record<string, string[]>;

  @IsOptional()
  @IsObject()
  voice?: Record<string, string | string[] | undefined>;

  @IsOptional()
  @IsObject()
  structure?: Record<string, string[]>;

  @IsOptional()
  @IsObject()
  examples?: Record<string, string[]>;

  @IsOptional()
  @IsObject()
  rules?: Record<string, string[]>;

  /**
   * Auto-added anti-example audit trail (see `IHarnessAvoidFeedbackEntry`).
   * System-managed by `HarnessReviewFeedbackService`; not shallow-validated
   * per-entry, consistent with the other loosely-typed profile blocks above.
   */
  @IsOptional()
  @IsArray()
  avoidFeedback?: IHarnessAvoidFeedbackEntry[];

  /**
   * Approved-draft positive example audit trail (see
   * `IHarnessGoodFeedbackEntry`). System-managed by `HarnessReviewFeedbackService`.
   */
  @IsOptional()
  @IsArray()
  goodFeedback?: IHarnessGoodFeedbackEntry[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  guardrails?: string[];

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
