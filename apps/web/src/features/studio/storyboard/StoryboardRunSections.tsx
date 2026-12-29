'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { formatThreadTime } from '@ui/lists/thread-list/group-by-recency';
import {
  ThreadListRecencySections,
  ThreadListRow,
  ThreadListSection,
  ThreadListSubtitle,
  useLocalDayClock,
} from '@ui/lists/thread-list/ThreadList';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, type ReactElement } from 'react';
import type { StoryboardListRun } from '@/features/studio/props/storyboard.props';
import type { UseStoryboardRunsResult } from '@/features/studio/storyboard/hooks/use-storyboard-runs';
import { isStoryboardRunNeedingAttention } from '@/features/studio/storyboard/utils/storyboard-run-summary';

/** Storyboard runs as rows that open the run: what needs you first, then by date. */
export default function StoryboardRunSections({
  error,
  hasMore,
  isLoading,
  loadMore,
  runs,
}: Omit<UseStoryboardRunsResult, 'refresh'>): ReactElement {
  const translate = useTranslations('pages.studioStoryboard.runs');
  const locale = useLocale();
  const { href } = useOrgUrl();
  const now = useLocalDayClock();
  const needsAttention = runs.filter(isStoryboardRunNeedingAttention);
  const otherRuns = runs.filter((run) => !isStoryboardRunNeedingAttention(run));
  const isFirstLoadFailed = Boolean(error) && runs.length === 0;

  function row(run: StoryboardListRun, now: Date): ReactElement {
    return (
      <ThreadListRow
        data-testid="storyboard-run-row"
        href={href(
          `${APP_ROUTES.STUDIO.STORYBOARD}/${encodeURIComponent(run.id)}`,
        )}
        status={isStoryboardRunNeedingAttention(run) ? 'attention' : 'idle'}
        statusLabel={
          isStoryboardRunNeedingAttention(run)
            ? translate('needsYou')
            : undefined
        }
        subtitle={
          <ThreadListSubtitle
            parts={[
              translate(
                `sourceKinds.${'sourceLabel' in run ? run.sourceLabel : run.sourceKind}`,
              ),
              'phase' in run
                ? translate(`phases.${run.phase}`)
                : translate.has?.(`states.${run.state}`)
                  ? translate(`states.${run.state}`)
                  : run.state.replaceAll('_', ' '),
              translate('shotCount', { count: run.shotCount }),
              run.runtimeSeconds === null
                ? null
                : translate('runtime', { seconds: run.runtimeSeconds }),
            ]}
          />
        }
        time={formatThreadTime(run.updatedAt, locale, now)}
        title={run.title}
      />
    );
  }

  return (
    <>
      {isFirstLoadFailed ? (
        <div role="alert">
          <EmptyState
            surface="card"
            title={error ?? undefined}
            action={{ label: translate('retryLoad'), onClick: loadMore }}
          />
        </div>
      ) : error ? (
        <InlineMessage tone="error">{error}</InlineMessage>
      ) : null}
      <ThreadListSection
        data-testid="storyboard-needs-you"
        itemCount={needsAttention.length}
        title={translate('needsYou')}
      >
        {needsAttention.map((run) => (
          <Fragment key={run.id}>{row(run, now)}</Fragment>
        ))}
      </ThreadListSection>
      <ThreadListRecencySections
        getDate={(run) => run.updatedAt}
        getKey={(run) => run.id}
        items={otherRuns}
        renderRow={row}
      />
      {(hasMore || error) && !isFirstLoadFailed ? (
        <Button isDisabled={isLoading} onClick={loadMore}>
          {translate(error ? 'retryLoad' : 'more')}
        </Button>
      ) : null}
    </>
  );
}
