'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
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
import {
  CircleQuestionMark,
  type LucideIcon,
  Plug,
  Puzzle,
  Settings,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import UserDropdown from '@/components/menus/user-dropdown/UserDropdown';
import { useHasAppsBeyondDashboard } from '@/components/shell/use-available-rail-apps';
import { useConnectorsModal } from '@/features/connectors/modal/use-connectors-modal';

const SETTINGS_PATH_PATTERN = /\/settings(?:\/|$)/;
/** `/:org/~/apps` and `/:org/:brand/apps`, the page that lists every app. */
const APPS_PATH_PATTERN = /^\/[^/]+\/[^/]+\/apps(?:\/|$)/;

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
  isOnboarding?: boolean;
}

interface RailAccountAvatarProps {
  side: 'bottom' | 'right';
}

interface RailLinkProps {
  /** A page to go to. Without it the icon is a button and `onClick` runs. */
  href?: string;
  icon: LucideIcon;
  isActive?: boolean;
  /** Onboarding: the link shows but does nothing until onboarding is done. */
  isDisabled?: boolean;
  label: string;
  onClick?: () => void;
  testId: string;
}

/** One icon link in the rail's bottom group, with its label as the tooltip. */
function RailLink({
  href,
  icon: Icon,
  isActive = false,
  isDisabled = false,
  label,
  onClick,
  testId,
}: RailLinkProps) {
  const className = cn(
    'inline-flex size-8 shrink-0 items-center justify-center rounded-lg transition-[background-color,color] duration-150',
    'hover:bg-foreground/5 hover:text-foreground',
    SHELL_CHROME_FOCUS_CLASS,
    isActive ? 'bg-foreground/5 text-foreground' : 'text-foreground/50',
  );
  const icon = <Icon aria-hidden="true" className="size-4" />;
  const translate = useTranslations('common.appRail');

  if (isDisabled) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            ariaLabel={label}
            aria-disabled="true"
            className={cn(
              className,
              'cursor-not-allowed opacity-50 hover:bg-transparent',
            )}
            data-testid={testId}
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
          >
            {icon}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={10}>
          {translate('onboardingLockedLink', { label })}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Link
            aria-current={isActive ? 'page' : undefined}
            aria-label={label}
            className={className}
            data-testid={testId}
            href={href}
          >
            {icon}
          </Link>
        ) : (
          <Button
            ariaLabel={label}
            aria-pressed={isActive}
            className={className}
            data-testid={testId}
            onClick={onClick}
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
          >
            {icon}
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={10}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The signed-in avatar and its account menu (credits, Sign out). The rail shows
 * it at the bottom; the onboarding shows it in its top bar on a phone, where
 * the rail is hidden.
 */
export function RailAccountAvatar({ side }: RailAccountAvatarProps) {
  const { isSignedIn } = useAuthIdentity();
  const { user } = useAuthUser();
  if (!user || !isSignedIn) return null;

  return (
    <div className="flex size-8 items-center justify-center">
      <UserDropdown
        imageUrl={user.imageUrl}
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
 * Bottom of the app rail, Codex-style: Apps, Connectors, Settings, Help and
 * the signed-in avatar. Apps is the page that lists every app the organization
 * has, shown once there is any beyond the dashboard. Connectors is where
 * everything a workspace connects lives (a brand's social accounts, agents, AI
 * providers, API keys, webhooks). The avatar opens
 * the account menu. During onboarding every link shows but stays off; only the
 * avatar menu (Sign out) works.
 */
export default function RailAccount({
  isOnboarding = false,
}: RailAccountProps = {}) {
  const translate = useTranslations('common.appRail');
  const pathname = usePathname();
  const { brandSlug, orgHref, orgSlug } = useOrgUrl();
  const hasAppsBeyondDashboard = useHasAppsBeyondDashboard();
  const isAppsActive = APPS_PATH_PATTERN.test(pathname ?? '');
  const connectors = useConnectorsModal();
  // Socials are a brand's own accounts: Connectors opens on them once a brand is
  // in scope, and on Agents at organization scope, where Socials has no section.
  const hasBrandScope = Boolean(brandSlug);
  const isSettingsActive = SETTINGS_PATH_PATTERN.test(pathname ?? '');

  return (
    <div
      className="flex flex-col items-center gap-1"
      data-testid="app-rail-account"
    >
      {orgSlug && hasAppsBeyondDashboard ? (
        <RailLink
          isDisabled={isOnboarding}
          href={orgHref(APP_ROUTES.APPS.ROOT)}
          icon={Puzzle}
          isActive={isAppsActive}
          label={translate('apps')}
          testId="app-rail-apps"
        />
      ) : null}
      <RailLink
        isDisabled={isOnboarding}
        icon={Plug}
        isActive={connectors.section !== null}
        label={translate('connectors')}
        onClick={() => connectors.open(hasBrandScope ? 'socials' : 'agents')}
        testId="app-rail-connectors"
      />
      {orgSlug ? (
        <RailLink
          isDisabled={isOnboarding}
          href={orgHref(APP_ROUTES.SETTINGS.GENERAL)}
          icon={Settings}
          isActive={isSettingsActive}
          label={translate('settings')}
          testId="app-rail-settings"
        />
      ) : null}
      <RailLink
        isDisabled={isOnboarding}
        href={APP_ROUTES.SETTINGS.HELP}
        icon={CircleQuestionMark}
        label={translate('help')}
        testId="app-rail-help"
      />
      <RailAccountAvatar side="right" />
    </div>
  );
}
