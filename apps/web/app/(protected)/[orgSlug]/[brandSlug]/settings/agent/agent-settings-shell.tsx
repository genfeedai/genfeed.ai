'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  parseSettingsModalPageId,
} from '@genfeedai/contracts/constants';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useSettingsModal } from '@/features/settings/modal/use-settings-modal';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

export default function AgentSettingsShell({
  children,
}: {
  children: ReactNode;
}) {
  const t = useTranslations('pages.brandAgentSettings');
  const { brand, hasBrandId, isLoading } = useBrandDetail();
  const href = useSettingsHref();
  // In the Settings modal every tab shares the app page's path, so the open tab
  // comes from the modal's page id. On the route it comes from the path.
  const { pageId } = useSettingsModal();
  const modalPage = parseSettingsModalPageId(pageId);
  const activeTab = modalPage ? (modalPage.subpage ?? 'defaults') : undefined;
  if (!hasBrandId || isLoading) return <Loading isFullSize={false} />;
  if (!brand)
    return (
      <Container label={t('title')}>
        <EmptyState surface="card" title={t('brandMissing')} />
      </Container>
    );
  return (
    <Container
      label={t('title')}
      fullWidth
      moduleChrome
      headerTabs={{
        activeTab,
        ariaLabel: t('sectionsLabel'),
        tabs: [
          {
            href: href(APP_ROUTES.SETTINGS.AGENT),
            id: 'defaults',
            label: t('defaults'),
            scroll: false,
            matchMode: 'exact',
          },
          {
            href: href(APP_ROUTES.SETTINGS.AGENT_CONTEXT),
            id: 'context',
            label: t('context'),
            scroll: false,
          },
          {
            href: href(APP_ROUTES.SETTINGS.AGENT_LEARNING),
            id: 'learning',
            label: t('learning'),
            scroll: false,
          },
          {
            href: href(APP_ROUTES.SETTINGS.AGENT_RECEIPTS),
            id: 'receipts',
            label: t('receipts'),
            scroll: false,
          },
        ],
      }}
      right={
        <SubbarControls
          secondaryActions={
            <Button
              asChild
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              <Link href={href(APP_ROUTES.SETTINGS.BRAND_KIT_VOICE)}>
                {t('writingVoice')}
              </Link>
            </Button>
          }
        />
      }
    >
      <div className="space-y-5">{children}</div>
    </Container>
  );
}
