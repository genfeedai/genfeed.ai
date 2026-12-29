'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IconComponent } from '@genfeedai/contracts/types/icon';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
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
  LogIn,
  LogOut,
  ShieldCheck,
  Tag,
  User,
  UserPlus,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { useIsMacBrowser } from '@/hooks/ui/use-is-mac-browser/use-is-mac-browser';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import type {
  AccountAdminLink,
  SignedOutAccount,
} from '@/props/ui/app-sidebar.props';

interface DropdownItem {
  label: string;
  href: string;
  icon: IconComponent;
}

interface UserDropdownProps {
  /** Shown to the people who have Admin. */
  admin?: AccountAdminLink;
  /** The wallet, on top of the menu. Left out where nobody has one. */
  credits?: ReactNode;
  userName: string;
  imageUrl?: string | null;
  /**
   * Onboarding runs outside the protected shell: no routed organization, no
   * wallet and no pages to open yet, so the menu is only the way to sign out.
   */
  isOnboarding?: boolean;
  settingsScope?: 'all' | 'user';
  /** Nobody is signed in: the menu holds the ways into an account. */
  signedOut?: SignedOutAccount;
  /** Shows the name beside the avatar, for a full-width sidebar. */
  showName?: boolean;
  side?: 'top' | 'bottom' | 'right';
}

/**
 * Each entry opens the Settings window on that scope. Only rendered in the open
 * menu: its links read the page's query, and reading that while a page renders
 * ahead of a request would leave the whole menu out of the HTML.
 */
function SettingsItems({ scope }: { scope: 'all' | 'user' }) {
  const settingsHref = useSettingsHref();
  const items: DropdownItem[] = [
    {
      href: settingsHref(APP_ROUTES.SETTINGS.PERSONAL),
      icon: User,
      label: 'Personal',
    },
    ...(scope === 'user'
      ? []
      : [
          {
            href: settingsHref(APP_ROUTES.SETTINGS.GENERAL),
            icon: Building2,
            label: 'Organization',
          },
          {
            href: settingsHref(APP_ROUTES.SETTINGS.BRANDS),
            icon: Tag,
            label: 'Brands',
          },
        ]),
    {
      href: settingsHref(APP_ROUTES.SETTINGS.HELP),
      icon: CircleQuestionMark,
      label: 'Help',
    },
  ];

  return items.map((item) => (
    <DropdownMenuItem key={item.href} asChild>
      <Link href={item.href} className="cursor-pointer">
        <item.icon className="size-4" />
        {item.label}
      </Link>
    </DropdownMenuItem>
  ));
}

export default function UserDropdown({
  admin,
  credits,
  imageUrl,
  isOnboarding = false,
  settingsScope = 'all',
  signedOut,
  showName = false,
  side = 'top',
  userName,
}: UserDropdownProps) {
  const translateStart = useTranslations('common.signedOutStart');
  const isDesktopClient = useIsDesktopClient();
  const isMacBrowser = useIsMacBrowser();
  // Signed out it shows on every device: a visitor may still be looking around
  // on a phone.
  const offersMacApp =
    !isDesktopClient && !isOnboarding && (isMacBrowser || Boolean(signedOut));
  const hasAccountPages = !isOnboarding && !signedOut;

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
          <Avatar
            alt={userName}
            fallback={
              signedOut ? (
                <User aria-hidden="true" className="size-4" />
              ) : undefined
            }
            name={userName}
            size="md"
            src={imageUrl}
          />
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
        {hasAccountPages ? credits : null}
        {signedOut ? (
          <DropdownMenuItem asChild>
            <Link className="cursor-pointer" href={signedOut.signInHref}>
              <LogIn className="size-4" />
              {translateStart('signIn')}
            </Link>
          </DropdownMenuItem>
        ) : null}
        {signedOut?.signUpHref ? (
          <DropdownMenuItem asChild>
            <Link className="cursor-pointer" href={signedOut.signUpHref}>
              <UserPlus className="size-4" />
              {translateStart('createAccount')}
            </Link>
          </DropdownMenuItem>
        ) : null}
        {hasAccountPages ? <SettingsItems scope={settingsScope} /> : null}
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
        {hasAccountPages ? <DropdownMenuSeparator /> : null}
        {signedOut ? null : (
          <DropdownMenuItem asChild>
            <Link href={APP_ROUTES.LOGOUT} className="cursor-pointer">
              <LogOut className="size-4" />
              Sign out
            </Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
