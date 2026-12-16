const GENERATED_IMAGE_POLL_INTERVAL_MS = 250;
const GENERATED_IMAGE_MAX_WAIT_MS = 3000;

/** Retries `fetchImage` until the generated image exists or the wait runs out. */
export async function waitForGeneratedImage(
  fetchImage: () => Promise<string | null>,
): Promise<string | null> {
  const deadline = Date.now() + GENERATED_IMAGE_MAX_WAIT_MS;

  while (true) {
    const dataUrl = await fetchImage();
    if (dataUrl) {
      return dataUrl;
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return null;
    }

    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.min(GENERATED_IMAGE_POLL_INTERVAL_MS, remainingMs),
      ),
    );
  }
}
