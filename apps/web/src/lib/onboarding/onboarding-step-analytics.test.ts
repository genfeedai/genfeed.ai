// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureOnboardingStep,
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
