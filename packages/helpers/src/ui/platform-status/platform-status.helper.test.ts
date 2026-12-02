import { PlatformStatusState } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import {
  getCollectionPlatformState,
  getDeliveryPlatformState,
  getSubmissionPlatformState,
  PLATFORM_STATUS_TONE,
} from './platform-status.helper';

describe('platform-status.helper', () => {
  it('gives every state a tone', () => {
    for (const state of Object.values(PlatformStatusState)) {
      expect(PLATFORM_STATUS_TONE[state]).toBeDefined();
    }
  });

  it.each([
    [[], PlatformStatusState.NOT_RECORDED],
    [[{ outcome: 'native_empty' }], PlatformStatusState.NO_OBSERVATIONS],
    [[{ outcome: 'fallback_available' }], PlatformStatusState.AVAILABLE],
    [
      [{ outcome: 'native_available' }, { outcome: 'fallback_failed' }],
      PlatformStatusState.DEGRADED,
    ],
  ])('reads collection receipts %j as %s', (receipts, expected) => {
    expect(getCollectionPlatformState(receipts)).toBe(expected);
  });

  it.each([
    ['sent', PlatformStatusState.SENT],
    ['skipped', PlatformStatusState.SKIPPED],
    ['failed', PlatformStatusState.FAILED],
  ] as const)('maps the delivery %s to %s', (status, expected) => {
    expect(getDeliveryPlatformState(status)).toBe(expected);
  });

  it.each([
    ['pending', PlatformStatusState.PENDING],
    ['submitting', PlatformStatusState.SUBMITTING],
    ['completed', PlatformStatusState.SCHEDULED],
    ['failed', PlatformStatusState.FAILED],
  ] as const)('maps the submission %s to %s', (status, expected) => {
    expect(getSubmissionPlatformState(status)).toBe(expected);
  });
});
