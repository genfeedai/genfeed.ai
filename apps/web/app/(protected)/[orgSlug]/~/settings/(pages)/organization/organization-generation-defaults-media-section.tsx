import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type { MediaSectionProps } from '@/features/settings/props/organization-generation-defaults-media-section.props';

export default function OrganizationGenerationDefaultsMediaSection({
  imageModels,
  videoModels,
  musicModels,
  defaultImageModel,
  defaultVideoModel,
  defaultImageToVideoModel,
  defaultMusicModel,
  mixedFields,
  onDefaultImageModelChange,
  onDefaultVideoModelChange,
  onDefaultImageToVideoModelChange,
  onDefaultMusicModelChange,
}: MediaSectionProps) {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );
  const translateMultiOrg = useTranslations('common.settings.multiOrg');

  const isImageMixed = Boolean(mixedFields?.has('defaultImageModel'));
  const isVideoMixed = Boolean(mixedFields?.has('defaultVideoModel'));
  const isI2vMixed = Boolean(mixedFields?.has('defaultImageToVideoModel'));
  const isMusicMixed = Boolean(mixedFields?.has('defaultMusicModel'));

  return (
    <SettingsSection
      variant="subsection"
      description={translate('theseAreTheOrganizationLevel')}
      title={translate('media')}
    >
      <SettingsRow
        badge={
          isImageMixed ? (
            <MixedBadge testId="mixed-badge-defaultImageModel" />
          ) : null
        }
        htmlFor="org-default-image-model"
        label={translate('defaultImageModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultImageModelChange(value === 'none' ? '' : value)
          }
          value={isImageMixed ? '' : defaultImageModel || 'none'}
        >
          <SelectTrigger id="org-default-image-model" className="w-full">
            <SelectValue
              placeholder={
                isImageMixed
                  ? translateMultiOrg('mixed')
                  : translate('selectAnImageModel')
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {translate('useSystemDefault')}
            </SelectItem>
            {imageModels.map((model) => (
              <SelectItem key={model.id} value={model.key}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        badge={
          isVideoMixed ? (
            <MixedBadge testId="mixed-badge-defaultVideoModel" />
          ) : null
        }
        htmlFor="org-default-video-model"
        label={translate('defaultVideoModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultVideoModelChange(value === 'none' ? '' : value)
          }
          value={isVideoMixed ? '' : defaultVideoModel || 'none'}
        >
          <SelectTrigger id="org-default-video-model" className="w-full">
            <SelectValue
              placeholder={
                isVideoMixed
                  ? translateMultiOrg('mixed')
                  : translate('selectAVideoModel')
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {translate('useSystemDefault')}
            </SelectItem>
            {videoModels.map((model) => (
              <SelectItem key={model.id} value={model.key}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        badge={
          isI2vMixed ? (
            <MixedBadge testId="mixed-badge-defaultImageToVideoModel" />
          ) : null
        }
        htmlFor="org-default-image-to-video-model"
        label={translate('defaultImageToVideoModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultImageToVideoModelChange(value === 'none' ? '' : value)
          }
          value={isI2vMixed ? '' : defaultImageToVideoModel || 'none'}
        >
          <SelectTrigger
            id="org-default-image-to-video-model"
            className="w-full"
          >
            <SelectValue
              placeholder={
                isI2vMixed
                  ? translateMultiOrg('mixed')
                  : translate('selectAnImageToVideo')
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {translate('useSystemDefault')}
            </SelectItem>
            {videoModels.map((model) => (
              <SelectItem key={model.id} value={model.key}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        badge={
          isMusicMixed ? (
            <MixedBadge testId="mixed-badge-defaultMusicModel" />
          ) : null
        }
        htmlFor="org-default-music-model"
        label={translate('defaultMusicModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultMusicModelChange(value === 'none' ? '' : value)
          }
          value={isMusicMixed ? '' : defaultMusicModel || 'none'}
        >
          <SelectTrigger id="org-default-music-model" className="w-full">
            <SelectValue
              placeholder={
                isMusicMixed
                  ? translateMultiOrg('mixed')
                  : translate('selectAMusicModel')
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">
              {translate('useSystemDefault')}
            </SelectItem>
            {musicModels.map((model) => (
              <SelectItem key={model.id} value={model.key}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
    </SettingsSection>
  );
}
