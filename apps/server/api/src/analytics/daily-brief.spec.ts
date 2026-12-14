import { describe, expect, it } from 'vitest';
import { buildDailyBrief, dailyBriefEmail, localClock } from './daily-brief';

describe('daily coach', () => {
  it('uses the calendar in the selected time zone across a daylight saving transition', () => {
    expect(
      localClock(new Date('2026-03-29T20:00:00Z'), 'Europe/Malta'),
    ).toEqual({ day: '2026-03-29', time: '22:00' });
    expect(
      localClock(new Date('2026-03-29T00:00:00Z'), 'America/New_York'),
    ).toEqual({ day: '2026-03-28', time: '20:00' });
  });
  it('explains only measured differences and escapes the same brief in email', () => {
    const row = (description: string, totalComments: number) => ({
      postId: description,
      post: { description, platform: 'instagram', category: 'REEL' },
      totalComments,
      metricAvailability: {},
    });
    const brief = buildDailyBrief([
      row('lower', 0),
      row('<winner>', 8),
      {
        ...row('missing', 90),
        metricAvailability: { comments: 'unavailable' },
      },
    ]);
    expect(brief.hit).toContain('<winner> (8 comments)');
    expect(brief.flop).toContain('lower (0 comments)');
    expect(brief.nextPost).toContain('reel');
    const html = dailyBriefEmail(brief, 'https://app.genfeed.ai');
    expect(html).toContain('&lt;winner&gt; (8 comments)');
    expect(html).toContain(brief.flop);
    expect(html).not.toContain('missing (90 comments)');
    expect(buildDailyBrief([row('one', 2)]).flop).toContain('Only one');
    expect(buildDailyBrief([]).hit).toContain('No measured');
  });
});
