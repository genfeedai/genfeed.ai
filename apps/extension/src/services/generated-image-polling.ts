import type { ExtensionWorkspaceSnapshot } from '@genfeedai/contracts/interfaces';
import { assertWorkspace } from '~services/workspace.service';

const GENERATED_IMAGE_POLL_INTERVAL_MS = 250;
const GENERATED_IMAGE_MAX_WAIT_MS = 3000;

/**
 * Retries `fetchImage` until the generated image exists or the wait runs out.
 * The image belongs to `workspace`, so a workspace change ends the wait with
 * `null` instead of counting as "not ready yet".
 */
export async function waitForGeneratedImage(
  workspace: ExtensionWorkspaceSnapshot,
  fetchImage: () => Promise<string | null>,
): Promise<string | null> {
  const deadline = Date.now() + GENERATED_IMAGE_MAX_WAIT_MS;

  while (true) {
    let dataUrl: string | null;
    try {
      assertWorkspace(workspace);
      dataUrl = await fetchImage();
      assertWorkspace(workspace);
    } catch {
      return null;
    }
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
