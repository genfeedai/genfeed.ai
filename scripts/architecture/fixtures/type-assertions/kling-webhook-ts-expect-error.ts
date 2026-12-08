declare function handleFailedGeneration(
  externalId: string,
  errorMessage?: string,
): Promise<void>;

declare const taskError: unknown;

// Replays the Kling webhook TS2345 suppression that hid an unknown payload value.
export async function replayKlingWebhookFailure(
  externalId: string,
): Promise<void> {
  const errorMessage = taskError || 'Generation failed';
  await handleFailedGeneration(
    externalId,
    // @ts-expect-error TS2345
    errorMessage,
  );
}
