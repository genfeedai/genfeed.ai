'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IconComponent } from '@genfeedai/contracts/types/icon';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Avatar } from '@ui/primitives/avatar';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import {
  Building2,
  ChevronsUpDown,
  CircleQuestionMark,
  Download,
  LogOut,
  Plug,
  ShieldCheck,
  Tag,
  User,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import AccountCredits from '@/components/topbars/credits-bar/AccountCredits';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { useIsMacBrowser } from '@/hooks/ui/use-is-mac-browser/use-is-mac-browser';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import type { AccountAdminLink } from '@/props/ui/app-sidebar.props';

interface DropdownItem {
  label: string;
  href: string;
  icon: IconComponent;
}

interface UserDropdownProps {
  /** Shown to the people who have Admin. */
  admin?: AccountAdminLink;
  userName: string;
  imageUrl?: string | null;
  /**
   * Onboarding runs outside the protected shell: no routed organization, no
   * wallet and no pages to open yet, so the menu is only the way to sign out.
   */
  isOnboarding?: boolean;
  /** Opens Connectors. Leave out where Connectors has a button of its own. */
  onOpenConnectors?: () => void;
  settingsScope?: 'all' | 'user';
  /** Shows the name beside the avatar, for a full-width sidebar. */
  showName?: boolean;
  side?: 'top' | 'bottom' | 'right';
}

export default function UserDropdown({
  admin,
  imageUrl,
  isOnboarding = false,
  onOpenConnectors,
  settingsScope = 'all',
  showName = false,
  side = 'top',
  userName,
}: UserDropdownProps) {
  const { orgHref } = useOrgUrl();
  const translate = useTranslations('common.appRail');
  const translateStart = useTranslations('common.signedOutStart');
  const isDesktopClient = useIsDesktopClient();
  const offersMacApp = useIsMacBrowser() && !isDesktopClient && !isOnboarding;
  // Cross-scope switcher for the scope-specific Settings sidebar: each entry
  // enters a settings scope, whose sidebar then shows only that scope's pages
  // (see buildSettingsMenuItems). Help is part of the personal scope. See #1231.
  const allDropdownItems: DropdownItem[] = [
    { href: APP_ROUTES.SETTINGS.PERSONAL, icon: User, label: 'Personal' },
    {
      href: orgHref(APP_ROUTES.SETTINGS.GENERAL),
      icon: Building2,
      label: 'Organization',
    },
    {
      href: orgHref(APP_ROUTES.SETTINGS.BRANDS),
      icon: Tag,
      label: 'Brands',
    },
    {
      href: APP_ROUTES.SETTINGS.HELP,
      icon: CircleQuestionMark,
      label: 'Help',
    },
  ];
  const dropdownItems = isOnboarding
    ? []
    : settingsScope === 'user'
      ? allDropdownItems.filter((item) =>
          ['Personal', 'Help'].includes(item.label),
        )
      : allDropdownItems;

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
          textTransform="none"
          className={cn(
            'cursor-pointer',
            showName
              ? 'flex h-8 w-full min-w-0 items-center gap-2 rounded px-1 text-left hover:bg-foreground/5'
              : 'shrink-0 rounded-full transition-opacity hover:opacity-90',
            SHELL_CHROME_FOCUS_CLASS,
          )}
          ariaLabel={
            showName ? `${userName}, Open account menu` : 'Open account menu'
          }
        >
          <Avatar alt={userName} name={userName} size="md" src={imageUrl} />
          {showName ? (
            <>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground/90">
                {userName}
              </span>
              <ChevronsUpDown
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            </>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={showName ? 'start' : 'end'}
        className="w-64"
        side={side}
        sideOffset={side === 'right' ? 12 : 4}
      >
        {isOnboarding ? null : <AccountCredits />}
        {dropdownItems.map((item) => (
          <DropdownMenuItem key={item.href} asChild>
            <Link href={item.href} className="cursor-pointer">
              <item.icon className="size-4" />
              {item.label}
            </Link>
          </DropdownMenuItem>
        ))}
        {onOpenConnectors && !isOnboarding ? (
          <DropdownMenuItem onSelect={onOpenConnectors}>
            <Plug className="size-4" />
            {translate('connectors')}
          </DropdownMenuItem>
        ) : null}
        {offersMacApp ? (
          <DropdownMenuItem asChild>
            <a
              className="cursor-pointer"
              href={DESKTOP_DOWNLOAD_URL}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Download className="size-4" />
              {translateStart('getMacApp')}
            </a>
          </DropdownMenuItem>
        ) : null}
        {admin && !isOnboarding ? (
          <DropdownMenuItem asChild>
            <Link
              className="cursor-pointer"
              href={admin.href}
              onClick={admin.onOpen}
            >
              <ShieldCheck className="size-4" />
              {admin.label}
            </Link>
          </DropdownMenuItem>
        ) : null}
        {dropdownItems.length > 0 ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem asChild>
          <Link href={APP_ROUTES.LOGOUT} className="cursor-pointer">
            <LogOut className="size-4" />
            Sign out
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
