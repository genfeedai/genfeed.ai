import { describe, expect, it } from 'vitest';
import {
  countHashtags,
  describeCaptionLengthRule,
  describeHashtagRule,
} from './channel-caption.contract';
import { resolveXLongPostSupport } from './twitter-authorized-signals.contract';

describe('describeCaptionLengthRule', () => {
  it('holds a channel without an extended ceiling to its limit', () => {
    expect(describeCaptionLengthRule({ maxLength: 3000 })).toBe(
      'stay within 3000 characters',
    );
  });

  it('gives a channel with long posts no number to aim for', () => {
    const rule = describeCaptionLengthRule({
      extendedMaxLength: 25_000,
      maxLength: 280,
    });

    expect(rule).toContain('whatever length the idea needs');
    expect(rule).not.toMatch(/\d/);
  });
});

describe('describeHashtagRule', () => {
  it('states the limit as a clause a prompt can carry', () => {
    expect(describeHashtagRule(5)).toBe('use at most 5 hashtags');
    expect(describeHashtagRule(1)).toBe('use at most 1 hashtag');
    expect(describeHashtagRule(0)).toBe('use no hashtags');
  });
});

describe('countHashtags', () => {
  it('counts each hashtag in a caption, in any script', () => {
    expect(countHashtags('Run club #run #fit #ラン and no tag here')).toBe(3);
    expect(countHashtags('No tags at all')).toBe(0);
  });
});

describe('resolveXLongPostSupport', () => {
  const signals = (subscriptionType?: string) => ({
    twitterAuthorized: {
      evidence: [
        {
          key: 'profile-completeness-signal',
          value: { subscriptionType },
        },
      ],
    },
  });

  it.each([
    ['None', false],
    ['Basic', true],
    ['Premium', true],
    ['PremiumPlus', true],
    ['SomethingNew', undefined],
    [undefined, undefined],
  ])('reads subscription type %s as %s', (type, expected) => {
    expect(resolveXLongPostSupport(signals(type))).toBe(expected);
  });

  it('reads the type from a snapshot that holds other evidence too', () => {
    const stored = signals('None');
    stored.twitterAuthorized.evidence.push({
      key: 'profile-statistics-snapshot',
      value: {} as { subscriptionType: string | undefined },
    });

    expect(resolveXLongPostSupport(stored)).toBe(false);
  });

  it('is unknown without a stored snapshot', () => {
    expect(resolveXLongPostSupport(undefined)).toBeUndefined();
    expect(resolveXLongPostSupport({})).toBeUndefined();
  });
});
