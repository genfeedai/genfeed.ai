import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';

export type ReplicateSubmission = {
  input: Record<string, unknown>;
  isCompletionWebhookEnabled: boolean;
  model: string;
  predictionId: string;
};

/**
 * Replicate at its own boundary: submissions are accepted, stay in flight until
 * their first poll answers, and can be throttled or made to fail. Nothing
 * leaves the process.
 */
export function createReplicateServiceMock() {
  const inFlight = new Map<string, string>();
  const failures = new Map<string, string>();
  const state = {
    /** Returns the provider's failure text for a submission that must fail. */
    failWith: (_submission: ReplicateSubmission): string | null => null,
    /** The most predictions of each model that were in flight at once. */
    peakInFlight: {} as Record<string, number>,
    polled: [] as string[],
    submissions: [] as ReplicateSubmission[],
    /** Thrown, in order, by the next submissions. */
    submitErrors: [] as Error[],
  };

  const runModel: ReplicateService['runModel'] = async (
    model,
    input,
    _apiKeyOverride,
    _continuationId,
    onProviderSubmissionStarted,
    isCompletionWebhookEnabled = true,
  ) => {
    const error = state.submitErrors.shift();
    if (error) throw error;
    await onProviderSubmissionStarted?.();
    const submission = {
      input: input as Record<string, unknown>,
      isCompletionWebhookEnabled,
      model,
      predictionId: `pred-${crypto.randomUUID()}`,
    };
    state.submissions.push(submission);
    const failure = state.failWith(submission);
    if (failure) failures.set(submission.predictionId, failure);
    inFlight.set(submission.predictionId, model);
    const current = [...inFlight.values()].filter((other) => other === model);
    state.peakInFlight[model] = Math.max(
      state.peakInFlight[model] ?? 0,
      current.length,
    );
    return submission.predictionId;
  };

  const service = {
    cancelPrediction: async (id: string) => {
      inFlight.delete(id);
    },
    generateTextToImage: async (
      model: string,
      input: Record<string, unknown>,
      apiKeyOverride?: string,
      onStarted?: () => Promise<void> | void,
      isCompletionWebhookEnabled = true,
    ) =>
      runModel(
        model,
        input,
        apiKeyOverride,
        undefined,
        onStarted,
        isCompletionWebhookEnabled,
      ),
    generateTextToVideo: async (
      model: string,
      input: Record<string, unknown>,
      apiKeyOverride?: string,
      onStarted?: () => Promise<void> | void,
      isCompletionWebhookEnabled = true,
    ) =>
      runModel(
        model,
        input,
        apiKeyOverride,
        undefined,
        onStarted,
        isCompletionWebhookEnabled,
      ),
    getPrediction: async (id: string) => {
      state.polled.push(id);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight.delete(id);
      const failure = failures.get(id);
      return failure
        ? { error: failure, id, status: 'failed' }
        : {
            id,
            output: [`https://media.test/${id}`],
            status: 'succeeded',
          };
    },
    runModel,
  } as unknown as ReplicateService;

  return {
    reset() {
      inFlight.clear();
      failures.clear();
      state.failWith = () => null;
      state.peakInFlight = {};
      state.polled = [];
      state.submissions = [];
      state.submitErrors = [];
    },
    service,
    state,
  };
}
