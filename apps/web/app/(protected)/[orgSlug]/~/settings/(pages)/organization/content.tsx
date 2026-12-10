'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  type AppLocale,
  DEFAULT_LOCALE,
  getSelectableLocales,
  LOCALE_LABELS,
} from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { OrganizationsService } from '@services/organization/organizations.service';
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
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import MixedBadge from '@/features/settings/modal/MixedBadge';
import { resolveMultiOrgField } from '@/features/settings/modal/multi-org-settings.util';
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

function normalizeSelectableLocale(stored?: AppLocale | null): AppLocale {
  const candidate = stored ?? DEFAULT_LOCALE;
  return SELECTABLE_LOCALES.includes(candidate) ? candidate : DEFAULT_LOCALE;
}

export default function SettingsOrganizationPage() {
  const translate = useTranslations('common.settings.organizationLanguage');
  const translateMultiOrg = useTranslations('common.settings.multiOrg');
  const { organizationId, isReady } = useBrand();
  const { settings, updateSettings } = useOrganization();
  const modalScope = useOptionalModalOrganizationScope();
  const isAllOrganizations = Boolean(modalScope?.isAllOrganizations);
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );
  const [isSaving, setIsSaving] = useState(false);

  const localeField = isAllOrganizations
    ? resolveMultiOrgField(modalScope?.fulfilledSettings ?? [], (entry) =>
        normalizeSelectableLocale(entry.defaultLocale),
      )
    : null;
  const isLocaleMixed = localeField?.kind === 'mixed';

  // A stored locale that is not selectable here (the pseudo-locale in a
  // production build) would leave the trigger blank, so the picker shows the
  // default and offers the way back out.
  const defaultLocale = isAllOrganizations
    ? localeField?.kind === 'uniform'
      ? localeField.value
      : ''
    : normalizeSelectableLocale(settings?.defaultLocale);

  const handleDefaultLocaleChange = useCallback(
    async (value: string) => {
      if (isAllOrganizations && modalScope) {
        setIsSaving(true);
        try {
          await modalScope.confirmMultiOrgWrite({
            execute: async (organization) => {
              const service = await getOrganizationsService();
              return service.patchSettings(organization.id, {
                defaultLocale: value as AppLocale,
              });
            },
          });
        } finally {
          setIsSaving(false);
        }
        return;
      }

      setIsSaving(true);
      try {
        await updateSettings('defaultLocale', value as AppLocale);
      } finally {
        setIsSaving(false);
      }
    },
    [getOrganizationsService, isAllOrganizations, modalScope, updateSettings],
  );

  if (!isReady || (isAllOrganizations && modalScope?.isLoadingAllSettings)) {
    return (
      <div className="flex items-center justify-center min-h-form">
        <Spinner className="size-8 text-primary" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      {isAllOrganizations && modalScope ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="multi-org-scope-summary"
        >
          {translateMultiOrg('scopeSummary', {
            count: modalScope.organizations.length,
          })}
        </p>
      ) : (
        <OrganizationIdentityCard organizationId={organizationId} />
      )}

      <SettingsSection title={translate('title')}>
        <SettingsRow
          badge={
            isLocaleMixed ? (
              <MixedBadge testId="mixed-badge-default-locale" />
            ) : null
          }
          htmlFor="org-default-locale"
          label={translate('label')}
        >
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
              <SelectValue
                placeholder={
                  isLocaleMixed
                    ? translateMultiOrg('mixed')
                    : translate('placeholder')
                }
              />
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

      {isAllOrganizations ? null : <OrganizationIdentityDefaultsCard />}
      <OrganizationGenerationDefaultsCard />
      {isAllOrganizations ? null : <OrganizationPromptEnhancementCard />}
      <OrganizationPublishingCapsCard />
    </div>
  );
}
