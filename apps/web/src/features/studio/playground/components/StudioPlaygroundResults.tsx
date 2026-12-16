'use client';
import Masonry from '@ui/display/masonry/Masonry';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import {
  memo,
  type ReactElement,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import StudioPlaygroundCard from '@/features/studio/playground/components/StudioPlaygroundCard';
import type { StudioPlaygroundJob } from '@/features/studio/playground/types';
import { groupStudioPlaygroundJobsByRun } from '@/features/studio/playground/utils/studio-playground-recipe';
import type {
  StudioPlaygroundAssetActions,
  StudioPlaygroundResultsProps,
} from '@/features/studio/props/studio-playground.props';

const ResultCard = memo(StudioPlaygroundCard);

// Selection and the inspector change handlers. Only action availability and
// progress affect the rendered card. Invoke the latest committed handlers.
function useCardActions(actions: StudioPlaygroundAssetActions) {
  const latest = useRef(actions);
  useLayoutEffect(() => {
    latest.current = actions;
  }, [actions]);
  const { transformActions, failedRecovery } = actions;
  const isRecovering = failedRecovery?.isRecovering;
  const retriedIds = failedRecovery?.retriedIds;
  const canCancel = Boolean(actions.onCancelGeneration);
  return useMemo<StudioPlaygroundAssetActions>(
    () => ({
      transformActions,
      failedRecovery: retriedIds
        ? {
            retriedIds,
            isRecovering: Boolean(isRecovering),
            onRetryFailedIngredient: (asset) =>
              latest.current.failedRecovery?.onRetryFailedIngredient(asset),
            onReviewFailedIngredient: async (asset) =>
              latest.current.failedRecovery?.onReviewFailedIngredient(asset),
          }
        : undefined,
      onCancelGeneration: canCancel
        ? (job) => latest.current.onCancelGeneration?.(job)
        : undefined,
      onReviewUpdated: (asset) => {
        const current = latest.current;
        if (current.onReviewUpdated) current.onReviewUpdated(asset);
        else current.onRefresh();
      },
      onClickIngredient: (asset) => latest.current.onClickIngredient(asset),
      onConvertToVideo: (asset) => latest.current.onConvertToVideo(asset),
      onCopyPrompt: (asset) => latest.current.onCopyPrompt(asset),
      onCreateVariation: (asset) => latest.current.onCreateVariation(asset),
      onDeleteIngredient: (asset) => latest.current.onDeleteIngredient(asset),
      onMarkArchived: (asset) => latest.current.onMarkArchived(asset),
      onMarkRejected: (asset) => latest.current.onMarkRejected(asset),
      onMarkValidated: (asset) => latest.current.onMarkValidated(asset),
      onOpenInEditor: (asset) => latest.current.onOpenInEditor(asset),
      onPublishIngredient: (asset) => latest.current.onPublishIngredient(asset),
      onRemoveGeneration: (asset) => latest.current.onRemoveGeneration(asset),
      onSeeDetails: (asset) => latest.current.onSeeDetails(asset),
      onToggleFavorite: (asset) => latest.current.onToggleFavorite(asset),
      onUseAsVideoReference: (asset) =>
        latest.current.onUseAsVideoReference(asset),
      onRefresh: () => latest.current.onRefresh(),
      onResize: (asset, format) => latest.current.onResize(asset, format),
    }),
    [transformActions, isRecovering, retriedIds, canCancel],
  );
}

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

export function StudioPlaygroundResultsSkeleton(): ReactElement {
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
  const cardActions = useCardActions(assetActions);
  const callbacks = useRef({ onSelect, onReprompt, onUseAsReference });
  useLayoutEffect(() => {
    callbacks.current = { onSelect, onReprompt, onUseAsReference };
  }, [onSelect, onReprompt, onUseAsReference]);
  const handlers = useMemo(
    () => ({
      onSelect: (job: StudioPlaygroundJob) => callbacks.current.onSelect(job),
      onReprompt: (job: StudioPlaygroundJob) =>
        callbacks.current.onReprompt(job),
      onUseAsReference: (job: StudioPlaygroundJob) =>
        callbacks.current.onUseAsReference?.(job),
    }),
    [],
  );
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
      <ResultCard
        assetActions={cardActions}
        isSelected={selectedJobId === job.id}
        job={job}
        key={job.id}
        isUseAsReferenceEnabled={isUseAsReferenceEnabled?.(job)}
        onReprompt={handlers.onReprompt}
        onSelect={handlers.onSelect}
        onUseAsReference={
          onUseAsReference ? handlers.onUseAsReference : undefined
        }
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
          <StudioPlaygroundResultsSkeleton />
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
