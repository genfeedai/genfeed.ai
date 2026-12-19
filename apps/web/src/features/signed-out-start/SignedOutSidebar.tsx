'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import {
  CalendarDays,
  ChartPie,
  Download,
  LibraryBig,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import AppSidebarFrame from '@/components/shell/app-sidebar/AppSidebarFrame';
import { DESKTOP_DOWNLOAD_URL } from '@/lib/navigation/desktop-links';
import type {
  SignedOutSampleSection,
  SignedOutSidebarProps,
} from './props/signed-out-start.props';
import SignedOutAccountLinks from './SignedOutAccountLinks';

const SAMPLE_PAGES = [
  { icon: LibraryBig, id: 'library' },
  { icon: CalendarDays, id: 'calendar' },
  { icon: ChartPie, id: 'analytics' },
] as const satisfies readonly {
  icon: LucideIcon;
  id: SignedOutSampleSection;
}[];

/** The app's own sidebar, with sample pages and the ways into an account. */
export default function SignedOutSidebar({
  isDesktop,
  onNavigate,
  section,
  signInHref,
  signUpHref,
}: SignedOutSidebarProps) {
  const t = useTranslations('common.signedOutStart');

  return (
    <AppSidebarFrame
      footer={
        <div className="flex flex-col gap-2">
          {isDesktop ? null : (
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
          )}
          <SignedOutAccountLinks
            isDesktop={isDesktop}
            signInHref={signInHref}
            signUpHref={signUpHref}
          />
        </div>
      }
      label={t('navLabel')}
      newThread={{
        href: APP_ROUTES.LOGIN_START,
        isActive: section === 'new',
        label: t('newThread'),
        onOpen: onNavigate,
      }}
      pages={SAMPLE_PAGES.map(({ icon, id }) => ({
        href: `${APP_ROUTES.LOGIN_START}?section=${id}`,
        icon,
        id,
        isActive: section === id,
        label: t(id),
        onOpen: onNavigate,
      }))}
    >
      <p className="px-4 py-3 text-sm text-muted-foreground">
        {t('threadsEmpty')}
      </p>
    </AppSidebarFrame>
  );
}
