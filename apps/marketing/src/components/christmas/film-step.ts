/**
 * The questionnaire's step lives in the address as `?step=n`, counted from 1,
 * so the phone's Back button goes to the previous question and a reload stays
 * on the same one. Each step is its own history entry, which also gives
 * PostHog a page view per step.
 */
const PARAM = 'step';
/** Marks an entry that Continue pushed, so Back can return through history. */
const PUSHED = 'filmStepPushed';

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Re-renders on Back and Forward, and on the page's own step changes. */
export function subscribeFilmStep(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

/** The step in the address, from 0, or null when it names none. */
export function readFilmStep(): number | null {
  const value = Number(
    new URLSearchParams(window.location.search).get(PARAM) ?? Number.NaN,
  );
  return Number.isInteger(value) && value >= 1 ? value - 1 : null;
}

function stepUrl(step: number): string {
  const url = new URL(window.location.href);
  url.searchParams.set(PARAM, String(step + 1));
  return url.toString();
}

/**
 * A fresh state object, never `history.state` itself: Next.js copies its own
 * router state onto it, so its router keeps track of the new address.
 */
export function pushFilmStep(step: number): void {
  // The address can name a step the buyer is not on: none at all, or one past
  // a question a reload emptied. It is corrected here, so Back returns to the
  // question the buyer actually left.
  if (readFilmStep() !== step - 1)
    window.history.replaceState({}, '', stepUrl(step - 1));
  window.history.pushState({ [PUSHED]: true }, '', stepUrl(step));
  notify();
}

export function replaceFilmStep(step: number): void {
  window.history.replaceState({}, '', stepUrl(step));
  notify();
}

/**
 * The page's Back button: through history when Continue led here, so the
 * phone's Forward still works; otherwise, after a reload on a later step, a
 * shared link or an address past the first open question, it rewrites the
 * address instead of leaving the page.
 */
export function backFilmStep(step: number): void {
  if (readFilmStep() === step && window.history.state?.[PUSHED] === true) {
    window.history.back();
    return;
  }
  replaceFilmStep(step - 1);
}

/** The address without its step, as the landing page's ad tags see it. */
export function withoutFilmStep(location: Location): URL {
  const url = new URL(location.href);
  url.searchParams.delete(PARAM);
  return url;
}
