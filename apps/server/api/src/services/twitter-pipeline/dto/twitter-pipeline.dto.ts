import { CredentialPlatform } from '@genfeedai/contracts';
import {
  getCaptionCeiling,
  X_CAPTION_LIMITS,
} from '@genfeedai/contracts/api-types/contracts/channel-caption.contract';
import { measurePlatformText } from '@genfeedai/contracts/api-types/contracts/platform-text-length.contract';
import type {
  ITwitterSearchResult,
  ITwitterVoiceConfig,
} from '@genfeedai/contracts/interfaces';
import {
  IsArray,
  IsEnum,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Validate,
  type ValidationArguments,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

/** A reply keeps the standard length; an original or a quote is a full post. */
@ValidatorConstraint({ name: 'xPublishTextLength' })
export class XPublishTextLength implements ValidatorConstraintInterface {
  validate(text: unknown, args: ValidationArguments): boolean {
    return (
      typeof text === 'string' &&
      measurePlatformText(text, CredentialPlatform.TWITTER) <=
        this.limit(args.object)
    );
  }

  defaultMessage(args: ValidationArguments): string {
    return `text must be ${this.limit(args.object)} characters or fewer`;
  }

  private limit(dto: object): number {
    return (dto as { type?: TwitterPublishType }).type ===
      TwitterPublishType.REPLY
      ? X_CAPTION_LIMITS.maxLength
      : getCaptionCeiling(X_CAPTION_LIMITS);
  }
}

export class TwitterPipelineSearchDto {
  @IsString()
  brandId!: string;

  @IsString()
  query!: string;

  @IsOptional()
  @IsNumber()
  maxResults?: number;
}

export class TwitterPipelineDraftDto {
  /** Brand whose voice and harness brief the drafts follow. */
  @IsOptional()
  @IsString()
  brandId?: string;

  @IsArray()
  searchResults!: ITwitterSearchResult[];

  @IsObject()
  voiceConfig!: ITwitterVoiceConfig;
}

export enum TwitterPublishType {
  REPLY = 'reply',
  QUOTE = 'quote',
  ORIGINAL = 'original',
}

export class TwitterPipelinePublishDto {
  @IsString()
  brandId!: string;

  @IsEnum(TwitterPublishType)
  type!: TwitterPublishType;

  @IsString()
  @Validate(XPublishTextLength)
  text!: string;

  @IsOptional()
  @IsString()
  targetTweetId?: string;
}
