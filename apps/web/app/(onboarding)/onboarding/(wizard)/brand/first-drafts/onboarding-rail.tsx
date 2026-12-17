'use client';

import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { AccessStateProvider } from '@providers/access-state/access-state.provider';
import { useTranslations } from 'next-intl';
import { AppRail } from '@/components/shell/app-rail/AppRail';
import RailAccount, {
  RailAccountAvatar,
} from '@/components/shell/app-rail/RailAccount';
import { useAvailableRailApps } from '@/components/shell/use-available-rail-apps';

/**
 * The app's own rail during onboarding, under the top bar like the app's: the
 * apps the workspace will have, and the account at the bottom. Every app and bottom
 * link is off until onboarding is done; hovering an app says so. Only the
 * avatar menu works, which is where the member signs out.
 */
export default function OnboardingRail() {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const { brandSlug, orgSlug } = useOrgUrl();
  const { moduleAccess, modulePreferences, releaseVisibility } =
    useAvailableRailApps();

  if (!orgSlug) return null;

  return (
    <aside
      aria-label={t('railLabel')}
      className="hidden w-12 shrink-0 flex-col pb-2 md:flex"
      data-testid="onboarding-rail"
    >
      <AppRail
        brandSlug={brandSlug || undefined}
        // Onboarding runs inside the Agent focus thread, so Agent is active
        // on the rail while every other app stays locked until setup finishes.
        currentPath={`/${orgSlug}/~/agent`}
        footer={
          // The rail items read the access state (which apps the workspace has).
          <AccessStateProvider>
            <RailAccount isOnboarding />
          </AccessStateProvider>
        }
        installedAppIds={[]}
        isOnboarding
        moduleAccess={moduleAccess}
        modulePreferences={modulePreferences}
        orgSlug={orgSlug}
        releaseVisibility={releaseVisibility}
        surface="desktop"
      />
    </aside>
  );
}

/**
 * The account menu (Sign out) in the onboarding's top bar on a phone,
 * where the rail is hidden.
 */
export function OnboardingAccountMenu() {
  return (
    <AccessStateProvider>
      <RailAccountAvatar isOnboarding side="bottom" />
    </AccessStateProvider>
  );
}
