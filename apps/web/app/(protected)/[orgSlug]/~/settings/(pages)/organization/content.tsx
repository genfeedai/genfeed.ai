'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  type AppLocale,
  DEFAULT_LOCALE,
  getSelectableLocales,
  LOCALE_LABELS,
} from '@genfeedai/contracts/constants';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import Spinner from '@ui/primitives/spinner';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import OrganizationGenerationDefaultsCard from './organization-generation-defaults-card';
import OrganizationIdentityCard from './organization-identity-card';
import OrganizationIdentityDefaultsCard from './organization-identity-defaults-card';
import OrganizationPromptEnhancementCard from './organization-prompt-enhancement-card';
import OrganizationPublishingCapsCard from './organization-publishing-caps-card';

// The pseudo-locale is a QA instrument, not a language — offering it to an
// entire organization would put every member on accented, padded English.
const SELECTABLE_LOCALES = getSelectableLocales(
  process.env.NODE_ENV !== 'production',
);

export default function SettingsOrganizationPage() {
  const translate = useTranslations('common.settings.organizationLanguage');
  const { organizationId, isReady } = useBrand();
  const { settings, updateSettings } = useOrganization();
  const [isSaving, setIsSaving] = useState(false);

  // A stored locale that is not selectable here (the pseudo-locale in a
  // production build) would leave the trigger blank, so the picker shows the
  // default and offers the way back out.
  const storedDefaultLocale = settings?.defaultLocale ?? DEFAULT_LOCALE;
  const defaultLocale = SELECTABLE_LOCALES.includes(storedDefaultLocale)
    ? storedDefaultLocale
    : DEFAULT_LOCALE;

  const handleDefaultLocaleChange = useCallback(
    async (value: string) => {
      setIsSaving(true);
      try {
        await updateSettings('defaultLocale', value as AppLocale);
      } finally {
        setIsSaving(false);
      }
    },
    [updateSettings],
  );

  if (!isReady) {
    return (
      <div className="flex items-center justify-center min-h-form">
        <Spinner className="size-8 text-primary" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      <OrganizationIdentityCard organizationId={organizationId} />

      <SettingsSection title={translate('title')}>
        <SettingsRow htmlFor="org-default-locale" label={translate('label')}>
          <Select
            disabled={isSaving}
            onValueChange={handleDefaultLocaleChange}
            value={defaultLocale}
          >
            <SelectTrigger
              id="org-default-locale"
              className="w-full"
              data-testid="org-default-locale-trigger"
            >
              <SelectValue placeholder={translate('placeholder')} />
            </SelectTrigger>
            <SelectContent>
              {SELECTABLE_LOCALES.map((locale) => (
                <SelectItem key={locale} value={locale}>
                  {LOCALE_LABELS[locale]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsSection>

      <OrganizationIdentityDefaultsCard />
      <OrganizationGenerationDefaultsCard />
      <OrganizationPromptEnhancementCard />
      <OrganizationPublishingCapsCard />
    </div>
  );
}
