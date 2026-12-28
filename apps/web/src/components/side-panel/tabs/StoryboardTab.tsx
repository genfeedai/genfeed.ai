'use client';

import { AppPageCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useTranslations } from 'next-intl';
import { useStoryboardRuns } from '@/features/studio/storyboard/hooks/use-storyboard-runs';
import StoryboardRunSections from '@/features/studio/storyboard/StoryboardRunSections';
import SidePanelList from '../SidePanelList';

/** The brand's storyboards; one opens in the Storyboard app. */
export default function StoryboardTab() {
  const translate = useTranslations('common.sidePanel');
  const { href } = useOrgUrl();
  const storyboards = useStoryboardRuns();
  const isEmpty = storyboards.runs.length === 0;

  return (
    <SidePanelList
      emptyTitle={translate('empty.storyboard')}
      isEmpty={isEmpty}
      isError={isEmpty && storyboards.error !== null}
      isLoading={isEmpty && storyboards.isLoading}
      onRetry={storyboards.refresh}
      viewAll={{
        href: href(APP_ROUTES.STUDIO.STORYBOARD),
        label: translate('viewAll.storyboard'),
      }}
    >
      <AppPageCatalogBoundary scope="studio">
        <StoryboardRunSections {...storyboards} />
      </AppPageCatalogBoundary>
    </SidePanelList>
  );
}
