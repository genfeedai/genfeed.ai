'use client';

// biome-ignore assist/source/organizeImports: React and external packages precede package imports and path aliases.
import Loading from '@ui/loading/default/Loading';
import { useCallback, useState } from 'react';
import { useTheme } from 'next-themes';
import { useTranslations } from 'next-intl';
import { AgentThreadMode } from '@genfeedai/contracts';
import {
  type AppLocale,
  DEFAULT_LOCALE,
  DEFAULT_THEME,
  getSelectableLocales,
  isThemePreference,
  LOCALE_LABELS,
  THEME_PREFERENCES,
} from '@genfeedai/contracts/constants';
import type { ISetting } from '@genfeedai/contracts/interfaces';
import { PERSONAL_SETTINGS_ANCHOR } from '@/config/personal-settings-anchor';
import { useCurrentUser } from '@contexts/user/user-context/user-context';
import { useAppLocale } from '@app-i18n/app-locale';
import { useAuthUser } from '@hooks/auth/use-auth-user/use-auth-user';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { User } from '@models/auth/user.model';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { UsersService } from '@services/organization/users.service';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsChatAppsCard from './settings-chat-apps-card';
import SettingsDefaultModelsCard from './settings-default-models-card';
import SettingsHomeAppCard from './settings-home-app-card';
import SettingsMcpApprovalCard from './settings-mcp-approval-card';
import SettingsProfileNameField from './settings-profile-name-field';

type ExtendedSettingPatch = Partial<ISetting>;

// Baked in at module load, matching ServiceWorkerRegistrar. The pseudo-locale is
// a QA instrument, not a language — a customer who lands on accented, padded
// English reasonably reports it as a bug.
const SELECTABLE_LOCALES = getSelectableLocales(
  process.env.NODE_ENV !== 'production',
);

function isAgentThreadMode(value: string): value is AgentThreadMode {
  return (Object.values(AgentThreadMode) as string[]).includes(value);
}

export default function SettingsProfilePage() {
  const translate = useTranslations('common');
  const { user, isLoaded } = useAuthUser();
  const { currentUser, mutateUser } = useCurrentUser();
  const { setTheme, theme } = useTheme();
  const { locale: activeLocale, setLocale } = useAppLocale();
  const notifications = NotificationsService.getInstance();

  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );

  const [isSaving, setIsSaving] = useState(false);

  const patchSettings = useCallback(
    async (patch: ExtendedSettingPatch) => {
      if (!currentUser) {
        return false;
      }

      setIsSaving(true);
      try {
        const service = await getUsersService();
        await service.patchMeSettings(patch);
        mutateUser(
          new User({
            ...currentUser,
            settings: { ...currentUser.settings, ...patch },
          }),
        );
        return true;
      } catch (error) {
        logger.error('Failed to update settings', error);
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [currentUser, mutateUser, getUsersService],
  );

  const handleThemeChange = useCallback(
    async (value: string) => {
      if (!isThemePreference(value)) {
        return;
      }

      const storedTheme = currentUser?.settings?.theme;
      const previousTheme = isThemePreference(theme)
        ? theme
        : isThemePreference(storedTheme)
          ? storedTheme
          : DEFAULT_THEME;

      setTheme(value);

      if (!(await patchSettings({ theme: value }))) {
        setTheme(previousTheme);
        notifications.error('Failed to save your appearance preference.');
      }
    },
    [
      currentUser?.settings?.theme,
      notifications,
      patchSettings,
      setTheme,
      theme,
    ],
  );

  const handleLocaleChange = useCallback(
    async (value: string) => {
      if (!SELECTABLE_LOCALES.includes(value as AppLocale)) {
        return;
      }

      const previousLocale = activeLocale;
      setLocale(value as AppLocale);

      if (await patchSettings({ locale: value as AppLocale })) {
        notifications.success(translate('settings.profile.language.saved'));
      } else {
        setLocale(previousLocale);
        notifications.error(translate('settings.profile.language.saveError'));
      }
    },
    [activeLocale, notifications, patchSettings, setLocale, translate],
  );

  if (!isLoaded) {
    return <Loading className="min-h-form" layout="block" tone="primary" />;
  }

  const agentMode = currentUser?.settings?.agentMode ?? AgentThreadMode.MANUAL;
  // A language that is not selectable here (the pseudo-locale in a production
  // build) would leave the trigger blank, so the picker shows the default and
  // offers the way back out.
  const locale = SELECTABLE_LOCALES.includes(activeLocale)
    ? activeLocale
    : DEFAULT_LOCALE;
  const storedTheme = currentUser?.settings?.theme;
  const selectedTheme = isThemePreference(theme)
    ? theme
    : isThemePreference(storedTheme)
      ? storedTheme
      : DEFAULT_THEME;
  return (
    <div className="flex flex-col gap-10">
      <SettingsSection title={translate('settings.profile.sections.profile')}>
        <SettingsRow
          htmlFor="personal-name"
          label={translate('settings.profile.fields.name')}
        >
          <SettingsProfileNameField
            key={user?.fullName ?? ''}
            id="personal-name"
            name={user?.fullName ?? ''}
          />
        </SettingsRow>
        <SettingsRow label={translate('settings.profile.fields.email')}>
          <span className="text-sm">
            {user?.primaryEmailAddress?.emailAddress ||
              translate('settings.profile.fields.notSet')}
          </span>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title={translate('settings.profile.sections.preferences')}
      >
        <SettingsRow
          htmlFor="personal-locale"
          id={PERSONAL_SETTINGS_ANCHOR.LANGUAGE}
          label={translate('settings.profile.language.label')}
        >
          <Select
            disabled={isSaving}
            onValueChange={handleLocaleChange}
            value={locale}
          >
            <SelectTrigger
              aria-label={translate('settings.profile.language.label')}
              id="personal-locale"
              className="w-full"
              data-testid="personal-locale-trigger"
            >
              <SelectValue
                placeholder={translate('settings.profile.language.placeholder')}
              />
            </SelectTrigger>
            <SelectContent>
              {SELECTABLE_LOCALES.map((selectableLocale) => (
                <SelectItem key={selectableLocale} value={selectableLocale}>
                  {LOCALE_LABELS[selectableLocale]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>

        <SettingsRow
          htmlFor="personal-appearance"
          id={PERSONAL_SETTINGS_ANCHOR.APPEARANCE}
          label={translate('settings.profile.appearance.label')}
        >
          <Select
            disabled={isSaving}
            onValueChange={handleThemeChange}
            value={selectedTheme}
          >
            <SelectTrigger
              aria-label={translate('settings.profile.appearanceAriaLabel')}
              id="personal-appearance"
              className="w-full"
              data-testid="personal-appearance-trigger"
            >
              <SelectValue
                placeholder={translate(
                  'settings.profile.appearance.placeholder',
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {THEME_PREFERENCES.map((preference) => (
                <SelectItem key={preference} value={preference}>
                  {translate(`settings.profile.theme.${preference}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>

        <SettingsHomeAppCard />
      </SettingsSection>

      <SettingsDefaultModelsCard
        isSaving={isSaving}
        onChange={(patch) => {
          void patchSettings(patch).then((isSaved) => {
            if (!isSaved) {
              notifications.error(
                translate('settings.profile.defaultModels.saveError'),
              );
            }
          });
        }}
        settings={currentUser?.settings}
      />

      <SettingsSection title={translate('settings.profile.sections.agent')}>
        <SettingsRow
          description={translate(`settings.profile.agentModeHelp.${agentMode}`)}
          htmlFor="personal-agent-mode"
          label={translate('settings.profile.agentMode.label')}
        >
          <Select
            disabled={isSaving}
            onValueChange={(value) => {
              if (isAgentThreadMode(value)) {
                patchSettings({ agentMode: value });
              }
            }}
            value={agentMode}
          >
            <SelectTrigger
              aria-label={translate(
                'settings.profile.agentMode.fieldAriaLabel',
              )}
              id="personal-agent-mode"
              className="w-full"
              data-testid="personal-agent-mode-trigger"
            >
              <SelectValue
                placeholder={translate(
                  'settings.profile.agentMode.placeholder',
                )}
              />
            </SelectTrigger>
            <SelectContent>
              {Object.values(AgentThreadMode).map((mode) => (
                <SelectItem key={mode} value={mode}>
                  {translate(`settings.profile.agentModeOption.${mode}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>

        <SettingsMcpApprovalCard
          isRequired={currentUser?.settings?.isMcpApprovalRequired === true}
          isSaving={isSaving}
          onChange={(isRequired) => {
            void patchSettings({ isMcpApprovalRequired: isRequired }).then(
              (isSaved) => {
                if (!isSaved) {
                  notifications.error(
                    translate('settings.profile.mcpApproval.saveError'),
                  );
                }
              },
            );
          }}
        />
      </SettingsSection>

      <SettingsChatAppsCard />
    </div>
  );
}
