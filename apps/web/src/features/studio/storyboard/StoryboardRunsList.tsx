'use client';

import type { CreativeAppAgentContext } from '@genfeedai/contracts/interfaces';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import { CREATIVE_PROJECTS_LIST_BODY_CLASS_NAME } from '@ui/layout/agent-output-layout/agent-pane.constant';
import Container from '@ui/layout/container/Container';
import CreativeProjectsEmptyState from '@ui/layout/creative-app-workspace/CreativeProjectsEmptyState';
import { Clapperboard } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo, useState } from 'react';
import { useStoryboardRuns } from '@/features/studio/storyboard/hooks/use-storyboard-runs';
import StoryboardRunSections from '@/features/studio/storyboard/StoryboardRunSections';
import { useCreativeAppAgentContext } from '@/hooks/agent/use-creative-app-agent-context/use-creative-app-agent-context';

/**
 * The right side of the Storyboard workspace while no run is open: every saved
 * storyboard run of the brand. A row opens the run; starting one happens in
 * the prompt on the left.
 */
export default function StoryboardRunsList(): ReactElement {
  const translate = useTranslations('pages.studioStoryboard.runs');
  const [search, setSearch] = useState('');
  const { error, hasMore, isLoading, loadMore, refresh, runs } =
    useStoryboardRuns(search);
  const isSearching = search.trim() !== '';
  // The agent hears about the runs on screen once the list has loaded, so a
  // change request is never matched against a half-known list.
  const creativeApp = useMemo<CreativeAppAgentContext | null>(
    () =>
      isLoading || error
        ? null
        : {
            app: 'storyboard',
            projects: runs.map((run) => ({ id: run.id, title: run.title })),
          },
    [error, isLoading, runs],
  );
  useCreativeAppAgentContext(creativeApp);
  const isEmpty = !isLoading && runs.length === 0 && !error;

  return (
    <Container
      bodyClassName={CREATIVE_PROJECTS_LIST_BODY_CLASS_NAME}
      label={translate('title')}
      leading={
        <SearchField
          ariaLabel={translate('search')}
          onSearch={setSearch}
          placeholder={translate('search')}
          value={search}
        />
      }
      moduleChrome
      refresh={<ButtonRefresh isRefreshing={isLoading} onClick={refresh} />}
      titleVisibility="sr-only"
    >
      <div className="flex flex-col gap-2">
        {isEmpty && isSearching ? (
          <CreativeProjectsEmptyState
            icon={Clapperboard}
            title={translate('emptySearch')}
          />
        ) : null}
        {isEmpty && !isSearching ? (
          <CreativeProjectsEmptyState
            description={translate('emptyDescription')}
            isNoProjects
            icon={Clapperboard}
            title={translate('emptyTitle')}
          />
        ) : null}
        <StoryboardRunSections
          error={error}
          hasMore={hasMore}
          isLoading={isLoading}
          loadMore={loadMore}
          runs={runs}
        />
      </div>
    </Container>
  );
}
