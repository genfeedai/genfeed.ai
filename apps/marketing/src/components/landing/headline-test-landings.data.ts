import { SIGN_UP_OFFER } from '@data/app-links';
import type { ServiceLandingConfig } from '@web-components/landing/service-landings.data';
import { agentLandingProcess } from '@web-components/landing/social-growth-landings.data';
import { CalendarRange, LayoutGrid, TrendingUp } from 'lucide-react';

/**
 * Two pages that differ only in their headline, so the one people respond to
 * can be told apart. Everything below the headline lives in
 * `HEADLINE_TEST_CONTENT`: changing it changes both pages, and the comparison
 * stays fair. They duplicate each other, so neither is indexed.
 */

type HeadlineTestVariant = Pick<
  ServiceLandingConfig,
  'heroAccent' | 'heroTitle' | 'metaTitle' | 'slug' | 'title'
>;

const HEADLINE_TEST_CONTENT: Omit<
  ServiceLandingConfig,
  keyof HeadlineTestVariant
> = {
  closingDescription:
    'Connect your agent, ask for the first posts and approve the ones you like.',
  closingTitle: 'Start with one idea',
  deliverableBuckets: [
    {
      items: [
        'Post ideas from your notes, launches and customer questions',
        'Your voice, colors and logo, saved once',
        'A plan for the week on the channels you use',
      ],
      title: 'Plan',
    },
    {
      items: [
        'Posts and threads in your voice',
        'Images and short videos to go with them',
        'A version for each channel you connect',
      ],
      title: 'Create',
    },
    {
      items: [
        'Edit, approve or bin every draft',
        'Scheduling at times you choose',
        'The views and engagement each channel reports',
      ],
      title: 'Publish and review',
    },
  ],
  deliverablesDescription:
    'From the first idea to the published post, in one workspace.',
  deliverablesTitle: 'What you get',
  faqDescription: 'What to know before connecting your agent.',
  faqs: [
    {
      answer:
        'Founders, creators and small teams who have something worth sharing and little time to post it.',
      question: 'Who is this for?',
    },
    {
      answer:
        'Yes. Save your past posts, notes and brand context once. Your agent uses them for every draft, and you can edit anything before it goes out.',
      question: 'Will it sound like me?',
    },
    {
      answer:
        'No. You approve each post before it is scheduled, or bin it. Nobody buys followers or fakes engagement for you.',
      question: 'Does it post without asking me?',
    },
    {
      answer:
        'It depends on your niche, your starting point and what you publish. Genfeed does not promise follower counts. It helps you publish steadily and see which posts worked.',
      question: 'How fast will my audience grow?',
    },
    {
      answer: `${SIGN_UP_OFFER} Generating and publishing run on credits or a plan. No sales call is required.`,
      question: 'How does pricing work?',
    },
  ],
  faqTitle: 'Common questions',
  fitLabel: 'Good fit signals',
  fitSignals: [
    'You have plenty to say and no time to turn it into posts.',
    'You post for a week, then go quiet for a month.',
    'You already use an AI agent, but you still copy and paste its drafts.',
  ],
  heroDescription:
    'Give your agent one idea. Genfeed turns it into finished posts for the channels you use, and you approve what goes live.',
  includes: [
    'Posts and threads',
    'Images',
    'Short videos',
    'Your saved voice',
    'A version per channel',
    'Approval before publishing',
    'Scheduling',
    'Post results',
  ],
  intro:
    'You already know what your audience asks you. Connect the agent you work with and tell it once. The drafts land in Genfeed with your voice, your look and the right format for each channel. Approve the good ones, change the rest, and get back to work.',
  isAgentFirst: true,
  isHeadlineTest: true,
  metaDescription:
    'Give your agent one idea. Genfeed turns it into finished posts for the channels you use, in your voice. You approve what goes live.',
  outcomes: [
    {
      description:
        'One idea becomes posts, threads, images and short videos that are ready to review.',
      icon: LayoutGrid,
      title: 'Finished posts, not prompts',
    },
    {
      description:
        'Approve a batch in one sitting and let the schedule carry the week.',
      icon: CalendarRange,
      title: 'A week handled at once',
    },
    {
      description:
        'See how each post did and ask your agent to plan the next batch from it.',
      icon: TrendingUp,
      title: 'Next week starts from results',
    },
  ],
  outcomesDescription: 'You bring the ideas. The posting gets done.',
  outcomesTitle: 'What changes for you',
  process: agentLandingProcess(
    'Ask your agent to turn one idea into posts for the channels you use.',
  ),
  processDescription:
    'Your agent drafts. You review. Genfeed schedules what you approve.',
  processTitle: 'How it works',
};

const HEADLINE_TEST_VARIANTS: HeadlineTestVariant[] = [
  {
    heroAccent: 'without living on social media',
    heroTitle: 'Grow your audience',
    metaTitle: 'Grow Your Audience Without Living on Social | Genfeed.ai',
    slug: 'grow-your-audience',
    title: 'Audience growth with Genfeed',
  },
  {
    heroAccent: "even when you're busy",
    heroTitle: 'Show up every day,',
    metaTitle: "Show Up Every Day, Even When You're Busy | Genfeed.ai",
    slug: 'show-up-every-day',
    title: 'Steady posting with Genfeed',
  },
];

export const headlineTestLandingConfigs: ServiceLandingConfig[] =
  HEADLINE_TEST_VARIANTS.map((variant) => ({
    ...HEADLINE_TEST_CONTENT,
    ...variant,
  }));
