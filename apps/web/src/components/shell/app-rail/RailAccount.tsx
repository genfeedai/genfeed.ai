'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthUser } from '@genfeedai/hooks/auth/use-auth-user/use-auth-user';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Plug } from 'lucide-react';
import { useTranslations } from 'next-intl';
import UserDropdown from '@/components/menus/user-dropdown/UserDropdown';
import { useSidebarClose } from '@/components/shell/app-sidebar/sidebar-close.context';
import AccountCredits from '@/components/topbars/credits-bar/AccountCredits';
import { useConnectorsModal } from '@/features/connectors/modal/use-connectors-modal';
import { useSettingsModal } from '@/features/settings/modal/use-settings-modal';
import type { AccountAdminLink } from '@/props/ui/app-sidebar.props';
import RailAccountFrame, { RailLink } from './RailAccountFrame';

function resolveDisplayName(
  fullName: string | null | undefined,
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  emailAddress: string,
): string {
  const trimmedFull = fullName?.trim();
  if (trimmedFull) {
    return trimmedFull;
  }

  const composed = [firstName?.trim(), lastName?.trim()]
    .filter(Boolean)
    .join(' ');
  if (composed) {
    return composed;
  }

  return emailAddress.split('@')[0] || 'User';
}

interface RailAccountProps {
  /** Admin, in the account menu of the people who have it. */
  admin?: AccountAdminLink;
  isOnboarding?: boolean;
  /** `row`: side by side, for the foot of a full-width sidebar. */
  orientation?: 'column' | 'row';
}

interface RailAccountAvatarProps {
  admin?: AccountAdminLink;
  isOnboarding?: boolean;
  /** Puts Connectors in the account menu. */
  onOpenConnectors?: () => void;
  showName?: boolean;
  side: 'bottom' | 'right' | 'top';
}

/**
 * The signed-in avatar and its account menu (credits, Sign out). The rail shows
 * it at the bottom; the onboarding shows it in its top bar on a phone, where
 * the rail is hidden.
 */
export function RailAccountAvatar({
  admin,
  isOnboarding = false,
  onOpenConnectors,
  showName = false,
  side,
}: RailAccountAvatarProps) {
  const { isSignedIn } = useAuthIdentity();
  const { user } = useAuthUser();
  if (!user || !isSignedIn) return null;

  return (
    <div
      className={cn(
        'flex h-8 items-center',
        showName ? 'min-w-0 flex-1' : 'w-8 justify-center',
      )}
    >
      <UserDropdown
        admin={admin}
        credits={<AccountCredits />}
        imageUrl={user.imageUrl}
        isOnboarding={isOnboarding}
        onOpenConnectors={onOpenConnectors}
        showName={showName}
        side={side}
        userName={resolveDisplayName(
          user.fullName,
          user.firstName,
          user.lastName,
          user.primaryEmailAddress?.emailAddress ?? '',
        )}
      />
    </div>
  );
}

/**
 * Bottom of the app rail, Codex-style: Connectors, Settings and the signed-in
 * avatar. The Apps page is linked from the More menu's header. Connectors is where
 * everything a workspace connects lives (a brand's social accounts, agents, AI
 * providers, API keys, webhooks). The avatar opens
 * the account menu. During onboarding every link shows but stays off; only the
 * avatar menu (Sign out) works. In a `row` the account comes first, with its
 * name, its menu holds Connectors, and only Settings keeps an icon.
 */
export default function RailAccount({
  admin,
  isOnboarding = false,
  orientation = 'column',
}: RailAccountProps = {}) {
  const isRow = orientation === 'row';
  const side = isRow ? 'top' : 'right';
  const translate = useTranslations('common.appRail');
  const { brandSlug, orgSlug } = useOrgUrl();
  const connectors = useConnectorsModal();
  const settings = useSettingsModal();
  const closeSidebar = useSidebarClose();
  // Socials are a brand's own accounts: Connectors opens on them once a brand is
  // in scope, and on Agents at organization scope, where Socials has no section.
  const hasBrandScope = Boolean(brandSlug);
  const openConnectors = () => {
    connectors.open(hasBrandScope ? 'socials' : 'agents');
    closeSidebar?.();
  };

  return (
    <RailAccountFrame
      isDisabled={isOnboarding}
      isSettingsOpen={settings.pageId !== null}
      onOpenSettings={() => {
        settings.open(orgSlug ? 'organization/general' : 'personal/personal');
        closeSidebar?.();
      }}
      orientation={orientation}
      start={
        isRow ? (
          <RailAccountAvatar
            admin={admin}
            isOnboarding={isOnboarding}
            onOpenConnectors={openConnectors}
            showName
            side={side}
          />
        ) : (
          <RailLink
            isDisabled={isOnboarding}
            icon={Plug}
            isActive={connectors.section !== null}
            label={translate('connectors')}
            onClick={openConnectors}
            testId="app-rail-connectors"
          />
        )
      }
      end={
        isRow ? null : (
          <RailAccountAvatar isOnboarding={isOnboarding} side={side} />
        )
      }
    />
  );
}
