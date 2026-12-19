'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import { Button } from '@ui/primitives/button';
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
        className="order-last flex basis-full gap-1 overflow-x-auto md:order-none md:basis-auto md:flex-col"
      >
        {NAV_ITEMS.map(({ icon: Icon, labelKey, section: itemSection }) => (
          <Button
            key={itemSection}
            aria-current={section === itemSection ? 'page' : undefined}
            className={cn(
              'shrink-0 justify-start',
              section === itemSection && 'bg-foreground/5',
            )}
            icon={<Icon aria-hidden="true" className="size-4" />}
            onClick={() => onSelect(itemSection)}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            {t(labelKey)}
          </Button>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-2 md:mt-auto md:ml-0 md:flex-col md:items-stretch">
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
