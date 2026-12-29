'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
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
  /** `row`: side by side, for the foot of a full-width sidebar. */
  orientation?: 'column' | 'row';
}

interface RailAccountAvatarProps {
  admin?: AccountAdminLink;
  isOnboarding?: boolean;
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
 * Bottom of the app rail, Codex-style: Settings and the signed-in avatar. The
 * Apps page is linked from the More menu's header. The avatar opens the account
 * menu. During onboarding every link shows but stays off; only the avatar menu
 * (Sign out) works. In a `row` the account comes first, with its name.
 */
export default function RailAccount({
  admin,
  isOnboarding = false,
  orientation = 'column',
}: RailAccountProps = {}) {
  const isRow = orientation === 'row';
  const side = isRow ? 'top' : 'right';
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
      orientation={orientation}
      start={
        isRow ? (
          <RailAccountAvatar
            admin={admin}
            isOnboarding={isOnboarding}
            showName
            side={side}
          />
        ) : undefined
      }
      end={
        isRow ? null : (
          <RailAccountAvatar isOnboarding={isOnboarding} side={side} />
        )
      }
    />
  );
}
