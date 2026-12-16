import { FORBID_NON_WHITELISTED } from '@api/helpers/pipes/validation.pipe';
import { IsEntityId } from '@api/helpers/validation/entity-id.validator';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

const ACCOUNT = /^act_[0-9]+$/;
const TEXT = /\S/;
export class MetaLibraryDraftDto {
  static readonly [FORBID_NON_WHITELISTED] = true;

  @IsUUID()
  readonly requestId!: string;

  @IsEntityId()
  readonly credentialId!: string;

  @Matches(ACCOUNT)
  @MaxLength(64)
  readonly adAccountId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsEntityId({ each: true })
  readonly assetIds!: string[];

  @IsString()
  @Matches(TEXT)
  @MaxLength(200)
  readonly name!: string;

  @IsString()
  @Matches(TEXT)
  @MaxLength(255)
  readonly headline!: string;

  @IsString()
  @Matches(TEXT)
  @MaxLength(5000)
  readonly body!: string;

  @IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true })
  @MaxLength(2048)
  readonly linkUrl!: string;
}
