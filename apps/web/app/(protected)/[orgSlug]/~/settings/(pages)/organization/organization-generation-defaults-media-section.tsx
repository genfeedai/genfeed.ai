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
import DefaultModelSelectItems from '@/features/models/components/models/DefaultModelSelectItems';
import { useDefaultModelChoices } from '@/features/models/hooks/useDefaultModelChoices';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import type { MediaSectionProps } from '@/features/settings/props/organization-generation-defaults-media-section.props';

const MEDIA_ROWS = [
  {
    field: 'defaultImageModel',
    id: 'org-default-image-model',
    labelKey: 'defaultImageModel',
    placeholderKey: 'selectAnImageModel',
  },
  {
    field: 'defaultImageEditModel',
    id: 'org-default-image-edit-model',
    labelKey: 'defaultImageEditModel',
    placeholderKey: 'selectAnImageEditModel',
  },
  {
    field: 'defaultVideoModel',
    id: 'org-default-video-model',
    labelKey: 'defaultVideoModel',
    placeholderKey: 'selectAVideoModel',
  },
  {
    field: 'defaultImageToVideoModel',
    id: 'org-default-image-to-video-model',
    labelKey: 'defaultImageToVideoModel',
    placeholderKey: 'selectAnImageToVideo',
  },
  {
    field: 'defaultVoiceModel',
    id: 'org-default-voice-model',
    labelKey: 'defaultVoiceModel',
    placeholderKey: 'selectAVoiceModel',
  },
  {
    field: 'defaultMusicModel',
    id: 'org-default-music-model',
    labelKey: 'defaultMusicModel',
    placeholderKey: 'selectAMusicModel',
  },
] as const;

export default function OrganizationGenerationDefaultsMediaSection({
  models,
  values,
  mixedFields,
  onChange,
}: MediaSectionProps) {
  const translate = useTranslations(
    'pages.organizationSettings.generationDefaults',
  );
  const translateMultiOrg = useTranslations('common.settings.multiOrg');
  const { getSavedLabel } = useDefaultModelChoices();

  return (
    <SettingsSection
      variant="subsection"
      description={translate('theseAreTheOrganizationLevel')}
      title={translate('media')}
    >
      {MEDIA_ROWS.map(({ field, id, labelKey, placeholderKey }) => {
        const isMixed = Boolean(mixedFields?.has(field));
        const scope = {
          field,
          models: models[field],
          options: models[field].map(({ key, label }) => ({
            label,
            value: key,
          })),
        };

        return (
          <SettingsRow
            key={field}
            badge={
              isMixed ? <MixedBadge testId={`mixed-badge-${field}`} /> : null
            }
            htmlFor={id}
            label={translate(labelKey)}
          >
            <Select
              onValueChange={(value) =>
                onChange(field, value === 'none' ? '' : value)
              }
              value={isMixed ? '' : values[field] || 'none'}
            >
              <SelectTrigger id={id} className="w-full">
                <SelectValue
                  placeholder={
                    isMixed
                      ? translateMultiOrg('mixed')
                      : translate(placeholderKey)
                  }
                >
                  {isMixed ? undefined : getSavedLabel(scope, values[field])}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">
                  {translate('useSystemDefault')}
                </SelectItem>
                <DefaultModelSelectItems {...scope} savedKey={values[field]} />
              </SelectContent>
            </Select>
          </SettingsRow>
        );
      })}
    </SettingsSection>
  );
}
