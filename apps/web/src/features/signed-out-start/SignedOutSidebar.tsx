'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { AgentThreadOwnerFilter } from '@genfeedai/contracts/enums';
import type { AppRailItemConfig } from '@genfeedai/contracts/interfaces/ui/app-rail.interface';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import SidebarSearchTrigger from '@/components/menus/sidebar-search-trigger/SidebarSearchTrigger';
import UserDropdown from '@/components/menus/user-dropdown/UserDropdown';
import {
  APP_RAIL_REGISTRY,
  isAppRailItemEnabled,
} from '@/components/shell/app-rail/app-rail.registry';
import RailAccountFrame from '@/components/shell/app-rail/RailAccountFrame';
import AppSidebarFrame from '@/components/shell/app-sidebar/AppSidebarFrame';
import AppSidebarMore from '@/components/shell/app-sidebar/AppSidebarMore';
import AssistantIcon from '@/components/shell/app-sidebar/AssistantIcon';
import AgentThreadsPanelView from '@/components/workspace-shell/AgentThreadsPanelView';
import {
  isSignedOutExampleSection,
  SIGNED_OUT_EXAMPLE_SECTIONS,
} from './examples/signed-out-example-sections';
import type { SignedOutExampleSection } from './props/signed-out-examples.props';
import type { SignedOutSidebarProps } from './props/signed-out-start.props';
import { useSignedOutAccount } from './signed-out-account.context';

const AGENT_APP_ID = 'agent';
const CALENDAR_APP_ID = 'publishing';
/** The pages a new account starts with, in the signed-in order. */
const SHOWN_APP_IDS: readonly SignedOutExampleSection[] = [
  'library',
  CALENDAR_APP_ID,
  'analytics',
];

const SHOWN_APPS = SHOWN_APP_IDS.flatMap((id) =>
  APP_RAIL_REGISTRY.filter((app) => app.id === id).map((app) => ({
    app,
    href: SIGNED_OUT_EXAMPLE_SECTIONS[id].href,
  })),
);

/** The rest of the app, with the platform's default switches. */
const MORE_APPS = APP_RAIL_REGISTRY.filter(
  (app) =>
    app.id !== AGENT_APP_ID &&
    !isSignedOutExampleSection(app.id) &&
    isAppRailItemEnabled(app, {}),
);

/** The app's own sidebar with no threads in it. Its pages show examples. */
export default function SignedOutSidebar({
  header,
  isCollapsed,
  isNewThreadOpen,
  onClose,
  onNewThread,
}: SignedOutSidebarProps) {
  const t = useTranslations('common.signedOutStart');
  const translate = useTranslations('common.appSidebar');
  const translateRail = useTranslations('common.appRail');
  const translateSidebar = useTranslations('common.sidebar');
  const { onSignIn, signInHref, signUpHref } = useSignedOutAccount();
  const pathname = usePathname();
  const [ownerFilter, setOwnerFilter] = useState(AgentThreadOwnerFilter.ALL);

  const toPage = (app: AppRailItemConfig) => ({
    href: signInHref,
    icon: app.icon,
    id: app.id,
    label:
      app.id === CALENDAR_APP_ID
        ? translate('calendar')
        : translateRail(app.label),
  });

  return (
    <AppSidebarFrame
      footer={
        <RailAccountFrame
          onOpenSettings={onSignIn}
          end={
            <div className="flex size-8 items-center justify-center">
              <UserDropdown
                side="right"
                signedOut={{ signInHref, signUpHref }}
                userName={translateRail('account')}
              />
            </div>
          }
        />
      }
      header={header}
      isMenuClosed={isCollapsed}
      label={translate('navigation')}
      more={
        <AppSidebarMore
          pages={MORE_APPS.map((app) => {
            const page = toPage(app);
            return {
              ...page,
              isKept: false,
              lockedLabel: t('locked', { page: page.label }),
            };
          })}
        />
      }
      pages={[
        {
          href: signInHref,
          icon: AssistantIcon,
          id: 'assistant',
          label: translate('assistant'),
        },
        ...SHOWN_APPS.map(({ app, href }) => ({
          ...toPage(app),
          href,
          isActive: pathname === href,
        })),
      ]}
      search={
        onClose ? (
          <SidebarSearchTrigger label={translateSidebar('search')} />
        ) : undefined
      }
    >
      <AgentThreadsPanelView
        getThreadHref={() => signInHref}
        isNewThreadOpen={isNewThreadOpen}
        newThreadHref={APP_ROUTES.LOGIN_START}
        onNewThread={() => {
          onNewThread();
          onClose?.();
        }}
        onOwnerFilterChange={setOwnerFilter}
        ownerFilter={ownerFilter}
        threads={[]}
      />
    </AppSidebarFrame>
  );
}
