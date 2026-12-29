import {
  isYoutubeHiddenFrom,
  isYoutubePlatform,
  namesYoutube,
  withoutHiddenYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import {
  type ContentRunRecord,
  isContentRunRecord,
} from '@api/collections/content-runs/utils/content-run-data.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { ContentRunSerializer } from '@genfeedai/serializers';
import type { Request } from 'express';

function hasYoutubeVariant(variants: unknown): boolean {
  return (
    Array.isArray(variants) &&
    variants.some(
      (variant) =>
        isContentRunRecord(variant) && isYoutubePlatform(variant.platform),
    )
  );
}

/**
 * A run stores the summary of its results, whose totals and winner cover every
 * channel at once. When YouTube is one of them, an outside caller gets the run
 * without the summary, the advice drawn from it and the YouTube drafts.
 */
export function withoutHiddenYoutubeResults<T>(run: T): T {
  if (!isYoutubeHiddenFrom() || !isContentRunRecord(run)) return run;
  const { analyticsSummary, recommendations, ...rest } = run;
  const isYoutubeRun =
    hasYoutubeVariant(run.variants) ||
    namesYoutube([analyticsSummary, recommendations]);
  if (!isYoutubeRun) return run;
  const visible: ContentRunRecord = Array.isArray(run.variants)
    ? {
        ...rest,
        variants: withoutHiddenYoutube(run.variants, (variant) =>
          isContentRunRecord(variant) ? variant.platform : undefined,
        ),
      }
    : rest;
  return visible as T;
}

/** Serializes one run for the caller, without YouTube results they may not see. */
export function serializeVisibleContentRun(req: Request, run: unknown) {
  return serializeSingle(
    req,
    ContentRunSerializer,
    withoutHiddenYoutubeResults(run),
  );
}

/** Serializes a page of runs for the caller, under the same rule. */
export function serializeVisibleContentRuns(
  req: Request,
  page: AggregatePaginateResult<Record<string, unknown>>,
) {
  return serializeCollection(req, ContentRunSerializer, {
    ...page,
    docs: page.docs.map((run) => withoutHiddenYoutubeResults(run)),
  });
}
