import {
  ANALYTICS_EVENTS,
  captureAnalyticsEvent,
  type OnboardingAnalyticsAction,
  type OnboardingAnalyticsStep,
} from '@/lib/analytics';

const ONCE_PREFIX = 'genfeed.analytics.onboarding_step';

/** The way through the single-step onboarding, first screen to last. */
const STEP_ORDER: readonly OnboardingAnalyticsStep[] = [
  'url',
  'interview',
  'context',
  'trial',
  'working',
  'review',
  'channels',
  'publish',
];

export function captureOnboardingStep(
  step: OnboardingAnalyticsStep,
  action: OnboardingAnalyticsAction,
): void {
  captureAnalyticsEvent(ANALYTICS_EVENTS.ONBOARDING_STEP, { action, step });
}

/**
 * Captures the event the first time in this browser session, so Back and the
 * return from Stripe Checkout count nobody twice. The scope only keys the
 * session storage; it is never on the event.
 */
export function captureOnboardingStepOnce(
  step: OnboardingAnalyticsStep,
  action: OnboardingAnalyticsAction,
  scope: string,
): void {
  const key = `${ONCE_PREFIX}:${scope}:${step}:${action}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch {
    // Without session storage a repeat is better than a missing step.
  }
  captureOnboardingStep(step, action);
}

/**
 * Follows a member through the onboarding screens and reports each one they
 * enter, complete or skip. Going back leaves a step open, except for the
 * loading one, which is over whichever way it ends.
 */
export function createOnboardingStepTracker() {
  let current: OnboardingAnalyticsStep | null = null;
  let isSkipping = false;

  return {
    /** The screen is being restored, so the jump to it is no transition. */
    reset(): void {
      current = null;
      isSkipping = false;
    },
    /** The exit that follows is a skip, not a completion. */
    skipNext(): void {
      isSkipping = true;
    },
    show(step: OnboardingAnalyticsStep, scope: string): void {
      if (step === current) return;
      const from = current;
      const action = isSkipping ? 'skipped' : 'completed';
      current = step;
      isSkipping = false;
      if (from === 'working') captureOnboardingStep(from, 'completed');
      else if (from && STEP_ORDER.indexOf(step) > STEP_ORDER.indexOf(from)) {
        // The trial is also reported on the return from Checkout.
        if (from === 'trial') captureOnboardingStepOnce(from, action, scope);
        else captureOnboardingStep(from, action);
      }
      captureOnboardingStepOnce(step, 'entered', scope);
    },
    /** Leaves the onboarding from this screen; call the result once it did. */
    leave(): () => void {
      const from = current;
      const action = isSkipping ? 'skipped' : 'completed';
      isSkipping = false;
      return () => {
        if (from) captureOnboardingStep(from, action);
      };
    },
  };
}
