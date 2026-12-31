import { SIGN_UP_OFFER } from '@data/app-links';
import type {
  ServiceLandingConfig,
  ServiceLandingFaq,
} from '@web-components/landing/service-landings.data';
import {
  Briefcase,
  CalendarRange,
  Clapperboard,
  Film,
  ImageIcon,
  LayoutGrid,
  MessageCircle,
  Play,
  Search,
  Target,
  TrendingUp,
  Users,
} from 'lucide-react';

/**
 * One growth page per social platform, each built to be the link in that
 * platform's bio. Solo founders connect the agent they already use and
 * review its work in Genfeed before publishing.
 * YouTube is the exception: it is available only in the Genfeed app, so its
 * page describes work done there and never an outside agent.
 * Only list a platform here once Genfeed can publish to it.
 */

interface SocialGrowthFaqCopy {
  /** Platform display name, e.g. "LinkedIn". */
  platform: string;
  /** Who the page is for, answering "Who is this for?". */
  audience: string;
  /** What the self-serve workspace does on this platform. */
  selfServe: string;
  /**
   * Tactics we refuse on this platform, completing "We do not …" in the
   * fake-engagement answer.
   */
  refusedTactics: string;
}

function socialGrowthFaqs({
  audience,
  platform,
  refusedTactics,
  selfServe,
}: SocialGrowthFaqCopy): ServiceLandingFaq[] {
  return [
    { answer: audience, question: 'Who is this for?' },
    {
      answer: `Yes. Connect your agent to Genfeed, then connect your ${platform} account when you are ready to publish. Ask your agent for ${selfServe}. Review the drafts before scheduling or publishing.`,
      question: 'Can I use the agent I already work with?',
    },
    {
      answer:
        'Yes. Give Genfeed your past posts, notes, and brand context. Your agent uses that context to draft in your voice. You review and approve the content before publishing.',
      question: 'Will it sound like me?',
    },
    {
      answer: `No. You choose what publishes and send your own replies. Genfeed helps prepare drafts and schedule approved posts. We do not ${refusedTactics}.`,
      question: 'Is this bots and fake engagement?',
    },
    {
      answer:
        'It depends on your niche, your starting point, and the content you publish. Genfeed does not promise follower counts. Use a steady cadence and ask your agent to review the data each week.',
      question: 'How fast will the account grow?',
    },
    {
      answer:
        'Add your brand context once, then ask your agent for drafts and review the results. You choose the cadence and when to publish.',
      question: 'How much of my time does it take?',
    },
    {
      answer: `${SIGN_UP_OFFER} Generating and publishing run on credits or a plan. Connect your agent to the same workspace; no sales call is required.`,
      question: 'How does pricing work?',
    },
  ];
}

export function agentLandingProcess(
  draftDescription: string,
): ServiceLandingConfig['process'] {
  return [
    {
      description:
        'Connect Codex, Claude, or the agent you already use to Genfeed. Authorize access to your workspace.',
      step: 'Connect',
    },
    { description: draftDescription, step: 'Draft' },
    {
      description:
        'Review the drafts in Genfeed. Refine the content and approve what you want to publish.',
      step: 'Review',
    },
    {
      description:
        'Connect your social account, schedule approved content, and ask your agent to review performance before the next batch.',
      step: 'Publish and learn',
    },
  ];
}

const SOCIAL_GROWTH_FIT_LABEL = 'Good fit signals';
const SOCIAL_GROWTH_FAQ_DESCRIPTION =
  'What to know before connecting your agent.';
const SOCIAL_GROWTH_PROCESS_DESCRIPTION =
  'Your agent drafts. You review. Genfeed schedules approved content and tracks the results.';

export const socialGrowthLandingConfigs: ServiceLandingConfig[] = [
  {
    isAgentFirst: true,
    closingDescription:
      'Turn your next product update into posts for X. Review the drafts, choose when to publish and use the available results to plan what comes next.',
    closingTitle: 'Grow Your X Account From What You Ship',
    deliverableBuckets: [
      {
        items: [
          'Content ideas drawn from your product updates and expertise',
          'Writing samples and brand context for your drafts',
          'Source posts and conversations you choose to respond to',
          'Post ideas tied to your launches and customer questions',
        ],
        title: 'Plan',
      },
      {
        items: [
          'Posts that explain what you are building and why it matters',
          'Threads developed from your notes and longer content',
          'Visuals and video drafts for your posts',
          'Reply and quote-post drafts for conversations you select',
        ],
        title: 'Create',
      },
      {
        items: [
          'Review and editing before publication',
          'Scheduling to your connected X account at times you choose',
          'Available views and engagement for your published posts',
          'Reviewing results before creating the next batch',
        ],
        title: 'Publish and review',
      },
    ],
    deliverablesDescription:
      'Bring your content drafts, brand context and publishing into one workspace. Your connected agent helps prepare the content; you choose what goes live.',
    deliverablesTitle: 'What you can do',
    faqDescription: SOCIAL_GROWTH_FAQ_DESCRIPTION,
    faqs: socialGrowthFaqs({
      audience:
        'Founders, developers and operators who have a product or expertise to share, and want to build an audience where their buyers and peers spend time.',
      platform: 'X',
      refusedTactics:
        'buy followers, run engagement pods, or use follow/unfollow tactics',
      selfServe:
        'posts, threads, visuals, reply drafts, scheduling, and available post analytics',
    }),
    faqTitle: 'Common questions',
    fitLabel: SOCIAL_GROWTH_FIT_LABEL,
    fitSignals: [
      'You are building something useful, but few people hear about it.',
      'Your buyers and peers are on X, and you have something relevant to contribute.',
      'You want to publish and join conversations in your own voice while keeping time for your product.',
    ],
    heroAccent: 'X account',
    heroDescription:
      'Turn product updates and expertise into posts, threads and visuals with your agent. Draft useful replies, review the content and choose what to publish.',
    heroTitle: 'Grow your',
    includes: [
      'Content ideas from your product and expertise',
      'Brand context and writing samples',
      'Posts and threads',
      'Visuals and video drafts',
      'Saved source posts to respond to or build on',
      'Reply and quote-post drafts',
      'Review, scheduling and publishing',
      'Available post performance data',
    ],
    intro:
      'Your product updates, customer questions and hard-earned lessons give you something worth sharing. Ask your connected agent to turn them into content for X. Choose relevant conversations, prepare replies that add something useful and review every draft. Genfeed keeps the content and publishing work in one workspace so you can keep building.',
    metaDescription:
      'Build an audience around what you ship on X. Use Genfeed with your agent for posts, threads, visuals and reply drafts, then review and schedule them.',
    metaTitle: 'Grow Your X Account With Your Agent | Genfeed.ai',
    outcomes: [
      {
        description:
          'Turn product updates, demos and lessons into posts that explain why your work matters to the people you want to reach.',
        icon: TrendingUp,
        title: 'Give people a reason to follow',
      },
      {
        description:
          'Prepare a batch of posts and threads, review the drafts and schedule them at times you choose.',
        icon: CalendarRange,
        title: 'Keep showing up',
      },
      {
        description:
          'Choose a relevant conversation and draft a reply or quote-post that contributes an answer, an example or your perspective. Review it before sending.',
        icon: MessageCircle,
        title: 'Join useful conversations',
      },
    ],
    outcomesDescription:
      'Make your work easier to discover through useful posts and real conversations, with a publishing routine you can sustain.',
    outcomesTitle: 'What this helps you do',
    process: agentLandingProcess(
      'Ask your agent to turn a product update into posts and threads, or draft a reply to a conversation you select.',
    ),
    processDescription:
      'Your agent prepares drafts. You edit and approve them, schedule posts and review available performance. You choose and send each reply.',
    processTitle: 'How it works',
    slug: 'x',
    title: 'X growth with Genfeed',
  },
  {
    isAgentFirst: true,
    closingDescription:
      'Connect your agent and turn your next product update into content for LinkedIn. Review the drafts in Genfeed, then publish when you are ready.',
    closingTitle: 'Become The Name Your Buyers Already Know',
    deliverableBuckets: [
      {
        items: [
          'Positioning and content pillars your buyers care about',
          'Voice calibration from your past posts, calls, and notes',
          'The creators and conversations your buyers follow',
          'Weekly themes tied to your launches, wins, and opinions',
        ],
        title: 'Strategy',
      },
      {
        items: [
          'Text posts with hooks that earn the "see more" click',
          'Image posts and native video clips cut from your calls',
          'Carousel slide designs from your frameworks and data',
          'Comment drafts on the posts your buyers are reading',
        ],
        title: 'Content',
      },
      {
        items: [
          'Scheduling to your profile when your network is at work',
          'Tracking impressions, reactions, comments, and reshares',
          'Doubling down on the topics that start sales conversations',
          'Monthly review of what is working and what changes next',
        ],
        title: 'Growth ops',
      },
    ],
    deliverablesDescription:
      'The full LinkedIn growth loop inside your Genfeed workspace. Ask your connected agent to create and schedule approved content. You keep the profile, the assets, and the data.',
    deliverablesTitle: 'What you get',
    faqDescription: SOCIAL_GROWTH_FAQ_DESCRIPTION,
    faqs: socialGrowthFaqs({
      audience:
        'Solo founders and B2B operators whose buyers, hires, or investors check LinkedIn, and who want their existing agent to turn product updates and expertise into regular posts.',
      platform: 'LinkedIn',
      refusedTactics:
        'buy followers, run engagement pods, or send automated connection and DM sequences',
      selfServe: 'topic research, drafting, scheduling, and analytics',
    }),
    faqTitle: 'Common questions',
    fitLabel: SOCIAL_GROWTH_FIT_LABEL,
    fitSignals: [
      'Your buyers look you up on LinkedIn before a call, and your profile does not reflect what you actually know.',
      'You post in bursts, then go quiet for weeks when real work takes over.',
      'You want posts that sound like an operator, not like a broetry ghostwriter.',
    ],
    heroAccent: 'LinkedIn audience',
    heroDescription:
      'Turn product updates and customer insights into LinkedIn posts, clips, and carousels with your existing agent. Review in Genfeed, then schedule approved content and learn what gets a response.',
    heroTitle: 'Grow your',
    includes: [
      'LinkedIn strategy and content pillars',
      'Voice calibration',
      'Posts several times a week',
      'Native video and carousel slides',
      'Topic research in your industry',
      'Comment drafts on buyer conversations',
      'Scheduling and publishing',
      'Monthly performance review',
    ],
    intro:
      'LinkedIn rewards people who post a clear point of view every week and show up in the comments of the conversations their buyers read. That is a second job on top of running the business. Genfeed handles research, drafting in your voice, visuals, scheduling, and analytics. Ask your connected agent for the next batch from your product updates, notes, or customer insights. Review the drafts in Genfeed before publishing.',
    metaDescription:
      'Create LinkedIn posts, clips, and carousels with your existing AI agent. Review in Genfeed, schedule approved content, and track results.',
    metaTitle: 'AI LinkedIn Post Generator With Your Agent | Genfeed.ai',
    outcomes: [
      {
        description:
          'Turn what you already say on calls into posts that make buyers trust you before the first meeting.',
        icon: Briefcase,
        title: 'Authority that sells',
      },
      {
        description:
          'A steady queue of posts, clips, and carousels, scheduled for when your network is at work.',
        icon: CalendarRange,
        title: 'A weekly cadence',
      },
      {
        description:
          'Comment drafts on the posts your buyers already read, the fastest way in front of the right new followers.',
        icon: MessageCircle,
        title: 'Comments that build reach',
      },
    ],
    outcomesDescription:
      'Growth on LinkedIn comes from a sharp point of view, consistency, and showing up in the comments. Those are the first three things to break when you are busy.',
    outcomesTitle: 'What this solves',
    process: agentLandingProcess(
      'Ask your agent to turn a product update or customer insight into LinkedIn posts, clips, and comment drafts.',
    ),
    processDescription: SOCIAL_GROWTH_PROCESS_DESCRIPTION,
    processTitle: 'How it works',
    slug: 'linkedin',
    title: 'LinkedIn growth with your agent',
  },
  {
    isAgentFirst: true,
    closingDescription:
      'Connect your agent and turn your next product update into content for Instagram. Review the drafts in Genfeed, then publish when you are ready.',
    closingTitle: 'Post Like A Media Team Without Hiring One',
    deliverableBuckets: [
      {
        items: [
          'Positioning and content pillars for your niche',
          'Visual direction that fits your brand',
          'Reel formats and trending audio in your space',
          'Weekly themes tied to your launches and offers',
        ],
        title: 'Strategy',
      },
      {
        items: [
          'Reels with hooks built for the first second',
          'Carousels that get saved and shared',
          'Feed images and visual variations',
          'Captions, CTAs, and hashtags',
        ],
        title: 'Content',
      },
      {
        items: [
          'Scheduling to the feed and Reels',
          'Tracking reach, saves, shares, and follows',
          'Doubling down on the formats that bring new followers',
          'Monthly review of what is working and what changes next',
        ],
        title: 'Growth ops',
      },
    ],
    deliverablesDescription:
      'The full Instagram growth loop inside your Genfeed workspace. Ask your connected agent to create and schedule approved content. You keep the account, the assets, and the data.',
    deliverablesTitle: 'What you get',
    faqDescription: SOCIAL_GROWTH_FAQ_DESCRIPTION,
    faqs: socialGrowthFaqs({
      audience:
        'Creators, founders, and consumer brands where Instagram drives sales, bookings, or community, and the account stalls because producing Reels every week is a production job nobody has time for.',
      platform: 'Instagram',
      refusedTactics:
        'buy followers, run engagement pods, or mass follow, unfollow, and DM',
      selfServe:
        'trend research, image and video generation, captions, scheduling, and analytics',
    }),
    faqTitle: 'Common questions',
    fitLabel: SOCIAL_GROWTH_FIT_LABEL,
    fitSignals: [
      'Your customers find you on Instagram, and the account is not posting enough to be found.',
      'You know Reels are the growth lever, but editing video every week does not fit your calendar.',
      'You want content that looks like your brand, not like a stock-template account.',
    ],
    heroAccent: 'Instagram',
    heroDescription:
      'Ask your existing agent for Instagram Reels, carousels, and captions from your product and brand context. Review the results in Genfeed, then schedule approved content and track its reach.',
    heroTitle: 'Grow your',
    includes: [
      'Instagram strategy and content pillars',
      'Visual and voice calibration',
      'Reels every week',
      'Carousels and feed images',
      'Trend and audio research in your niche',
      'Captions, CTAs, and hashtags',
      'Scheduling and publishing',
      'Monthly performance review',
    ],
    intro:
      'Instagram rewards accounts that ship Reels consistently, ride formats while they are moving, and make carousels people save. That is a small media team worth of work. Genfeed handles trend research, image and video generation, captions, scheduling, and analytics. Ask your connected agent for the next batch from your product updates, notes, or customer insights. Review the drafts in Genfeed before publishing.',
    metaDescription:
      'Create Instagram Reels, carousels, and captions with your existing AI agent. Review in Genfeed, schedule approved posts, and track reach.',
    metaTitle: 'AI Instagram Post Generator With Your Agent | Genfeed.ai',
    outcomes: [
      {
        description:
          'Reels, carousels, and images produced every week, without a shoot or an editor on payroll.',
        icon: Clapperboard,
        title: 'Reels without a studio',
      },
      {
        description:
          'Genfeed watches the formats and audio moving in your niche, so you post into a trend, not after it.',
        icon: TrendingUp,
        title: 'On Trend, Not Late',
      },
      {
        description:
          'Carousels and Reels built to be saved and shared, the signals that push posts to new accounts.',
        icon: Users,
        title: 'Reach beyond followers',
      },
    ],
    outcomesDescription:
      'Growth on Instagram comes from video volume, timing, and shareable posts. Those are the first three things to break when you are busy.',
    outcomesTitle: 'What this solves',
    process: agentLandingProcess(
      'Ask your agent for Instagram Reels, carousels, and captions from your product and brand context.',
    ),
    processDescription: SOCIAL_GROWTH_PROCESS_DESCRIPTION,
    processTitle: 'How it works',
    slug: 'instagram',
    title: 'Instagram growth with your agent',
  },
  {
    isAgentFirst: true,
    closingDescription:
      'Connect your agent and turn your next product update into content for TikTok. Review the drafts in Genfeed, then publish when you are ready.',
    closingTitle: 'Post Every Day Without Filming Every Day',
    deliverableBuckets: [
      {
        items: [
          'Positioning and content pillars for your niche',
          'Hook formats that work in your category',
          'Trending sounds and formats to ride',
          'Weekly themes tied to your launches and offers',
        ],
        title: 'Strategy',
      },
      {
        items: [
          'Short videos with hooks built for the first second',
          'Clips cut from your podcasts, calls, and long-form',
          'Photo carousels for the slideshow format',
          'Captions, on-screen text, and hashtags',
        ],
        title: 'Content',
      },
      {
        items: [
          'Scheduling around when your audience scrolls',
          'Tracking views, watch time, shares, and follows',
          'Doubling down on the hooks and formats that go wide',
          'Monthly review of what is working and what changes next',
        ],
        title: 'Growth ops',
      },
    ],
    deliverablesDescription:
      'The full TikTok growth loop inside your Genfeed workspace. Ask your connected agent to create and schedule approved content. You keep the account, the assets, and the data.',
    deliverablesTitle: 'What you get',
    faqDescription: SOCIAL_GROWTH_FAQ_DESCRIPTION,
    faqs: socialGrowthFaqs({
      audience:
        'Creators, founders, and consumer brands that know their audience is on TikTok but cannot sustain the daily video volume the algorithm rewards.',
      platform: 'TikTok',
      refusedTactics: 'buy followers or views, or run engagement pods',
      selfServe:
        'trend and sound research, video generation and clipping, captions, scheduling, and analytics',
    }),
    faqTitle: 'Common questions',
    fitLabel: SOCIAL_GROWTH_FIT_LABEL,
    fitSignals: [
      'Your audience is on TikTok and you are posting a few times a month when the algorithm wants daily.',
      'You have long-form footage, podcasts, or calls that never get cut into clips.',
      'You want videos that feel native to the feed, not like repurposed ads.',
    ],
    heroAccent: 'TikTok',
    heroDescription:
      'Turn product ideas and source footage into TikTok videos, slideshows, and captions with your existing agent. Review in Genfeed, schedule approved content, and see which hooks work.',
    heroTitle: 'Grow your',
    includes: [
      'TikTok strategy and content pillars',
      'Hook and voice calibration',
      'Daily short videos',
      'Clips from your long-form',
      'Trend and sound research',
      'Photo carousels',
      'Scheduling and publishing',
      'Monthly performance review',
    ],
    intro:
      'TikTok rewards accounts that post every day, test hooks fast, and jump on formats while they are still climbing. Almost nobody can film and edit at that pace. Genfeed handles trend research, video generation and clipping, captions, scheduling, and analytics. Ask your connected agent for the next batch from your product updates, notes, or customer insights. Review the drafts in Genfeed before publishing.',
    metaDescription:
      'Create TikTok videos, slideshows, and captions with your existing AI agent. Review in Genfeed, schedule approved posts, and track results.',
    metaTitle: 'AI TikTok Video Generator With Your Agent | Genfeed.ai',
    outcomes: [
      {
        description:
          'A daily queue of short videos and clips, without filming or editing every day.',
        icon: Film,
        title: 'Daily volume',
      },
      {
        description:
          'Genfeed watches the sounds and formats climbing in your niche, so you post into a trend, not after it.',
        icon: TrendingUp,
        title: 'On Trend, Not Late',
      },
      {
        description:
          'More hooks tested every week means you find the ones that break out of your follower base faster.',
        icon: Target,
        title: 'Hooks that get tested',
      },
    ],
    outcomesDescription:
      'Growth on TikTok comes from volume, timing, and testing hooks. Those are the first three things to break when you are busy.',
    outcomesTitle: 'What this solves',
    process: agentLandingProcess(
      'Ask your agent for TikTok short videos, slideshows, hooks, and captions from your source material.',
    ),
    processDescription: SOCIAL_GROWTH_PROCESS_DESCRIPTION,
    processTitle: 'How it works',
    slug: 'tiktok',
    title: 'TikTok growth with your agent',
  },
  {
    closingDescription:
      'Turn your next recording into Shorts, titles and descriptions in the Genfeed app. Review the drafts, then publish when you are ready.',
    closingTitle: 'Build The Channel Without Becoming An Editor',
    deliverableBuckets: [
      {
        items: [
          'Positioning and content pillars for your niche',
          'Topics people are already searching for',
          'A Shorts and long-form mix that feeds each other',
          'Weekly themes tied to your launches and news',
        ],
        title: 'Strategy',
      },
      {
        items: [
          'Shorts cut from your long-form, podcasts, and calls',
          'Long-form scripts and outlines',
          'Title and thumbnail concepts built for the click',
          'Descriptions, chapters, and tags',
        ],
        title: 'Content',
      },
      {
        items: [
          'Scheduling uploads on a steady cadence',
          'Tracking views, watch time, and subscribers',
          'Doubling down on the topics that bring subscribers',
          'Monthly review of what is working and what changes next',
        ],
        title: 'Growth ops',
      },
    ],
    deliverablesDescription:
      'The full YouTube growth loop inside your Genfeed workspace. Create content in the Genfeed app and schedule what you approve. You keep the channel, the assets, and the data.',
    deliverablesTitle: 'What you get',
    faqDescription: 'What to know before connecting your channel.',
    faqs: [
      {
        answer:
          'Founders, experts, and brands with things worth watching, where YouTube search could bring buyers for years, and the channel stalls because editing and packaging take longer than recording.',
        question: 'Who is this for?',
      },
      {
        answer:
          'In the Genfeed app. Connect your YouTube channel there, then use it for topic research, titles and descriptions, scheduling, and analytics. Shorts clipping works from files you upload or keep in your Library. YouTube is available only in the Genfeed app, not to outside agents.',
        question: 'Where do I work on my channel?',
      },
      {
        answer:
          'Yes. Give Genfeed your past videos, notes, and brand context. It uses that context to draft in your voice. You review and approve the content before publishing.',
        question: 'Will it sound like me?',
      },
      {
        answer:
          'No. You choose what publishes and send your own replies. Genfeed helps prepare drafts and schedule approved videos. We do not buy views or subscribers, or run sub-for-sub schemes.',
        question: 'Is this bots and fake engagement?',
      },
      {
        answer:
          'It depends on your niche, your starting point, and the content you publish. Genfeed does not promise subscriber counts. Use a steady cadence and review your channel analytics each week.',
        question: 'How fast will the channel grow?',
      },
      {
        answer:
          'Add your brand context once, then create drafts in the app and review the results. You choose the cadence and when to publish.',
        question: 'How much of my time does it take?',
      },
      {
        answer: `${SIGN_UP_OFFER} Generating and publishing run on credits or a plan. No sales call is required.`,
        question: 'How does pricing work?',
      },
    ],
    faqTitle: 'Common questions',
    fitLabel: SOCIAL_GROWTH_FIT_LABEL,
    fitSignals: [
      'Your buyers search YouTube for the problems you solve, and your channel is not showing up.',
      'You record long-form, podcasts, or webinars that never get turned into Shorts.',
      'You want a channel that compounds in search, not one upload a quarter.',
    ],
    heroAccent: 'YouTube channel',
    heroDescription:
      'Turn your recordings into YouTube Shorts, scripts, titles, and descriptions in the Genfeed app. Review each draft, schedule approved uploads, and track performance in one place.',
    heroTitle: 'Grow your',
    includes: [
      'YouTube strategy and content pillars',
      'Voice calibration',
      'Shorts every week',
      'Long-form scripts and outlines',
      'Search-driven topic research',
      'Titles, thumbnails, and descriptions',
      'Scheduling and publishing',
      'Monthly performance review',
    ],
    intro:
      'YouTube rewards channels that pick searchable topics, package them well, and feed the channel with Shorts between long-form uploads. The recording is the easy part; the editing and packaging are what stall most channels. Genfeed handles topic research, clipping, titles and descriptions, scheduling, and analytics. Start the next batch in the app from your recordings, notes, or customer insights, and review the drafts before publishing.',
    metaDescription:
      'Create YouTube Shorts, scripts, and descriptions in the Genfeed app. Review each draft, schedule approved uploads, and track results in one place.',
    metaTitle: 'YouTube Growth in the Genfeed App | Genfeed.ai',
    outcomes: [
      {
        description:
          'Every long-form video, podcast, or call becomes a week of Shorts that send viewers back to the channel.',
        icon: Play,
        title: 'Shorts from everything',
      },
      {
        description:
          'Topics based on questions people search for, drafted and scheduled on a steady cadence.',
        icon: Search,
        title: 'Found in search',
      },
      {
        description:
          'Titles and thumbnails worked as hard as the video, because the click decides whether anyone watches.',
        icon: ImageIcon,
        title: 'Packaging that gets clicked',
      },
    ],
    outcomesDescription:
      'Growth on YouTube comes from searchable topics, packaging, and a steady upload rhythm. Those are the first three things to break when you are busy.',
    outcomesTitle: 'What this solves',
    priceCtaHint: 'Approve before publishing',
    priceLabel: 'Work in the Genfeed app',
    process: [
      {
        description:
          'Sign in to the Genfeed app and connect your YouTube channel.',
        step: 'Connect',
      },
      {
        description:
          'Turn your source footage into Shorts and draft titles, descriptions, and scripts.',
        step: 'Draft',
      },
      {
        description:
          'Review the drafts. Refine the content and approve what you want to publish.',
        step: 'Review',
      },
      {
        description:
          'Schedule approved uploads, then check your channel analytics before the next batch.',
        step: 'Publish and learn',
      },
    ],
    processDescription:
      'You draft and review in the app. Genfeed schedules approved uploads and tracks the results.',
    processTitle: 'How it works',
    slug: 'youtube',
    title: 'YouTube growth in the Genfeed app',
  },
  {
    isAgentFirst: true,
    closingDescription:
      'Connect your agent and turn your next product update into content for Threads. Review the drafts in Genfeed, then publish when you are ready.',
    closingTitle: 'Show Up In The Conversation Every Day',
    deliverableBuckets: [
      {
        items: [
          'Positioning and content pillars for your niche',
          'Voice calibration from your past posts and notes',
          'Topics and conversations to show up in',
          'Weekly themes tied to your launches and news',
        ],
        title: 'Strategy',
      },
      {
        items: [
          'Daily text posts with a sharp point of view',
          'Multi-part posts built from your long-form',
          'Image and video carousels',
          'Reply drafts on relevant conversations',
        ],
        title: 'Content',
      },
      {
        items: [
          'Scheduling around when your audience is online',
          'Tracking views, replies, reposts, and follows',
          'Reviewing which topics earned the most replies and saves',
          'Monthly review of what is working and what changes next',
        ],
        title: 'Growth ops',
      },
    ],
    deliverablesDescription:
      'The full Threads growth loop inside your Genfeed workspace. Ask your connected agent to create and schedule approved content. You keep the account, the assets, and the data.',
    deliverablesTitle: 'What you get',
    faqDescription: SOCIAL_GROWTH_FAQ_DESCRIPTION,
    faqs: socialGrowthFaqs({
      audience:
        'Founders, creators, and brands that already have an Instagram audience or a point of view, and want to build on Threads while the platform is still early.',
      platform: 'Threads',
      refusedTactics:
        'buy followers, run engagement pods, or mass follow and unfollow',
      selfServe: 'trend research, drafting, scheduling, and analytics',
    }),
    faqTitle: 'Common questions',
    fitLabel: SOCIAL_GROWTH_FIT_LABEL,
    fitSignals: [
      'You have an Instagram audience or a point of view, and nothing on Threads to show for it.',
      'You know text-first platforms reward daily posting, and daily does not fit your calendar.',
      'You want to build on a platform while reach is still cheap.',
    ],
    heroAccent: 'Threads',
    heroDescription:
      'Turn your notes and product updates into Threads posts, carousels, and reply drafts with your existing agent. Review in Genfeed, schedule approved posts, and learn what resonates.',
    heroTitle: 'Grow on',
    includes: [
      'Threads strategy and content pillars',
      'Voice calibration',
      'Daily posts',
      'Image and video carousels',
      'Trend monitoring in your niche',
      'Reply drafts',
      'Scheduling and publishing',
      'Monthly performance review',
    ],
    intro:
      'Threads rewards accounts that post every day and join conversations while they are moving, and reach is still cheaper than on older platforms. Genfeed handles trend monitoring, drafting in your voice, carousels, scheduling, and analytics. Ask your connected agent for the next batch from your product updates, notes, or customer insights. Review the drafts in Genfeed before publishing.',
    metaDescription:
      'Create Threads posts, carousels, and reply drafts with your existing AI agent. Review in Genfeed, schedule approved posts, and track results.',
    metaTitle: 'Threads Growth With Your Agent | Genfeed.ai',
    outcomes: [
      {
        description:
          'A steady queue of posts and carousels, scheduled for when your audience is online.',
        icon: CalendarRange,
        title: 'A daily cadence',
      },
      {
        description:
          'Genfeed watches the conversations in your niche, so your takes land while the topic is still moving.',
        icon: TrendingUp,
        title: 'Timely, Not Late',
      },
      {
        description:
          'Draft replies to accounts in your space, then review and send each one yourself.',
        icon: MessageCircle,
        title: 'Reply drafts for active threads',
      },
    ],
    outcomesDescription:
      'Growth on Threads comes from consistency, timing, and conversation. Those are the first three things to break when you are busy.',
    outcomesTitle: 'What this solves',
    process: agentLandingProcess(
      'Ask your agent for Threads posts, carousels, and reply drafts from your notes and product updates.',
    ),
    processDescription: SOCIAL_GROWTH_PROCESS_DESCRIPTION,
    processTitle: 'How it works',
    slug: 'threads',
    title: 'Threads growth with your agent',
  },
  {
    isAgentFirst: true,
    closingDescription:
      'Connect your agent and turn your next product update into content for Facebook. Review the drafts in Genfeed, then publish when you are ready.',
    closingTitle: 'Keep Your Page Alive Without Babysitting It',
    deliverableBuckets: [
      {
        items: [
          'Positioning and content pillars for your audience',
          'Voice calibration from your past posts',
          'Topics your community reacts to and shares',
          'Weekly themes tied to your offers, events, and news',
        ],
        title: 'Strategy',
      },
      {
        items: [
          'Reels built for the Facebook feed',
          'Image posts and visual variations',
          'Link posts and announcements that drive clicks',
          'Captions and CTAs',
        ],
        title: 'Content',
      },
      {
        items: [
          'Scheduling to your Page on a steady cadence',
          'Tracking reach, reactions, shares, and clicks',
          'Reviewing which posts earned the most reactions and shares',
          'Monthly review of what is working and what changes next',
        ],
        title: 'Growth ops',
      },
    ],
    deliverablesDescription:
      'The full Facebook growth loop inside your Genfeed workspace. Ask your connected agent to create and schedule approved content. You keep the Page, the assets, and the data.',
    deliverablesTitle: 'What you get',
    faqDescription: SOCIAL_GROWTH_FAQ_DESCRIPTION,
    faqs: socialGrowthFaqs({
      audience:
        'Local businesses, service brands, and communities whose customers still live on Facebook, and whose Page goes quiet because nobody owns it.',
      platform: 'Facebook',
      refusedTactics:
        'buy Page likes, or run like farms and engagement-bait schemes',
      selfServe:
        'image and video generation, captions, scheduling to your Page, and analytics',
    }),
    faqTitle: 'Common questions',
    fitLabel: SOCIAL_GROWTH_FIT_LABEL,
    fitSignals: [
      'Your customers still find and check you on Facebook, and the Page has not posted in weeks.',
      'You need Reels and posts every week but have nobody to produce them.',
      'You want a Page that looks active and on-brand every time someone checks it.',
    ],
    heroAccent: 'Facebook Page',
    heroDescription:
      'Create Facebook Reels, image posts, and captions from your product updates and offers with your existing agent. Review in Genfeed, schedule approved posts to your Page, and track results.',
    heroTitle: 'Grow your',
    includes: [
      'Facebook strategy and content pillars',
      'Voice calibration',
      'Posts several times a week',
      'Reels and images',
      'Topic research for your audience',
      'Captions and CTAs',
      'Page scheduling and publishing',
      'Monthly performance review',
    ],
    intro:
      'Facebook still drives real customers for local and community brands, but only for Pages that post consistently and lean into Reels. Genfeed handles image and video generation, captions, scheduling, and analytics. Ask your connected agent for the next batch from your product updates, notes, or customer insights. Review the drafts in Genfeed before publishing.',
    metaDescription:
      'Create Facebook Reels, image posts, and captions with your existing AI agent. Review in Genfeed, schedule approved posts, and track results.',
    metaTitle: 'Facebook Growth With Your Agent | Genfeed.ai',
    outcomes: [
      {
        description:
          'A Page that posts several times a week, so everyone who checks you sees an active business.',
        icon: CalendarRange,
        title: 'A page that looks alive',
      },
      {
        description:
          'Reels drafted and scheduled every week in your brand style.',
        icon: Clapperboard,
        title: 'Consistent short-form video',
      },
      {
        description:
          'Posts written around questions and ideas your audience may want to pass on.',
        icon: Users,
        title: 'Posts worth sharing',
      },
    ],
    outcomesDescription:
      'Growth on Facebook comes from consistency, video, and shareable posts. Those are the first three things to break when you are busy.',
    outcomesTitle: 'What this solves',
    process: agentLandingProcess(
      'Ask your agent for Facebook Reels, image posts, and captions from your product updates and offers.',
    ),
    processDescription: SOCIAL_GROWTH_PROCESS_DESCRIPTION,
    processTitle: 'How it works',
    slug: 'facebook',
    title: 'Facebook growth with your agent',
  },
  {
    isAgentFirst: true,
    closingDescription:
      'Connect your agent and turn your next product update into content for Pinterest. Review the drafts in Genfeed, then publish when you are ready.',
    closingTitle: 'Turn Pinterest Into A Traffic Channel',
    deliverableBuckets: [
      {
        items: [
          'Keywords your buyers search on Pinterest',
          'Board structure around your products and topics',
          'Seasonal themes planned ahead of the search curve',
          'Visual direction that fits your brand',
        ],
        title: 'Strategy',
      },
      {
        items: [
          'Fresh pin images for every product and post',
          'Several design variations per link',
          'Keyword-rich titles and descriptions',
          'Destination links to your site, shop, or blog',
        ],
        title: 'Content',
      },
      {
        items: [
          'Scheduling pins to the right boards',
          'Tracking impressions, saves, and outbound clicks',
          'Doubling down on the pins that drive traffic',
          'Monthly review of what is working and what changes next',
        ],
        title: 'Growth ops',
      },
    ],
    deliverablesDescription:
      'The full Pinterest growth loop inside your Genfeed workspace. Ask your connected agent to create and schedule approved content. You keep the account, the assets, and the data.',
    deliverablesTitle: 'What you get',
    faqDescription: SOCIAL_GROWTH_FAQ_DESCRIPTION,
    faqs: socialGrowthFaqs({
      audience:
        'E-commerce brands, bloggers, and creators in visual niches (home, food, fashion, travel, design) where Pinterest search can send buyers to the site for months.',
      platform: 'Pinterest',
      refusedTactics:
        'buy followers, spam group boards, or mass follow and unfollow',
      selfServe:
        'keyword research, pin image generation, descriptions, scheduling to your boards, and analytics',
    }),
    faqTitle: 'Common questions',
    fitLabel: SOCIAL_GROWTH_FIT_LABEL,
    fitSignals: [
      'You sell or write about something visual, and Pinterest is sending you almost no traffic.',
      'You know Pinterest wants fresh pins every week, and designing them does not fit your calendar.',
      'You want traffic that keeps coming for months, not a post that dies in a day.',
    ],
    heroAccent: 'Pinterest traffic',
    heroDescription:
      'Ask your existing agent for Pinterest pin images, titles, and descriptions linked to your products or articles. Review in Genfeed, schedule approved pins, and track saves and outbound clicks.',
    heroTitle: 'Grow your',
    includes: [
      'Pinterest strategy and keyword map',
      'Visual calibration',
      'Fresh pins every week',
      'Design variations per link',
      'Seasonal planning',
      'Titles and descriptions',
      'Board scheduling and publishing',
      'Monthly performance review',
    ],
    intro:
      'Pinterest is a search engine that rewards fresh pins, good keywords, and consistency, and a pin can send clicks for months. Most brands stop after a few boards because designing pins every week is tedious. Genfeed handles keyword research, pin image generation, descriptions, scheduling, and analytics. Ask your connected agent for the next batch from your product updates, notes, or customer insights. Review the drafts in Genfeed before publishing.',
    metaDescription:
      'Create Pinterest pins, titles, and descriptions with your existing AI agent. Review in Genfeed, schedule approved pins, and track traffic.',
    metaTitle: 'Pinterest Growth With Your Agent | Genfeed.ai',
    outcomes: [
      {
        description:
          'Pins built around what your buyers type into Pinterest search, so they keep surfacing long after they go live.',
        icon: Search,
        title: 'Found in search',
      },
      {
        description:
          'Several fresh designs per product or post every week, without a designer on payroll.',
        icon: LayoutGrid,
        title: 'Fresh Pins, Every Week',
      },
      {
        description:
          'Every pin carries a destination link to your site, shop, or blog, with outbound clicks tracked in analytics.',
        icon: Target,
        title: 'Traffic, Not Vanity',
      },
    ],
    outcomesDescription:
      'Growth on Pinterest comes from keywords, fresh pins, and consistency. Those are the first three things to break when you are busy.',
    outcomesTitle: 'What this solves',
    process: agentLandingProcess(
      'Ask your agent for Pinterest pin images, titles, and descriptions linked to your products or articles.',
    ),
    processDescription: SOCIAL_GROWTH_PROCESS_DESCRIPTION,
    processTitle: 'How it works',
    slug: 'pinterest',
    title: 'Pinterest growth with your agent',
  },
];
