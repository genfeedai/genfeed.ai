import { MAX_BRAND_RULE_LENGTH } from '@api/collections/harness-profiles/utils/brand-rule-proposals.util';
import { FORBID_NON_WHITELISTED } from '@api/helpers/pipes/validation.pipe';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class SaveBrandKitRulesDto {
  static readonly [FORBID_NON_WHITELISTED] = true;

  /** Rules the person stated, each saved as one line of the brand's content rules. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(MAX_BRAND_RULE_LENGTH, { each: true })
  rules!: string[];

  /** Without it nothing is written and the call returns what would be saved. */
  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}
