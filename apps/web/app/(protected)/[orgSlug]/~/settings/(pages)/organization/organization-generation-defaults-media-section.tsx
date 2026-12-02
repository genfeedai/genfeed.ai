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
import type { MediaSectionProps } from '@/features/settings/props/organization-generation-defaults-media-section.props';

export default function OrganizationGenerationDefaultsMediaSection({
  imageModels,
  videoModels,
  musicModels,
  defaultImageModel,
  defaultVideoModel,
  defaultImageToVideoModel,
  defaultMusicModel,
  onDefaultImageModelChange,
  onDefaultVideoModelChange,
  onDefaultImageToVideoModelChange,
  onDefaultMusicModelChange,
}: MediaSectionProps) {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );

  return (
    <SettingsSection
      variant="subsection"
      description={translate('theseAreTheOrganizationLevel')}
      title={translate('media')}
    >
      <SettingsRow
        htmlFor="org-default-image-model"
        label={translate('defaultImageModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultImageModelChange(value === 'none' ? '' : value)
          }
          value={defaultImageModel || 'none'}
        >
          <SelectTrigger id="org-default-image-model" className="w-full">
            <SelectValue placeholder={translate('selectAnImageModel')} />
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
        htmlFor="org-default-video-model"
        label={translate('defaultVideoModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultVideoModelChange(value === 'none' ? '' : value)
          }
          value={defaultVideoModel || 'none'}
        >
          <SelectTrigger id="org-default-video-model" className="w-full">
            <SelectValue placeholder={translate('selectAVideoModel')} />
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
        htmlFor="org-default-image-to-video-model"
        label={translate('defaultImageToVideoModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultImageToVideoModelChange(value === 'none' ? '' : value)
          }
          value={defaultImageToVideoModel || 'none'}
        >
          <SelectTrigger
            id="org-default-image-to-video-model"
            className="w-full"
          >
            <SelectValue placeholder={translate('selectAnImageToVideo')} />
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
        htmlFor="org-default-music-model"
        label={translate('defaultMusicModel')}
      >
        <Select
          onValueChange={(value) =>
            onDefaultMusicModelChange(value === 'none' ? '' : value)
          }
          value={defaultMusicModel || 'none'}
        >
          <SelectTrigger id="org-default-music-model" className="w-full">
            <SelectValue placeholder={translate('selectAMusicModel')} />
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
