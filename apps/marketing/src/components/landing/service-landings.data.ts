import { SIGN_UP_OFFER, STARTER_PRICE } from '@data/app-links';
import { headlineTestLandingConfigs } from '@web-components/landing/headline-test-landings.data';
import { serviceOffering } from '@web-components/landing/service-offering.data';
import {
  agentLandingProcess,
  socialGrowthLandingConfigs,
} from '@web-components/landing/social-growth-landings.data';
import {
  BadgeCheck,
  CalendarRange,
  Clapperboard,
  FileText,
  Mic,
  Radio,
  Rocket,
  Sparkles,
  Users,
} from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';

type LandingIcon = ComponentType<
  SVGProps<SVGSVGElement> & { className?: string }
>;

export interface ServiceLandingFaq {
  question: string;
  answer: string;
}

export interface ServiceLandingCard {
  title: string;
  description: string;
  icon: LandingIcon;
}

export interface ServiceLandingBucket {
  title: string;
  items: string[];
}

/** One real source, such as a release note, and the drafts it could become. */
export interface ServiceLandingExample {
  title: string;
  description: string;
  source: { href: string; label: string; text: string };
  drafts: { format: string; body: string[] }[];
}

export interface ServiceLandingConfig {
  /** Product acquisition pages connect an existing agent; service offers book calls. */
  isAgentFirst?: boolean;
  /** One of the near-identical headline test pages: reachable, never indexed. */
  isHeadlineTest?: boolean;
  slug: string;
  title: string;
  metaTitle: string;
  metaDescription: string;
  heroTitle: string;
  heroAccent: string;
  heroDescription: string;
  intro: string;
  fitLabel: string;
  fitSignals: string[];
  outcomesTitle: string;
  outcomesDescription: string;
  outcomes: ServiceLandingCard[];
  deliverablesTitle: string;
  deliverablesDescription: string;
  deliverableBuckets: ServiceLandingBucket[];
  includes: string[];
  processTitle: string;
  processDescription: string;
  process: { step: string; description: string }[];
  faqTitle: string;
  faqDescription: string;
  faqs: ServiceLandingFaq[];
  closingTitle: string;
  closingDescription: string;
  /**
   * Optional engagement label shown in the hero pill.
   */
  priceLabel?: string;
  /** Secondary price line under {@link priceLabel}. */
  priceNote?: string;
  /** Hero pill CTA hint. Defaults to "Book a call to scope it". */
  priceCtaHint?: string;
  /** Shown under the intro when a page has something concrete to show. */
  example?: ServiceLandingExample;
}

const COMMON_SERVICE_PROCESS = serviceOffering.process;
const COMMON_SERVICE_INCLUDES = serviceOffering.includes;

export const serviceLandingConfigs: ServiceLandingConfig[] = [
  {
    closingDescription:
      'Book a call and we will look at your channels, your goals and whether this is the right fit.',
    closingTitle: 'If You Need Content Volume Without Building a Team',
    deliverableBuckets: [
      {
        items: [
          'Discovery in the first week',
          'A plan for the weeks after',
          'Platform-level publishing plan',
          'Monthly KPI review',
        ],
        title: 'Planning',
      },
      {
        items: [
          'Content every day',
          'Short-form video, images and scripts',
          'Hooks and captions',
          'Repurposed content from raw source material',
        ],
        title: 'Production',
      },
      {
        items: [
          'Publishing and calendar in Genfeed',
          'A weekly recap call',
          'Your own workspace, always visible',
          'Performance review and iteration',
        ],
        title: 'Operations',
      },
    ],
    deliverablesDescription: serviceOffering.description,
    deliverablesTitle: 'What you get',
    faqDescription: 'Direct answers before the call.',
    faqs: [
      {
        answer:
          'This is for founder-led companies, service businesses and operators who need consistent publishing without building an internal team.',
        question: 'Who is this for?',
      },
      {
        answer:
          'Week one is discovery and planning. After that we make and schedule content every day in Genfeed, hold a recap call every week and review the KPIs with you at the end of each month.',
        question: 'What does the service actually cover?',
      },
      {
        answer:
          'No. You can see everything that is planned and published in your own workspace, and you do not sign off on each post.',
        question: 'Do I approve every post?',
      },
      {
        answer: `${serviceOffering.priceLabel}, with a 3-month minimum. The retainer pays for the work. Ad budget and running costs such as generation and SEO are billed on top.`,
        question: 'What does pricing look like?',
      },
      {
        answer:
          'Yes. You get your own Genfeed workspace with the plan covered by the retainer. When we stop working together you keep the workspace and pay for it yourself.',
        question: 'Do I get my own workspace?',
      },
      {
        answer:
          'It starts with a booked call and a contract for your business. There is no self-serve plan and no checkout.',
        question: 'How do we start?',
      },
      {
        answer:
          'We review your current content bottlenecks, target output, channels, and fit. If it makes sense, we map the scope and the next steps.',
        question: 'What happens on the call?',
      },
    ],
    faqTitle: 'Common questions',
    fitLabel: 'Engagement fit',
    fitSignals: [
      'You need recurring content volume every month, not a one-off project.',
      'You want an operator who can take rough ideas and turn them into shipped content.',
      'You are replacing internal content coordination, fragmented freelancers, or inconsistent agency execution.',
    ],
    heroAccent: 'content with you',
    heroDescription: serviceOffering.description,
    heroTitle: 'We run your',
    includes: COMMON_SERVICE_INCLUDES,
    intro:
      'You bring the expertise, raw ideas and customer context. We make, schedule and publish the content with you inside Genfeed, so your brand shows up every day without another layer of internal coordination.',
    metaDescription: `${serviceOffering.name} content ${serviceOffering.priceLabel.toLowerCase()}, 3-month minimum. We run your content with you inside Genfeed. Book a call to get started.`,
    metaTitle: 'Done-With-You Content | Genfeed.ai',
    outcomes: [
      {
        description:
          'Turn founder insights, sales calls, customer questions, and product updates into a daily publishing system.',
        icon: FileText,
        title: 'Strategy into output',
      },
      {
        description:
          'Ship short-form video, images, scripts, hooks, captions, and publishing-ready assets without building an in-house team.',
        icon: Clapperboard,
        title: 'Multi-format production',
      },
      {
        description:
          'Keep a consistent voice across channels and track the KPIs every month.',
        icon: Mic,
        title: 'Consistent brand presence',
      },
    ],
    outcomesDescription:
      'Built for businesses that already know content matters but do not want to manage another internal function.',
    outcomesTitle: 'What this solves',
    process: COMMON_SERVICE_PROCESS,
    priceLabel: serviceOffering.priceLabel,
    priceNote: serviceOffering.priceNote,
    priceCtaHint: serviceOffering.cta,
    processDescription:
      'Book a call, then a week of discovery. After that, content every day, a recap call every week and a KPI review every month.',
    processTitle: 'How it works',
    slug: 'done-with-you',
    title: 'Done-with-you content',
  },
  {
    isAgentFirst: true,
    closingDescription:
      'Connect your agent and turn what you shipped into your next post. Review the draft in Genfeed before it publishes.',
    closingTitle: 'Founder-Led Content Without Founder-Led Production',
    deliverableBuckets: [
      {
        items: [
          'Founder voice and messaging calibration',
          'Topic bank from calls, notes, and product updates',
          'Weekly publishing themes',
          'Approval workflow built around your schedule',
        ],
        title: 'Message system',
      },
      {
        items: [
          'LinkedIn posts and threads',
          'Short-form founder videos',
          'Repurposed clips from calls or podcasts',
          'Supporting visuals and captions',
        ],
        title: 'Content output',
      },
      {
        items: [
          'Publishing schedule management',
          'Draft refinement with your agent',
          'Audience-response loop',
          'Iteration on themes that resonate',
        ],
        title: 'Execution',
      },
    ],
    deliverablesDescription:
      'Give your connected agent the notes, customer insights, and product updates you already have. Genfeed supplies the brand context, content tools, scheduling, and analytics.',
    deliverablesTitle: 'What your agent can create',
    faqDescription: 'What solo founders ask before connecting.',
    faqs: [
      {
        answer:
          'Solo founders who already build with Codex, Claude, or another agent and want to turn what they ship into content without adding a content team.',
        question: 'Who is this for?',
      },
      {
        answer:
          'Yes. Connect your existing agent to Genfeed and authorize your workspace. Ask it to draft content from the product context you already work with.',
        question: 'Can I use the agent I already work with?',
      },
      {
        answer:
          'Add your past posts, notes, and brand voice to Genfeed. Your agent uses that context, and you review the result before publishing.',
        question: 'Will this still sound like me?',
      },
      {
        answer:
          'Product updates, customer insights, voice notes, rough bullet points, previous posts, and recorded conversations all work.',
        question: 'What should I give my agent?',
      },
      {
        answer:
          'You choose what goes out and when. Review the draft, connect your social account when ready, and approve the content before scheduling or publishing.',
        question: 'Does it publish without my approval?',
      },
      {
        answer: `${SIGN_UP_OFFER} Generating and publishing run on credits or a plan. Connect your agent to the same workspace; no sales call is required.`,
        question: 'How does pricing work?',
      },
    ],
    faqTitle: 'Common questions',
    fitLabel: 'Good fit signals',
    fitSignals: [
      'Your audience buys because of founder expertise, perspective, or trust.',
      'You already have useful raw material trapped in calls, notes, or voice messages.',
      'Content is important, but the founder cannot be the production bottleneck anymore.',
    ],
    heroAccent: 'founder content',
    heroDescription:
      'Turn product updates, customer insights, and notes into content with the agent you already use. Genfeed keeps it on brand and ready for your review.',
    heroTitle: 'Your agent creates',
    includes: [
      'Founder voice positioning',
      'Topic extraction from source material',
      'LinkedIn-first content planning',
      'Video and text production',
      'Publishing coordination',
      'Draft review and refinement',
      'Feedback loop on audience response',
      'Monthly content planning',
    ],
    intro:
      'You already explain your product to your agent while you build. Connect it to Genfeed and ask it to turn that context into posts, visuals, or a launch thread. Keep building while the drafts land in your workspace for review.',
    metaDescription:
      'Founder content from your existing AI agent. Connect Codex, Claude, or another agent to Genfeed and turn product updates into drafts you approve.',
    metaTitle: 'Founder Content With Your Agent | Genfeed.ai',
    outcomes: [
      {
        description:
          'Extract strong content angles from calls, product updates, and rough founder notes.',
        icon: Sparkles,
        title: 'Capture the signal',
      },
      {
        description:
          'Turn those inputs into posts, videos, hooks, and content systems that feel founder-led instead of generic.',
        icon: Users,
        title: 'Keep the founder voice',
      },
      {
        description:
          'Publish consistently enough to build demand without the founder manually pushing every piece across the line.',
        icon: CalendarRange,
        title: 'Remove the bottleneck',
      },
    ],
    outcomesDescription:
      'For solo founders who want to build their product and their audience from the same agent workflow.',
    outcomesTitle: 'What this solves',
    process: agentLandingProcess(
      'Ask your agent to turn what you shipped into posts, visuals, or a launch thread in your voice.',
    ),
    processDescription:
      'Connect once, ask for a useful draft, review it, and publish on your terms.',
    processTitle: 'How it works',
    slug: 'founder-content',
    title: 'Founder content with your agent',
  },
  {
    closingDescription:
      'If you already have conversations worth repurposing, this is usually one of the fastest ways to create quality content volume.',
    closingTitle: 'Turn recorded conversations into published content',
    deliverableBuckets: [
      {
        items: [
          'Source-material review',
          'Angle extraction from episodes or calls',
          'Format planning by channel',
          'Publishing priority mapping',
        ],
        title: 'Extraction plan',
      },
      {
        items: [
          'Short-form clips',
          'Social posts and threads',
          'Article and newsletter drafts',
          'Captions, hooks, and snippets',
        ],
        title: 'Repurposed assets',
      },
      {
        items: [
          'Editorial sequencing',
          'Revision rounds',
          'Publishing coordination',
          'Topic-bank expansion from new recordings',
        ],
        title: 'Content engine',
      },
    ],
    deliverablesDescription:
      'A repurposing system that turns podcasts, webinars, interviews, and sales calls into a steady stream of usable marketing content.',
    deliverablesTitle: 'What you get',
    faqDescription: 'High-intent because the source material already exists.',
    faqs: [
      {
        answer:
          'Podcasts, webinars, interviews, customer conversations, internal recordings, sales calls, and other long-form audio or video sources.',
        question: 'What kind of source material works?',
      },
      {
        answer:
          'No. It is a repurposing and publishing system that extracts distribution-ready assets from material you already have.',
        question: 'Is this just clipping?',
      },
      {
        answer:
          'Video clips, text posts, articles, newsletters, and supporting copy can all be created from one source asset depending on your channels.',
        question: 'What content formats can come out of this?',
      },
      {
        answer:
          'Yes. The service is designed to turn a recurring stream of recordings into a repeatable content pipeline.',
        question: 'Can this run continuously?',
      },
      {
        answer:
          'Pricing depends on recording volume, output mix, and the intensity of editorial refinement needed.',
        question: 'How is pricing handled?',
      },
      {
        answer:
          'We review the source material, target channels, publishing goals, and whether the content opportunity is large enough to justify the engagement.',
        question: 'What happens on the call?',
      },
    ],
    faqTitle: 'Common questions',
    fitLabel: 'Strong fit signals',
    fitSignals: [
      'You already record good conversations but do not fully exploit them.',
      'Your team lacks the editorial bandwidth to repurpose long-form content.',
      'You want more output without starting from a blank page every week.',
    ],
    heroAccent: 'podcast content',
    heroDescription:
      'We turn podcasts, webinars, interviews, and recorded conversations into clips, posts, articles, and publishing-ready assets.',
    heroTitle: 'We run your',
    includes: [
      'Source-material analysis',
      'Topic and clip extraction',
      'Multi-format repurposing',
      'Copywriting and packaging',
      'Publishing coordination',
      'Revision rounds',
      'Recurring editorial planning',
      'Content calendar management',
    ],
    intro:
      'Most teams do not need more ideas. They need a system that squeezes more value out of conversations they already had.',
    metaDescription:
      'Podcast-to-content service. Turn podcasts, webinars, and recorded conversations into clips, posts, and articles.',
    metaTitle: 'Podcast To Content Service | Genfeed.ai',
    outcomes: [
      {
        description:
          'Extract multiple high-signal content angles from one long-form recording.',
        icon: Radio,
        title: 'More signal per recording',
      },
      {
        description:
          'Publish across channels without rebuilding the message from scratch every time.',
        icon: Clapperboard,
        title: 'Multi-channel repurposing',
      },
      {
        description:
          'Build a content engine around material you are already producing anyway.',
        icon: CalendarRange,
        title: 'Compounding output',
      },
    ],
    outcomesDescription:
      'If you are already creating conversations worth listening to, this service turns them into a much larger content surface area.',
    outcomesTitle: 'What this solves',
    process: COMMON_SERVICE_PROCESS,
    processDescription:
      'The service model stays the same, but the source material starts with recordings instead of blank-page ideation.',
    processTitle: 'How it works',
    slug: 'podcast-to-content',
    title: 'Podcast to content service',
  },
  {
    closingDescription: `Pick the last thing you shipped and start there. ${SIGN_UP_OFFER}`,
    closingTitle: 'Show people what you shipped',
    deliverableBuckets: [
      {
        items: [
          'Short videos for TikTok, Reels and Shorts',
          'Product demos with voiceover and captions',
          'Images and covers in your brand style',
        ],
        title: 'Videos and images',
      },
      {
        items: [
          'Announcement posts for X and LinkedIn',
          'Threads that explain what changed and why',
          'Follow-up posts for the days after',
        ],
        title: 'Posts',
      },
      {
        items: [
          'The story behind the release',
          'How-to guides for a new feature',
          'Newsletter issues for your readers',
        ],
        title: 'Articles and newsletters',
      },
    ],
    deliverablesDescription:
      'Choose the formats that suit the release. You pay for what you make.',
    deliverablesTitle: 'What you can make',
    example: {
      description:
        'This line is from our own release notes. We wrote the drafts below for this page, to show how one change can become a post, a video and an article.',
      drafts: [
        {
          body: [
            'Genfeed can now require a person to approve every post.',
            'Turn it on for a brand and nothing goes out until someone on your team says yes. Even when an AI agent asks to publish.',
          ],
          format: 'Post',
        },
        {
          body: [
            'Hook: “Your AI agent wants to post. Should it ask first?”',
            'Show: the agent tries to publish, and the post waits for approval.',
            'Close: “Nothing goes out until you say yes.”',
          ],
          format: 'Short video',
        },
        {
          body: [
            'How to let AI write your posts and still have the last word',
            'What can go wrong, who should approve, and how to set it up for your brand.',
          ],
          format: 'Article',
        },
      ],
      source: {
        href: 'https://github.com/genfeedai/genfeed.ai/pull/13334',
        label: 'Release v0.3.22',
        text: 'Let a brand require a person to approve every post',
      },
      title: 'One release, three pieces of content',
    },
    faqDescription: 'What to know before your next release.',
    faqs: [
      {
        answer:
          'No. A new feature, a fix people asked for or a product demo is enough to start. You can come back every time you ship.',
        question: 'Do I need a big launch?',
      },
      {
        answer:
          'Your website, so Genfeed can set up your brand, and a few lines about what you shipped. Release notes, screenshots and demo recordings help.',
        question: 'What do I need to get started?',
      },
      {
        answer:
          'By default, drafts wait for your review. You can also turn on “A person must approve every post” for your brand, so every channel needs a yes in Genfeed.',
        question: 'Will anything publish without my approval?',
      },
      {
        answer: `${SIGN_UP_OFFER} After that, you pay for what you make. Video costs more than text or images, and you see the cost before you generate.`,
        question: 'How much does it cost?',
      },
      {
        answer: `Yes. With Done with you, we run your content with you inside Genfeed, ${serviceOffering.priceLabel.toLowerCase()} with a 3-month minimum. Book a call to see if it fits.`,
        question: 'Can you do it for me?',
      },
    ],
    faqTitle: 'Common questions',
    fitLabel: 'Made for you if',
    fitSignals: [
      'You built an app and few people know it exists.',
      'You ship every week but only post on launch day.',
      'You would rather build than write posts and edit videos.',
    ],
    heroAccent: 'Now show it.',
    heroDescription:
      'Turn your app into videos, posts and articles that look like your brand. Approve them, and Genfeed publishes.',
    heroTitle: 'You shipped it.',
    includes: [
      'Your voice and visual style',
      'Edit every draft',
      'Schedule to your channels',
      'See how each post did',
    ],
    intro:
      'Every release gives you something to say. Tell Genfeed what changed, and it prepares the content while you build the next thing.',
    metaDescription:
      'Turn your app launch or latest release into videos, posts and articles that look like your brand. Approve the drafts, and Genfeed publishes them.',
    metaTitle: 'Launch Content for What You Ship | Genfeed.ai',
    outcomes: [
      {
        description:
          'Start from the feature, fix or demo you already have. No blank page.',
        icon: Rocket,
        title: 'Start with what you shipped',
      },
      {
        description:
          'Your voice, colors and product stay the same in every video, post and article.',
        icon: BadgeCheck,
        title: 'Keep it on brand',
      },
      {
        description:
          'Schedule posts for launch day and the weeks after, so the account does not go quiet.',
        icon: CalendarRange,
        title: 'Keep going after launch day',
      },
    ],
    outcomesDescription:
      'Building the app was the hard part. Telling people about it should not take another week.',
    outcomesTitle: 'From release to content',
    priceCtaHint: 'Approve before publishing',
    priceLabel: `Start with ${STARTER_PRICE}`,
    process: [
      {
        description: 'Add your website. Genfeed reads your style and voice.',
        step: 'Set up your brand',
      },
      {
        description: 'Paste your release notes or describe the change.',
        step: 'Say what shipped',
      },
      {
        description: 'Edit the drafts and keep the ones you like.',
        step: 'Review',
      },
      {
        description: 'Post now or schedule to your connected channels.',
        step: 'Publish',
      },
    ],
    processDescription: 'Four steps, and you decide what goes out.',
    processTitle: 'How it works',
    slug: 'launch',
    title: 'Launch',
  },
  ...socialGrowthLandingConfigs,
  ...headlineTestLandingConfigs,
];

export const serviceLandingConfigBySlug = Object.fromEntries(
  serviceLandingConfigs.map((config) => [config.slug, config]),
) satisfies Record<string, ServiceLandingConfig>;

export const serviceLandingSlugs = serviceLandingConfigs.map(
  (config) => config.slug,
);
