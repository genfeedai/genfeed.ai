'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthUser } from '@genfeedai/hooks/auth/use-auth-user/use-auth-user';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@ui/primitives/tooltip';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { type LucideIcon, Plug, Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import UserDropdown from '@/components/menus/user-dropdown/UserDropdown';
import { useSidebarClose } from '@/components/shell/app-sidebar/sidebar-close.context';
import { useConnectorsModal } from '@/features/connectors/modal/use-connectors-modal';
import { useSettingsModal } from '@/features/settings/modal/use-settings-modal';
import type {
  AccountAdminLink,
  SignedOutAccount,
} from '@/props/ui/app-sidebar.props';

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
  /** Nobody is signed in: the row leads to an account instead. */
  signedOut?: SignedOutAccount;
}

interface RailAccountAvatarProps {
  admin?: AccountAdminLink;
  isOnboarding?: boolean;
  /** Puts Connectors in the account menu. */
  onOpenConnectors?: () => void;
  showName?: boolean;
  side: 'bottom' | 'right' | 'top';
}

interface RailLinkProps {
  icon: LucideIcon;
  isActive?: boolean;
  /** Onboarding: the link shows but does nothing until onboarding is done. */
  isDisabled?: boolean;
  label: string;
  onClick?: () => void;
  testId: string;
  tooltipSide?: 'right' | 'top';
}

/** One icon button in the rail's bottom group, with its label as the tooltip. */
function RailLink({
  icon: Icon,
  isActive = false,
  isDisabled = false,
  label,
  onClick,
  testId,
  tooltipSide = 'right',
}: RailLinkProps) {
  const className = cn(
    'inline-flex size-8 shrink-0 items-center justify-center rounded-lg',
    'hover:bg-foreground/5 hover:text-foreground',
    SHELL_CHROME_FOCUS_CLASS,
    isActive ? 'bg-foreground/5 text-foreground' : 'text-foreground/50',
    // Onboarding: the link shows but does nothing until onboarding is done.
    isDisabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
  );
  const icon = <Icon aria-hidden="true" className="size-4" />;
  const translate = useTranslations('common.appRail');

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ariaLabel={label}
          aria-disabled={isDisabled || undefined}
          aria-pressed={isDisabled ? undefined : isActive}
          className={className}
          data-testid={testId}
          onClick={isDisabled ? undefined : onClick}
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} sideOffset={10}>
        {isDisabled ? translate('onboardingLockedLink', { label }) : label}
      </TooltipContent>
    </Tooltip>
  );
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
  signedOut,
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
    <div
      className={cn(
        'flex items-center gap-1',
        isRow ? 'justify-end' : 'flex-col',
      )}
      data-testid="app-rail-account"
    >
      {signedOut ? (
        <div className="flex h-8 min-w-0 flex-1 items-center">
          <UserDropdown
            showName
            side={side}
            signedOut={signedOut}
            userName={translate('account')}
          />
        </div>
      ) : isRow ? (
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
          tooltipSide={side}
        />
      )}
      <RailLink
        isDisabled={isOnboarding}
        icon={Settings}
        isActive={settings.pageId !== null}
        label={translate('settings')}
        onClick={() => {
          if (signedOut) {
            signedOut.onSignIn();
            return;
          }
          settings.open(orgSlug ? 'organization/general' : 'personal/personal');
          closeSidebar?.();
        }}
        testId="app-rail-settings"
        tooltipSide={side}
      />
      {isRow ? null : (
        <RailAccountAvatar isOnboarding={isOnboarding} side={side} />
      )}
    </div>
  );
}
