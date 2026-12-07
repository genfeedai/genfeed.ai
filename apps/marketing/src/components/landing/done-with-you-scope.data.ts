import type {
  DoneWithYouFocusLink,
  DoneWithYouScopeOption,
} from '@props/website/done-with-you-scope.props';

/**
 * Smaller engagements than the full service. They used to live on /services;
 * they are booked on the same call, so they sit on the same page.
 */
export const DONE_WITH_YOU_SCOPE_OPTIONS: readonly DoneWithYouScopeOption[] = [
  {
    description:
      'Get your team productive on Genfeed fast, then run it yourselves.',
    features: [
      'Platform setup and configuration',
      'Custom training workshops',
      'Brand kit setup',
      'Integration walkthroughs',
      'Ongoing email support',
    ],
    label: 'Setup and training',
  },
  {
    description:
      'Direction before execution, for teams that will produce in-house.',
    features: [
      'Content strategy audit',
      'Brand positioning workshop',
      'Channel selection',
      'Content calendar design',
      'Measurement plan',
    ],
    label: 'Content strategy',
  },
];

/** Content workflows and channels a done-with-you engagement can cover. */
export const DONE_WITH_YOU_FOCUS_LINKS: readonly DoneWithYouFocusLink[] = [
  { href: '/founder-content', label: 'Founder content' },
  { href: '/podcast-to-content', label: 'Podcast to content' },
  { href: '/launch-content', label: 'Launch content' },
  { href: '/custom-models', label: 'Custom models and AI influencers' },
  { href: '/x', label: 'X growth' },
  { href: '/linkedin', label: 'LinkedIn growth' },
  { href: '/instagram', label: 'Instagram growth' },
  { href: '/tiktok', label: 'TikTok growth' },
  { href: '/youtube', label: 'YouTube growth' },
  { href: '/threads', label: 'Threads growth' },
  { href: '/facebook', label: 'Facebook growth' },
  { href: '/pinterest', label: 'Pinterest growth' },
];
