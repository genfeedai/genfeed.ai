import { describeScheduledRelease } from '@api/collections/review-inbox/utils/scheduled-release-summary.util';
import { describe, expect, it } from 'vitest';

const accounts = new Map([
  ['cred-x', { brandId: 'b', externalHandle: 'acme', externalName: 'Acme' }],
  [
    'cred-li',
    { brandId: 'b', externalHandle: null, externalName: 'Acme Page' },
  ],
]);
const x = { credentialId: 'cred-x', platform: 'twitter' };
const linkedin = { credentialId: 'cred-li', platform: 'linkedin' };

describe('describeScheduledRelease', () => {
  it('names each channel above its own text when the texts differ', () => {
    const { text } = describeScheduledRelease(
      {
        baseContent: 'Shared text',
        targets: [x, { ...linkedin, caption: 'Longer text' }],
      },
      accounts,
    );

    expect(text).toMatch(
      /@acme:\nShared text\n\nLinkedIn Acme Page:\nLonger text$/,
    );
  });

  it('shows a text all channels share once', () => {
    expect(
      describeScheduledRelease(
        { baseContent: 'Shared text', targets: [x, linkedin] },
        accounts,
      ).text,
    ).toBe('Shared text');
  });

  it('says when a post carries media and repeats', () => {
    const { details } = describeScheduledRelease(
      {
        media: [{ assetId: 'a' }, { assetId: 'b' }],
        recurrence: { frequency: 'weekly', interval: 1 },
        targets: [x],
      },
      accounts,
    );

    expect(details).toContain('2 media files');
    expect(details).toContain('Repeats weekly');
  });

  it('gives each channel its own time, in UTC for an unknown timezone', () => {
    const { details } = describeScheduledRelease(
      {
        scheduledDate: '2027-06-30T08:00:00.000Z',
        targets: [
          x,
          {
            ...linkedin,
            scheduledDate: '2027-07-01T08:00:00.000Z',
            timezone: 'Nowhere/Land',
          },
        ],
        timezone: 'Europe/Malta',
      },
      accounts,
    );

    expect(details).toContain('30 Jun 2027, 10:00 (Europe/Malta)');
    expect(details).toContain('1 Jul 2027, 08:00 (UTC)');
  });

  it('is empty for a release that names nothing', () => {
    expect(describeScheduledRelease({}, accounts)).toEqual({
      details: null,
      text: null,
    });
  });
});
