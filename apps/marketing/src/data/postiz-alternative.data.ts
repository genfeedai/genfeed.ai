export const POSTIZ_ALTERNATIVE_PATH = '/vs/postiz-alternative';
export const POSTIZ_ALTERNATIVE_URL = `https://genfeed.ai${POSTIZ_ALTERNATIVE_PATH}`;

/** Browser tab title; the brand suffix is added by the metadata helper. */
export const POSTIZ_ALTERNATIVE_TITLE =
  'Postiz Alternative: Generate, Review, Schedule';
export const POSTIZ_ALTERNATIVE_H1 = 'Postiz alternative';
export const POSTIZ_ALTERNATIVE_DESCRIPTION =
  'Genfeed is an open-source Postiz alternative that makes the post and its media, holds it for your review, then schedules it. Works with any MCP agent.';

/** When the Postiz pricing page and MCP docs were last read for this page. */
export const POSTIZ_CHECKED_ON = 'December 2026';

export interface PostizAlternativeRow {
  feature: string;
  genfeed: string;
  postiz: string;
}

/**
 * Only facts that were read on Postiz's own pricing page and MCP docs, or are
 * true of Genfeed in the repository. Where a row would need a guess, it is not
 * here.
 */
export const POSTIZ_ALTERNATIVE_ROWS: readonly PostizAlternativeRow[] = [
  {
    feature: 'Open source',
    genfeed: 'Yes, AGPL-3.0',
    postiz: 'Yes, AGPL-3.0',
  },
  {
    feature: 'MCP server',
    genfeed: 'Hosted, with browser sign-in',
    postiz: 'Hosted, on every plan',
  },
  {
    feature: 'Generates images and video over MCP',
    genfeed: 'Yes, paid per output with credits',
    postiz: 'Yes, within a monthly allowance by plan',
  },
  {
    feature: 'AI images included in the entry plan',
    genfeed: 'Pay per output with credits, from $10',
    postiz: 'None on Standard; 100 a month on Team',
  },
  {
    feature: 'Voice, avatars and long-form articles',
    genfeed: 'Yes',
    postiz: 'No',
  },
  {
    feature: 'Human review before anything publishes',
    genfeed:
      'Drafts wait for review; a brand can require a person to approve every post',
    postiz: 'Agent can save a draft, schedule or publish now',
  },
  {
    feature: 'Networks',
    genfeed:
      'LinkedIn, Instagram, X, TikTok, Facebook, Threads and Bluesky over MCP; YouTube only in the Genfeed app',
    postiz: '30+ networks, including Bluesky and Mastodon',
  },
  {
    feature: 'Hosted price',
    genfeed: 'Credits from $10, or a monthly plan',
    postiz: '$29 to $99 a month, less billed yearly',
  },
  {
    feature: 'Self-hosting',
    genfeed: 'Community build, AGPL-3.0',
    postiz: 'Supported, but hosted gets agent features first',
  },
];

export const POSTIZ_SWITCH_STEPS: readonly { detail: string; title: string }[] =
  [
    {
      detail:
        'Sign in to Genfeed and connect the same channels with their usual OAuth screens. Your agent never sees the credentials.',
      title: 'Connect your channels',
    },
    {
      detail:
        'Add the Genfeed MCP server next to, or instead of, the Postiz one. The same URL works in Claude, ChatGPT, Cursor and Codex.',
      title: 'Add the MCP server to your agent',
    },
    {
      detail:
        'Posts already scheduled in Postiz stay there and publish as planned. Ask your agent to draft the next ones in Genfeed.',
      title: 'Move over at your own pace',
    },
  ];

export const POSTIZ_STAY_REASONS: readonly string[] = [
  'You need networks Genfeed does not publish to over MCP, such as YouTube, Mastodon, Pinterest or Reddit.',
  'You already make the media yourself and only want an open-source scheduler that agents can post through.',
  'You want to turn long YouTube videos into captioned clips from the agent.',
];

export const POSTIZ_ALTERNATIVE_FAQ = [
  {
    answer:
      'Genfeed. It is open source under AGPL-3.0 like Postiz, has a hosted MCP server, and makes the post, its images and its video as well as scheduling them. Postiz covers more networks. Pick by whether you need generation and review in one place.',
    question: 'What is a good Postiz alternative?',
  },
  {
    answer:
      'Both. Postiz includes a hosted MCP server on every plan and its MCP can generate images and video within the plan’s monthly allowance. Genfeed’s MCP server drafts from your brand context, generates media paid per output, and saves drafts for your review. A brand can require a person to approve every post.',
    question: 'Does Genfeed have an MCP server like Postiz?',
  },
  {
    answer:
      'Not on the channels Genfeed publishes to. Reconnect LinkedIn, Instagram, YouTube, X, TikTok and Facebook in Genfeed. Posts already scheduled in Postiz stay there and go out as planned.',
    question: 'Can I move my scheduled posts to Genfeed?',
  },
  {
    answer:
      'Not by default. Drafts wait for your review, and an agent has to confirm with you in your chat before it publishes. To require approval in Genfeed, turn on “A person must approve every post” for the brand.',
    question: 'Will my agent publish without asking?',
  },
  {
    answer:
      'Yes. The Community build is open source under AGPL-3.0 and runs on your own server.',
    question: 'Can I still self-host?',
  },
  {
    answer: `Postiz plans run from $29 to $99 a month on its pricing page, read ${POSTIZ_CHECKED_ON}. Genfeed starts at $10 of credits, paid per output, or a monthly plan. Which costs less depends on how much media you generate.`,
    question: 'Is Genfeed cheaper than Postiz?',
  },
] as const;

export function buildPostizAlternativeJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        about: { '@type': 'Thing', name: 'Genfeed' },
        description: POSTIZ_ALTERNATIVE_DESCRIPTION,
        mentions: { '@type': 'Thing', name: 'Postiz' },
        name: POSTIZ_ALTERNATIVE_TITLE,
        url: POSTIZ_ALTERNATIVE_URL,
      },
      {
        '@type': 'FAQPage',
        mainEntity: POSTIZ_ALTERNATIVE_FAQ.map((item) => ({
          '@type': 'Question',
          acceptedAnswer: { '@type': 'Answer', text: item.answer },
          name: item.question,
        })),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            item: 'https://genfeed.ai',
            name: 'Home',
            position: 1,
          },
          {
            '@type': 'ListItem',
            item: 'https://genfeed.ai/vs',
            name: 'Comparisons',
            position: 2,
          },
          {
            '@type': 'ListItem',
            item: POSTIZ_ALTERNATIVE_URL,
            name: 'Postiz alternative',
            position: 3,
          },
        ],
      },
    ],
  };
}
