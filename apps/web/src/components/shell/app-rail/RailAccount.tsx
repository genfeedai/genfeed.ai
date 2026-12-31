'use client';

import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthUser } from '@genfeedai/hooks/auth/use-auth-user/use-auth-user';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import UserDropdown from '@/components/menus/user-dropdown/UserDropdown';
import { useSidebarClose } from '@/components/shell/app-sidebar/sidebar-close.context';
import AccountCredits from '@/components/topbars/credits-bar/AccountCredits';
import { useSettingsModal } from '@/features/settings/modal/use-settings-modal';
import type { AccountAdminLink } from '@/props/ui/app-sidebar.props';
import RailAccountFrame from './RailAccountFrame';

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
}

interface RailAccountAvatarProps {
  admin?: AccountAdminLink;
  isOnboarding?: boolean;
  side: 'bottom' | 'right';
}

/**
 * The signed-in avatar and its account menu (credits, Sign out). The rail shows
 * it at the bottom; the onboarding shows it in its top bar on a phone, where
 * the rail is hidden.
 */
export function RailAccountAvatar({
  admin,
  isOnboarding = false,
  side,
}: RailAccountAvatarProps) {
  const { isSignedIn } = useAuthIdentity();
  const { user } = useAuthUser();
  if (!user || !isSignedIn) return null;

  return (
    <div className="flex size-8 items-center justify-center">
      <UserDropdown
        admin={admin}
        credits={<AccountCredits />}
        imageUrl={user.imageUrl}
        isOnboarding={isOnboarding}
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
 * Bottom of the app rail, Codex-style: Settings and the signed-in avatar. The
 * Apps page is linked from the More menu's header. The avatar opens the account
 * menu. During onboarding every link shows but stays off; only the avatar menu
 * (Sign out) works.
 */
export default function RailAccount({
  admin,
  isOnboarding = false,
}: RailAccountProps = {}) {
  const { orgSlug } = useOrgUrl();
  const settings = useSettingsModal();
  const closeSidebar = useSidebarClose();

  return (
    <RailAccountFrame
      isDisabled={isOnboarding}
      isSettingsOpen={settings.pageId !== null}
      onOpenSettings={() => {
        settings.open(orgSlug ? 'organization/general' : 'personal/personal');
        closeSidebar?.();
      }}
      end={
        <RailAccountAvatar
          admin={admin}
          isOnboarding={isOnboarding}
          side="right"
        />
      }
    />
  );
}
