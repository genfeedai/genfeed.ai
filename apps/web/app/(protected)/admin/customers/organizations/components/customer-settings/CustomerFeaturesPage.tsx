import { TIMEZONES } from '@helpers/formatting/timezone/timezone.helper';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import SettingsToggleRow from '@ui/settings/SettingsToggleRow';
import { useTranslations } from 'next-intl';
import type { CustomerSettingsPageProps } from '@/features/admin/props/customer-settings.props';
import SavedInputRow from './SavedInputRow';

const FEATURE_KEYS = [
  'isGenerateVideosEnabled',
  'isGenerateImagesEnabled',
  'isGenerateMusicEnabled',
  'isGenerateArticlesEnabled',
  'isAutoEvaluateEnabled',
  'isVoiceControlEnabled',
  'isWatermarkEnabled',
  'isNotificationsEmailEnabled',
  'isNotificationsTelegramEnabled',
  'isNotificationsDiscordEnabled',
] as const;

const WHOLE_NUMBER = /^\d+$/;
const DEFAULT_TIMEZONE = 'UTC';

/**
 * What the customer can use besides its apps, its seats and its timezone. Only
 * settings something acts on have a row here.
 */
export default function CustomerFeaturesPage({
  onChange,
  settings,
}: CustomerSettingsPageProps) {
  const translate = useTranslations('pages.adminOrganizationReleases.features');
  const timezone = settings.timezone || DEFAULT_TIMEZONE;
  // A stored timezone the list does not have stays selectable.
  const timezones = TIMEZONES.some((entry) => entry.value === timezone)
    ? TIMEZONES
    : [{ label: timezone, offset: 0, value: timezone }, ...TIMEZONES];

  return (
    <div className="flex flex-col gap-10">
      <SettingsSection title={translate('title')}>
        <SettingsToggleRow
          description={translate('releasePreviewDescription')}
          isChecked={settings.isReleasePreviewEnabled === true}
          label={translate('isReleasePreviewEnabled')}
          onCheckedChange={(isOn) => {
            void onChange({ isReleasePreviewEnabled: isOn });
          }}
        />
        {FEATURE_KEYS.map((key) => (
          <SettingsToggleRow
            isChecked={settings[key] === true}
            key={key}
            label={translate(key)}
            onCheckedChange={(isOn) => {
              void onChange({ [key]: isOn });
            }}
          />
        ))}
      </SettingsSection>

      <SettingsSection title={translate('organizationTitle')}>
        <SavedInputRow
          id="customer-seats"
          inputMode="numeric"
          label={translate('seats')}
          onSave={(value) => {
            void onChange({ seatsLimit: Number(value) });
          }}
          validate={(value) =>
            WHOLE_NUMBER.test(value) ? null : translate('wholeNumberInvalid')
          }
          value={String(settings.seatsLimit ?? '')}
        />
        <SavedInputRow
          description={translate('brandLimitDescription')}
          id="customer-brands"
          inputMode="numeric"
          label={translate('brandLimit')}
          onSave={(value) => {
            void onChange({ brandsLimit: Number(value) });
          }}
          validate={(value) =>
            WHOLE_NUMBER.test(value) ? null : translate('wholeNumberInvalid')
          }
          value={String(settings.brandsLimit ?? 0)}
        />
        <SettingsRow htmlFor="customer-timezone" label={translate('timezone')}>
          <Select
            onValueChange={(value) => {
              void onChange({ timezone: value });
            }}
            value={timezone}
          >
            <SelectTrigger
              aria-label={translate('timezone')}
              id="customer-timezone"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {timezones.map((entry) => (
                <SelectItem key={entry.value} value={entry.value}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
