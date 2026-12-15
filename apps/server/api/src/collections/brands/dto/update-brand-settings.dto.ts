import { UpdateBrandDto } from '@api/collections/brands/dto/update-brand.dto';
import { FORBID_NON_WHITELISTED } from '@api/helpers/pipes/validation.pipe';
import { PickType } from '@nestjs/swagger';

/**
 * The brand fields an owner or admin changes in Brand Settings. Name, voice,
 * colors and fonts belong to the Brand Kit; agent configuration, relocation
 * and the organization move have their own routes. Anything else is refused.
 */
export class UpdateBrandSettingsDto extends PickType(UpdateBrandDto, [
  'defaultCopywritingModel',
  'defaultImageEditModel',
  'defaultImageModel',
  'defaultImageToVideoModel',
  'defaultMusicModel',
  'defaultRewritingModel',
  'defaultVideoModel',
  'defaultVoiceModel',
  'description',
  'isActive',
  'isPublicAnalyticsEnabled',
  'slug',
] as const) {
  static readonly [FORBID_NON_WHITELISTED] = true;
}
