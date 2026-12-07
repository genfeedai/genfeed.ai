'use client';

import { isRailAppId, resolveHomeAppId } from '@genfeedai/contracts/constants';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import { useTranslations } from 'next-intl';
import { useRailPreferencesContext } from '@/components/shell/rail-preferences.provider';
import { useAvailableRailApps } from '@/components/shell/use-available-rail-apps';

const DEFAULT_HOME_VALUE = 'default';

/**
 * Settings → Personal: the app this member lands on after signing in. It
 * draws from the same list the rail does, so it never offers an app the
 * member cannot open. Default is Agent.
 */
export default function SettingsHomeAppCard() {
  const translate = useTranslations('common.settings.profile.homeApp');
  const translateRail = useTranslations('common.appRail');
  const { apps, isReady } = useAvailableRailApps();
  const { homeAppId, isLoaded, setHomeAppId } = useRailPreferencesContext();

  const defaultAppId = resolveHomeAppId({
    availableAppIds: apps.map((app) => app.id),
  });
  const defaultApp = apps.find((app) => app.id === defaultAppId);
  const selectedValue =
    homeAppId && isRailAppId(homeAppId) && apps.some((a) => a.id === homeAppId)
      ? homeAppId
      : DEFAULT_HOME_VALUE;
  // The list is incomplete until the member's installs and organization
  // settings load, so a saved app can look unavailable for a moment.

  return (
    <SettingsRow htmlFor="personal-home-app" label={translate('label')}>
      <Select
        disabled={!isLoaded || !isReady}
        onValueChange={(value) =>
          setHomeAppId(value === DEFAULT_HOME_VALUE ? null : value)
        }
        value={selectedValue}
      >
        <SelectTrigger
          aria-label={translate('fieldAriaLabel')}
          className="w-full"
          data-testid="personal-home-app-trigger"
          id="personal-home-app"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_HOME_VALUE}>
            {translateRail('homeDefault', {
              app: defaultApp ? translateRail(defaultApp.label) : '',
            })}
          </SelectItem>
          {apps.map((app) => (
            <SelectItem key={app.id} value={app.id}>
              {translateRail(app.label)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}
