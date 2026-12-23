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
import {
  APP_RAIL_REGISTRY,
  isAppRailItemEnabled,
} from '@/components/shell/app-rail/app-rail.registry';
import AppSidebarFrame from '@/components/shell/app-sidebar/AppSidebarFrame';
import AppSidebarMore from '@/components/shell/app-sidebar/AppSidebarMore';
import NewThreadButton from '@/components/workspace-shell/NewThreadButton';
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

/** Apps with a row of their own; Calendar is the publishing app. */
const SHOWN_APP_IDS: readonly string[] = [
  'agent',
  'analytics',
  'library',
  'publishing',
];

/** The rest of the app, with the platform's default switches. */
const LOCKED_APPS = APP_RAIL_REGISTRY.filter(
  (app) => !SHOWN_APP_IDS.includes(app.id) && isAppRailItemEnabled(app, {}),
);

/** The app's own sidebar, with sample pages and the ways into an account. */
export default function SignedOutSidebar({
  isDesktop,
  onNavigate,
  section,
  signInHref,
  signUpHref,
}: SignedOutSidebarProps) {
  const t = useTranslations('common.signedOutStart');
  const translateRail = useTranslations('common.appRail');
  const translateThreads = useTranslations('common.agentThreads');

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
      more={
        <AppSidebarMore
          pages={LOCKED_APPS.map((app) => {
            const label = translateRail(app.label);
            return {
              description: translateRail(app.description),
              group: app.group,
              href: signInHref,
              icon: app.icon,
              id: app.id,
              isKept: false,
              label,
              lockedLabel: t('locked', { page: label }),
              onOpen: onNavigate,
            };
          })}
        />
      }
      pages={SAMPLE_PAGES.map(({ icon, id }) => ({
        href: `${APP_ROUTES.LOGIN_START}?section=${id}`,
        icon,
        id,
        isActive: section === id,
        label: t(id),
        onOpen: onNavigate,
      }))}
    >
      <div className="flex h-10 shrink-0 items-center px-2">
        <h2 className="min-w-0 flex-1 truncate px-2 text-xs font-medium text-muted-foreground">
          {translateThreads('title')}
        </h2>
        <NewThreadButton
          href={APP_ROUTES.LOGIN_START}
          isActive={section === 'new'}
          onOpen={onNavigate}
        />
      </div>
      <p className="px-4 text-sm text-muted-foreground">{t('threadsEmpty')}</p>
    </AppSidebarFrame>
  );
}
