import { describe, expect, it } from 'vitest';

import {
  buildTrendDigestHtml,
  buildTrendDigestMessage,
  buildTrendDigestSubject,
  escapeTrendHtml,
  formatTrendCount,
  type TrendDigestItem,
} from './trend-digest.helper';

const sampleTrends: TrendDigestItem[] = [
  {
    platform: 'tiktok',
    topic: 'Dancing cats',
    type: 'video',
    url: 'https://example.com/v',
    usageCount: 1_500_000,
    viralScore: 92,
  },
  {
    platform: 'instagram',
    topic: '#trendingnow',
    type: 'hashtag',
    usageCount: 23_400,
    viralScore: 81,
  },
  {
    platform: 'tiktok',
    topic: 'Catchy hook',
    type: 'sound',
    usageCount: 12_000,
    viralScore: 80,
  },
];

describe('formatTrendCount', () => {
  it('formats millions', () => {
    expect(formatTrendCount(1_500_000)).toBe('1.5M');
  });

  it('formats thousands', () => {
    expect(formatTrendCount(23_400)).toBe('23.4K');
  });

  it('leaves small numbers untouched', () => {
    expect(formatTrendCount(942)).toBe('942');
  });
});

describe('escapeTrendHtml', () => {
  it('escapes html-sensitive characters', () => {
    expect(escapeTrendHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});

const leadTrend: TrendDigestItem = {
  angle: 'Your buyers compare AI and studio output.',
  matchedTerms: ['ai video', 'ugc'],
  platform: 'tiktok',
  postIdea: {
    caption: 'Left: two days. Right: four minutes.',
    format: 'Video · 30s',
    hook: 'We made the same ad twice.',
  },
  thumbnailUrl: 'https://img.example.com/lead.jpg',
  topic: 'AI UGC ads beat studio shoots',
  type: 'video',
  url: 'https://tiktok.com/@a/video/1',
  usageCount: 2_400_000,
  viralScore: 100,
};

const postTrend: TrendDigestItem = {
  platform: 'twitter',
  posts: [
    {
      authorHandle: '@lenabuilds',
      likes: 4200,
      platform: 'twitter',
      text: 'Two open video models now beat the paid tool I used in January.',
      url: 'https://x.com/lenabuilds/status/1',
    },
  ],
  postIdea: {
    caption: 'The stack and what a clip costs.',
    format: 'Thread · 5 posts',
    hook: 'Run a full AI studio on your own server.',
  },
  topic: 'Open source video models close the gap',
  type: 'topic',
  viralScore: 90,
};

describe('buildTrendDigestHtml', () => {
  it('leads with the top topic: thumbnail, angle, matched terms and post idea', () => {
    const html = buildTrendDigestHtml([leadTrend, postTrend], {
      appUrl: 'https://app.genfeed.ai',
      brandLabel: 'Genfeed',
    });

    expect(html).toContain('Lead story');
    expect(html).toContain('src="https://img.example.com/lead.jpg"');
    expect(html).toContain('alt="AI UGC ads beat studio shoots"');
    expect(html).toContain('Your buyers compare AI and studio output.');
    expect(html).toContain('ai video');
    expect(html).toContain('We made the same ad twice.');
    expect(html).toContain('2.4M views');
    expect(html).toContain('2 topics moving in the Genfeed niche');
  });

  it('lists drafts ready to post, then the other topics with the post as a card', () => {
    const html = buildTrendDigestHtml([leadTrend, postTrend], {});

    expect(html).toContain('Ready to post today');
    expect(html).toContain('Also moving in your niche');
    expect(html).toContain('@lenabuilds');
    expect(html).toContain('Two open video models now beat the paid tool');
    expect(html).toContain('4.2K likes');
    expect(html).toContain('href="https://x.com/lenabuilds/status/1"');
  });

  it('shows each post idea once: the lead in its card, the rest as drafts', () => {
    const html = buildTrendDigestHtml([leadTrend, postTrend], {});

    expect(html.split('We made the same ad twice.')).toHaveLength(2);
    expect(html.split('Run a full AI studio on your own server.')).toHaveLength(
      2,
    );
  });

  it('brands each card with the platform logo served from the app', () => {
    const html = buildTrendDigestHtml([leadTrend, postTrend], {
      appUrl: 'https://app.genfeed.ai',
    });

    expect(html).toContain(
      'src="https://app.genfeed.ai/assets/email/platforms/tiktok.png"',
    );
    expect(html).toContain(
      'src="https://app.genfeed.ai/assets/email/platforms/x.png"',
    );
    expect(html).toContain('border-top:3px solid #EDEDED');
  });

  it('shows the platform name without a logo when there is no app url', () => {
    const html = buildTrendDigestHtml([leadTrend, postTrend], {
      appUrl: '',
    });

    expect(html).not.toContain('/assets/email/platforms/');
    expect(html).toContain('>X</span>');
  });

  it('never prints a score badge', () => {
    const html = buildTrendDigestHtml([leadTrend], {});

    expect(html).not.toContain('Score:');
  });

  it('drops a thumbnail that is not an http(s) image', () => {
    const html = buildTrendDigestHtml(
      [{ ...leadTrend, thumbnailUrl: 'javascript:alert(1)' }],
      {},
    );

    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<img src="javascript');
    expect(html).toContain('AI UGC ads beat studio shoots');
  });

  it('escapes scraped post text', () => {
    const html = buildTrendDigestHtml(
      [
        leadTrend,
        {
          ...postTrend,
          posts: [
            {
              platform: 'twitter',
              text: '<script>alert(1)</script>',
              url: 'https://x.com/a/status/2',
            },
          ],
        },
      ],
      {},
    );

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('drops a row link that is not a safe http(s) target', () => {
    const html = buildTrendDigestHtml(
      [{ ...leadTrend, url: 'mailto:someone@example.com' }],
      {},
    );

    expect(html).not.toContain('mailto:');
    expect(html).toContain('AI UGC ads beat studio shoots');
  });

  it('renders rows without ideas or media, for callers that only have scores', () => {
    const html = buildTrendDigestHtml(sampleTrends, {});

    expect(html).toContain('Dancing cats');
    expect(html).toContain('1.5M views');
    expect(html).not.toContain('Ready to post today');
  });

  it('links the footer when appUrl is set and omits it when empty', () => {
    const withUrl = buildTrendDigestHtml([leadTrend], {
      appUrl: 'https://app.genfeed.ai',
    });
    const withoutUrl = buildTrendDigestHtml(
      [{ ...leadTrend, thumbnailUrl: undefined, url: undefined }],
      { appUrl: '' },
    );

    expect(withUrl).toContain('href="https://app.genfeed.ai"');
    expect(withUrl).toContain('Open Genfeed</a>');
    expect(withoutUrl).not.toContain('<a href=');
  });

  it("has one primary button, the lead card's Create this post", () => {
    const html = buildTrendDigestHtml([leadTrend, postTrend], {
      appUrl: 'https://app.genfeed.ai',
    });

    expect(html.match(/Create this post/g)).toHaveLength(1);
    // "Open Genfeed" survives only as the footer text link, never a button.
    expect(html.match(/Open Genfeed/g)).toHaveLength(1);
    expect(html).not.toMatch(/<a [^>]*padding:1[01]px 16px[^>]*>Open Genfeed/);
  });

  it('renders an empty digest without crashing', () => {
    const html = buildTrendDigestHtml([], {});

    expect(html).toContain('Your Trend Summary');
    expect(html).not.toContain('Lead story');
  });
});

describe('buildTrendDigestMessage', () => {
  it('sends the same digest as the email: lead, post ideas and the other topics', () => {
    const message = buildTrendDigestMessage(
      [
        leadTrend,
        postTrend,
        {
          ...leadTrend,
          angle: undefined,
          postIdea: undefined,
          topic: 'Quiet topic',
          url: undefined,
        },
      ],
      { appUrl: 'https://app.genfeed.ai', brandLabel: 'Genfeed' },
    );

    expect(message).toBe(
      [
        '*Your Trend Summary*',
        '3 topics moving in the Genfeed niche, 2 posts ready for today.',
        '',
        '*Lead story*',
        '[AI UGC ads beat studio shoots](https://tiktok.com/@a/video/1)',
        'TikTok · 2.4M views',
        'Your buyers compare AI and studio output.',
        '',
        'Post idea · Video · 30s',
        '*We made the same ad twice.*',
        'Left: two days. Right: four minutes.',
        '[Create this post](https://app.genfeed.ai)',
        '',
        '*Ready to post today*',
        'Post idea · Thread · 5 posts',
        '*Run a full AI studio on your own server.*',
        'The stack and what a clip costs.',
        'From: [Open source video models close the gap](https://x.com/lenabuilds/status/1) (X)',
        '',
        '*Also moving in your niche*',
        '• Quiet topic (TikTok · 2.4M views)',
      ].join('\n'),
    );
  });

  it('honors a custom header title and counts each type in its own unit', () => {
    const message = buildTrendDigestMessage(sampleTrends, {
      headerTitle: 'Daily Trends',
    });

    expect(message).toContain('*Daily Trends*\n3 topics trending today.');
    expect(message).toContain('• #trendingnow (Instagram · 23.4K posts)');
    expect(message).toContain('12K uses');
    expect(message).not.toContain('score');
  });

  it('escapes scraped text that Telegram would read as an unclosed marker', () => {
    const message = buildTrendDigestMessage(
      [
        {
          ...leadTrend,
          angle: 'Use snake_case and `code',
          postIdea: {
            caption: 'One * star [open',
            format: 'Video',
            hook: 'A *bold_ claim',
          },
          topic: 'Best [2026] tools_list',
          url: 'https://example.com/a_(b)',
        },
        {
          platform: 'tiktok',
          topic: 'my_topic',
          type: 'topic',
          viralScore: 80,
        },
      ],
      { brandLabel: 'My_Brand' },
    );

    expect(message).toContain('My\\_Brand');
    expect(message).toContain('Use snake\\_case and \\`code');
    expect(message).toContain('*A bold_ claim*');
    expect(message).toContain('One \\* star \\[open');
    expect(message).toContain(
      '[Best 2026 tools_list](https://example.com/a_%28b%29)',
    );
    expect(message).toContain('• my\\_topic (TikTok)');
  });

  it('leaves out the last entries rather than exceed one Telegram message', () => {
    const long = 'word '.repeat(200);
    const trends = Array.from({ length: 20 }, (_, index) => ({
      ...leadTrend,
      angle: long,
      postIdea: { caption: long, format: 'Video', hook: long },
      topic: `Topic ${index}`,
    }));

    const message = buildTrendDigestMessage(trends, { brandLabel: 'Genfeed' });

    expect(message.length).toBeLessThanOrEqual(4096);
    expect(message).toContain('Topic 0');
    expect(message).toContain('Topic 1');
    expect(message).not.toContain('Topic 19');
  });

  it('never cuts an emoji in half', () => {
    const message = buildTrendDigestMessage(
      [{ ...leadTrend, topic: '🚀'.repeat(300) }],
      {},
    );

    // A cut through an emoji would leave half a surrogate pair.
    expect(message).not.toMatch(/\p{Surrogate}/u);
    expect(message).toContain('🚀...');
  });

  it('renders an empty digest without crashing', () => {
    expect(buildTrendDigestMessage([], {})).toBe(
      '*Your Trend Summary*\n0 topics trending today.',
    );
  });
});

describe('buildTrendDigestSubject', () => {
  it.each([
    [
      [leadTrend, postTrend],
      undefined,
      '2 posts ready for today, from 2 topics in your niche',
    ],
    [
      [leadTrend],
      'daily',
      '1 post ready for today, from 1 topic in your niche',
    ],
    [
      [leadTrend],
      'hourly',
      '1 post ready for this hour, from 1 topic in your niche',
    ],
    [
      [leadTrend, postTrend],
      'weekly',
      '2 posts ready for this week, from 2 topics in your niche',
    ],
    [[sampleTrends[0]], undefined, 'Your daily trends — 1 topic'],
    [[sampleTrends[0]], 'hourly', 'Your hourly trends — 1 topic'],
    [[sampleTrends[0]], 'weekly', 'Your weekly trends — 1 topic'],
  ] as const)('writes %#', (trends, cadence, expected) => {
    expect(buildTrendDigestSubject([...trends], cadence)).toBe(expected);
  });
});
