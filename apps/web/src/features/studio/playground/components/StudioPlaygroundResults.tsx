'use client';
import Masonry from '@ui/display/masonry/Masonry';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';
import StudioPlaygroundCard from '@/features/studio/playground/components/StudioPlaygroundCard';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import { groupStudioPlaygroundJobsByRun } from '@/features/studio/playground/utils/studio-playground-recipe';
import type { StudioPlaygroundResultsProps } from '@/features/studio/props/studio-playground.props';

const RESULTS_SKELETON_SLOTS = [
  'a',
  'b',
  'c',
  'd',
  'e',
  'f',
  'g',
  'h',
] as const;

function ResultsSkeleton(): ReactElement {
  return (
    <div data-testid="studio-results-skeleton">
      <Masonry>
        {RESULTS_SKELETON_SLOTS.map((slot) => (
          <Skeleton
            className="aspect-[4/5] w-full rounded-card"
            key={slot}
            variant="rounded"
          />
        ))}
      </Masonry>
    </div>
  );
}

/**
 * Everything this brand has generated, newest first — live jobs from the
 * current session merged over the stored library rows so a fresh render never
 * loses the run the operator just kicked off. N outputs from one submit share
 * a run id and render as one group.
 */
export default function StudioPlaygroundResults({
  assetActions,
  isLoading,
  jobs,
  isUseAsReferenceEnabled,
  onReprompt,
  onSelect,
  onUseAsReference,
  previewRevisions,
  selectedJobId,
}: StudioPlaygroundResultsProps): ReactElement {
  const translate = useTranslations('pages.studioPlayground');
  const runs = groupStudioPlaygroundJobsByRun(jobs);
  const jobsByIngredientId = useMemo(
    () =>
      new Map(
        jobs.flatMap((job: StudioPlaygroundJob) =>
          job.ingredientId ? [[job.ingredientId, job] as const] : [],
        ),
      ),
    [jobs],
  );

  function renderCard(job: StudioPlaygroundJob): ReactElement {
    return (
      <StudioPlaygroundCard
        assetActions={assetActions}
        isSelected={selectedJobId === job.id}
        job={job}
        key={job.id}
        isUseAsReferenceEnabled={isUseAsReferenceEnabled?.(job)}
        onReprompt={onReprompt}
        onSelect={onSelect}
        onUseAsReference={onUseAsReference}
        parentJob={
          job.parentId ? jobsByIngredientId.get(job.parentId) : undefined
        }
        previewRevision={previewRevisions?.[job.id]}
      />
    );
  }

  return (
    <div
      className="flex flex-col gap-3"
      data-testid="studio-playground-results"
    >
      {jobs.length === 0 ? (
        isLoading ? (
          <ResultsSkeleton />
        ) : (
          <EmptyState
            title={translate('emptyTitle')}
            description={translate('emptyDescription')}
          />
        )
      ) : (
        <>
          {runs
            .filter((run) => run.jobs.length > 1)
            .map((run) => (
              <span
                className="sr-only"
                data-run-count={run.jobs.length}
                data-testid={`studio-run-${run.id}`}
                key={run.id}
              >
                {translate('runOutputs', { count: run.jobs.length })}
              </span>
            ))}
          <div data-testid="studio-grid">
            <Masonry>{jobs.map(renderCard)}</Masonry>
          </div>
        </>
      )}
    </div>
  );
}
