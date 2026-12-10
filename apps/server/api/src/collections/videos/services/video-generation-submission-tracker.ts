import type { VideoGenerationContext } from '@api/collections/videos/services/video-generation.types';
import { isKnownVideoDispatchFailure } from '@api/collections/videos/services/video-generation-dispatch-error.util';
import { HiggsFieldProviderError } from '@api/services/integrations/higgsfield/errors/higgsfield-provider.error';
import { isCinemaStudioModel } from '@api/services/integrations/higgsfield/helpers/higgsfield.catalog';

export type SubmissionAttemptOutcome = {
  error?: unknown;
  started: boolean;
};

export class VideoGenerationSubmissionTracker {
  private readonly submissionStarted = new WeakMap<
    VideoGenerationContext,
    Set<string>
  >();
  private readonly submissionAttempts = new WeakMap<
    VideoGenerationContext,
    Map<string, SubmissionAttemptOutcome[]>
  >();

  beginSubmission(
    context: VideoGenerationContext,
    ids: readonly string[],
  ): void {
    const started = this.submissionStarted.get(context) ?? new Set<string>();
    for (const id of ids) started.add(id);
    this.submissionStarted.set(context, started);
  }

  recordAttempt(
    context: VideoGenerationContext,
    ids: readonly string[],
    attempt: SubmissionAttemptOutcome,
  ): void {
    const byId =
      this.submissionAttempts.get(context) ??
      new Map<string, SubmissionAttemptOutcome[]>();
    for (const id of ids) {
      const list = byId.get(id) ?? [];
      list.push(attempt);
      byId.set(id, list);
    }
    this.submissionAttempts.set(context, byId);
  }

  hasUnresolvedStartedAttempt(
    context: VideoGenerationContext,
    ingredientId: string,
    fallbackError: unknown,
  ): boolean {
    const attempts = this.submissionAttempts.get(context)?.get(ingredientId);
    if (attempts && attempts.length > 0) {
      const startedAttempts = attempts.filter((attempt) => attempt.started);
      if (startedAttempts.length === 0) return false;
      return startedAttempts.some(
        (attempt) => !isKnownVideoDispatchFailure(attempt.error),
      );
    }
    return Boolean(
      this.submissionStarted.get(context)?.has(ingredientId) &&
        !isKnownVideoDispatchFailure(fallbackError),
    );
  }

  hasUncertainCinemaSubmission(
    context: VideoGenerationContext,
    ingredientIds: readonly string[],
    error: unknown,
  ): boolean {
    const isRejected =
      error instanceof HiggsFieldProviderError &&
      error.statusCode !== undefined &&
      [400, 401, 403, 404, 422, 429].includes(error.statusCode);
    return (
      isCinemaStudioModel(context.model) &&
      !isRejected &&
      ingredientIds.some((id) => this.submissionStarted.get(context)?.has(id))
    );
  }

  hasStarted(context: VideoGenerationContext): boolean {
    return Boolean(this.submissionStarted.get(context)?.size);
  }
}
