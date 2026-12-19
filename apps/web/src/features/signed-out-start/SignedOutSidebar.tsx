'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { SidebarHighlightGroup } from '@ui/primitives/sidebar-active-highlight';
import TopbarLogo from '@ui/topbars/logo/TopbarLogo';
import {
  CalendarDays,
  ChartPie,
  Download,
  LibraryBig,
  type LucideIcon,
  MessagesSquare,
  SquarePen,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import MenuItem from '@/components/menus/item/MenuItem';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import type {
  SignedOutSection,
  SignedOutSidebarProps,
} from './props/signed-out-start.props';

const NAV_ITEMS = [
  { icon: SquarePen, labelKey: 'newThread', section: 'new' },
  { icon: LibraryBig, labelKey: 'library', section: 'library' },
  { icon: CalendarDays, labelKey: 'calendar', section: 'calendar' },
  { icon: ChartPie, labelKey: 'analytics', section: 'analytics' },
  { icon: MessagesSquare, labelKey: 'threads', section: 'threads' },
] as const satisfies readonly {
  icon: LucideIcon;
  labelKey: string;
  section: SignedOutSection;
}[];

/** A left column on desktop; on a phone, a top bar over a scrolling row. */
export default function SignedOutSidebar({
  isDesktop,
  onSelect,
  section,
  signInHref,
  signUpHref,
}: SignedOutSidebarProps) {
  const t = useTranslations('common.signedOutStart');

  return (
    <aside className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2 md:w-60 md:flex-col md:flex-nowrap md:items-stretch md:border-r md:border-b-0 md:py-3">
      <TopbarLogo logoHref={APP_ROUTES.LOGIN_START} />
      <nav
        aria-label={t('navLabel')}
        className="order-last basis-full overflow-x-auto md:order-none md:basis-auto"
      >
        <SidebarHighlightGroup>
          <ul className="flex gap-px md:flex-col [&>li]:shrink-0">
            {NAV_ITEMS.map(({ icon, labelKey, section: itemSection }) => (
              <MenuItem
                key={itemSection}
                isActive={section === itemSection}
                label={t(labelKey)}
                onClick={() => onSelect(itemSection)}
                outline={icon}
                variant="icon"
              />
            ))}
          </ul>
        </SidebarHighlightGroup>
      </nav>
      <div className="ml-auto flex items-center gap-2 md:mt-auto md:ml-0 md:flex-col md:items-stretch">
        {isDesktop ? null : (
          <>
            <Button
              asChild
              className="hidden md:inline-flex"
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              <a
                href={DESKTOP_DOWNLOAD_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                <Download aria-hidden="true" className="size-4" />
                {t('getMacApp')}
              </a>
            </Button>
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <Link href={signUpHref}>{t('createAccount')}</Link>
            </Button>
          </>
        )}
        <Button
          asChild
          size={ButtonSize.SM}
          variant={ButtonVariant.DEFAULT}
          withWrapper={false}
        >
          <Link href={signInHref}>{t('signIn')}</Link>
        </Button>
      </div>
    </aside>
  );
}
