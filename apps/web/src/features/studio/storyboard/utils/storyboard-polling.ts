import type { StoryboardRun } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';

/** How often a board with a generating still asks the server to record finished stills. */
export const STILL_RECONCILE_MS = 4_000;
/** Shot videos take a minute or more each. */
export const SHOT_RENDER_RECONCILE_MS = 8_000;
/** Asset bible images take seconds to a minute. */
export const ASSET_RECONCILE_MS = 5_000;
/** Presenter renders take minutes; the narration draft takes seconds. */
export const PRESENTER_RECONCILE_MS = 8_000;
/** Cutaway stills are not marked on the plan; stop asking after this long. */
export const CUTAWAY_STILL_WAIT_MS = 10 * 60_000;

function isDocumentHidden(): boolean {
  return (
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );
}

export function startGuardedPollInterval(
  intervalMs: number,
  run: (signal: AbortSignal) => Promise<void>,
): () => void {
  const controller = new AbortController();
  let isInFlight = false;
  const timer = setInterval(() => {
    if (controller.signal.aborted || isInFlight || isDocumentHidden()) {
      return;
    }
    isInFlight = true;
    void run(controller.signal)
      .catch(() => undefined)
      .finally(() => {
        isInFlight = false;
      });
  }, intervalMs);

  return () => {
    controller.abort();
    clearInterval(timer);
  };
}

export function startGuardedPollTimeout(
  intervalMs: number,
  run: (signal: AbortSignal) => Promise<void>,
): () => void {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isInFlight = false;
  const poll = () => {
    timer = setTimeout(() => {
      if (controller.signal.aborted) return;
      if (isInFlight || isDocumentHidden()) {
        poll();
        return;
      }
      isInFlight = true;
      void run(controller.signal)
        .catch(() => undefined)
        .finally(() => {
          isInFlight = false;
          if (!controller.signal.aborted) poll();
        });
    }, intervalMs);
  };
  poll();

  return () => {
    controller.abort();
    if (timer) clearTimeout(timer);
  };
}

export function hasLiveChunks(run: StoryboardRun | null): boolean {
  return [run?.config.aRoll, run?.config.animatic].some((track) =>
    track?.chunks.some(
      (chunk) => chunk.state === 'pending' || chunk.state === 'submitted',
    ),
  );
}
