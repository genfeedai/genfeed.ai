// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureCheckoutOpened,
  captureCheckoutRefused,
  captureOnboardingAnswer,
  captureOnboardingQuestion,
  captureOnboardingStep,
  closeOpenedCheckout,
  createOnboardingStepTracker,
} from './onboarding-step-analytics';

const capture = vi.hoisted(() => vi.fn());
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  captureAnalyticsEvent: capture,
}));

const steps = () =>
  capture.mock.calls.map(([, { action, step }]) => `${step} ${action}`);

describe('createOnboardingStepTracker', () => {
  beforeEach(() => {
    capture.mockReset();
    sessionStorage.clear();
  });

  it('leaves a step open on the way back, and closes the loading one', () => {
    const tracker = createOnboardingStepTracker();
    tracker.show('url', 'a');
    tracker.show('working', 'a');
    tracker.show('url', 'a');
    tracker.show('trial', 'a');
    tracker.show('context', 'a');
    expect(steps()).toEqual([
      'url entered',
      'url completed',
      'working entered',
      'working completed',
      'url completed',
      'trial entered',
      'context entered',
    ]);
  });

  it('counts a skip for one move only', () => {
    const tracker = createOnboardingStepTracker();
    tracker.show('url', 'a');
    tracker.skipNext();
    tracker.show('interview', 'a');
    tracker.show('trial', 'a');
    expect(steps()).toContain('url skipped');
    expect(steps()).toContain('interview completed');
  });

  it('takes a restored screen for no transition', () => {
    const tracker = createOnboardingStepTracker();
    tracker.show('url', 'a');
    tracker.reset();
    tracker.show('channels', 'a');
    expect(steps()).toEqual(['url entered', 'channels entered']);
  });

  it('counts another account in the same tab on its own', () => {
    createOnboardingStepTracker().show('url', 'a');
    createOnboardingStepTracker().show('url', 'a');
    createOnboardingStepTracker().show('url', 'b');
    expect(steps()).toEqual(['url entered', 'url entered']);
  });

  it('still reports when session storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    createOnboardingStepTracker().show('url', 'a');
    vi.restoreAllMocks();
    expect(steps()).toEqual(['url entered']);
  });

  it('takes no free text', () => {
    // @ts-expect-error a step is one of the known screens
    captureOnboardingStep('acme.co', 'entered');
    // @ts-expect-error an action is one of the known outcomes
    captureOnboardingStep('url', 'I sell candles');
  });
});

describe('onboarding checkout', () => {
  const actions = () => capture.mock.calls.map(([, { action }]) => action);

  beforeEach(() => {
    capture.mockReset();
    sessionStorage.clear();
  });

  it('reports a return without a payment once per opened checkout', () => {
    closeOpenedCheckout('a', true);
    captureCheckoutOpened('a');
    closeOpenedCheckout('a', true);
    closeOpenedCheckout('a', true);
    expect(actions()).toEqual(['opened', 'returned_unpaid']);
  });

  it('reports no unpaid return after a payment, nor for another account', () => {
    captureCheckoutOpened('a');
    closeOpenedCheckout('b', true);
    closeOpenedCheckout('a', false);
    closeOpenedCheckout('a', true);
    expect(actions()).toEqual(['opened']);
  });
});

describe('captureCheckoutRefused', () => {
  beforeEach(() => capture.mockReset());

  it.each([
    [{ status: 400 }, 'rejected'],
    [{ status: 403 }, 'not_allowed'],
    [{ status: 429 }, 'rate_limited'],
    [{ status: 503 }, 'server_error'],
    [new Error('No price for jane@acme.co'), 'unknown'],
  ])('groups %o as %s and sends no error text', (error, reason) => {
    captureCheckoutRefused(error);
    expect(capture.mock.calls.map(([, properties]) => properties)).toEqual([
      { action: 'refused', reason },
    ]);
  });
});

describe('onboarding answers', () => {
  it('takes no free text', () => {
    // @ts-expect-error an answer is one of the known options
    captureOnboardingAnswer('acme.co');
    // @ts-expect-error a question is one of the known fields
    captureOnboardingQuestion('I sell candles');
  });
});
