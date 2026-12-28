import { getIntegrationBySlug } from '@data/integrations.data';
import { MCP_CHANNEL_SLUGS } from '@data/mcp-channels.data';
import type { PlanTier } from '@genfeedai/pricing';

export interface Product {
  slug: string;
  name: string;
  tagline: string;
  /**
   * SERP title, brand suffix excluded. `name | tagline` blew past the 60-char
   * budget on the longer taglines, so those products spell the title out here.
   */
  seoTitle?: string;
  headline: string;
  description: string;
  icon: string;
  category: string;
  features: {
    title: string;
    description: string;
    icon: string;
  }[];
  benefits: {
    problem: string;
    solution: string;
  }[];
  useCases: {
    title: string;
    description: string;
    example: string;
  }[];
  targetAudience: string[];
  integrations?: string[];
  /** Pages that go deeper on this product, shown under its audience card. */
  relatedLinks?: { description: string; href: string; label: string }[];
  pricing: {
    /** Stable tier id; the display name is resolved via getPlanLabel at render. */
    recommended: PlanTier;
    why: string;
  };
  librarySections?: {
    title: string;
    description?: string;
    agents: {
      name: string;
      description: string;
    }[];
  }[];
  relatedProducts: string[];
  cta: string;
  /** The CTA opens the agent connect dialog instead of sign-up. */
  opensAgentConnect?: boolean;
  /** Final-CTA body copy, authored per product. Defaults to a generic line. */
  ctaBody?: string;
  githubUrl?: string;
  status?: 'alpha' | 'beta' | 'coming-soon' | 'available';
}

export const products: Product[] = [
  {
    benefits: [
      {
        problem:
          'Operating every Genfeed capability through separate surfaces slows work down',
        solution:
          'One agent interface can operate content, publishing, workflows, and follow-up actions from a single command loop',
      },
      {
        problem: 'Autonomous work often feels unpredictable and hard to trust',
        solution:
          'Agents trigger deterministic workflows, scheduled runs, and quality checks with inspectable execution',
      },
      {
        problem: 'Different channels need different operating behaviors',
        solution:
          'Use specialized agents for chat, DMs, replies, workflows, and content generation without switching systems',
      },
      {
        problem:
          'Scaling output means coordinating generation, review, and publishing continuously',
        solution:
          'Agents can run autonomously on schedules, generate ingredients, rate outputs, and hand execution to workflows',
      },
    ],
    category: 'Agent System',
    cta: 'Open Agent Library',
    description:
      'Operate Genfeed through a unified agent interface. Use specialized agents for social engagement, workflow orchestration, and content production, then let them trigger deterministic workflows on demand or on schedule.',
    features: [
      {
        description:
          'A single interface for operating Genfeed products, content systems, and automation without jumping between tools.',
        icon: '',
        title: 'Unified agent interface',
      },
      {
        description:
          'Agents can autonomously trigger deterministic workflows, scheduled runs, generation loops, and rating passes.',
        icon: '',
        title: 'Autonomous execution',
      },
      {
        description:
          'Choose from specialized agents for YouTube chat (only in the Genfeed app), scheduled Twitch messages, Instagram DMs, X replies, workflow orchestration, and content production.',
        icon: '',
        title: 'Agent library',
      },
      {
        description:
          'Every agent can hand off to deterministic workflows when you need explicit triggers, step logic, and controlled execution.',
        icon: '',
        title: 'Workflow triggering',
      },
    ],
    headline: 'A Unified Agent System for Deterministic AI Work',
    icon: '',
    integrations: [
      'X/Twitter',
      'Instagram',
      'Twitch',
      'YouTube',
      'Articles',
      'Newsletters',
      'Deterministic Workflows',
    ],
    librarySections: [
      {
        agents: [
          {
            description:
              'Send scheduled link drops and prompts in Twitch chat.',
            name: 'Twitch Chat Agent',
          },
          {
            description:
              'Post to your YouTube live chat when you press send, only in the Genfeed app.',
            name: 'YouTube Chat Agent',
          },
          {
            description:
              'Manage Instagram DMs, trigger follow-ups, and route high-intent conversations.',
            name: 'Instagram DM Agent',
          },
          {
            description:
              'Draft and route X replies with review and escalation paths.',
            name: 'X Reply Agent',
          },
        ],
        description:
          'Agents that handle real-time conversations, moderation, and outbound engagement.',
        title: 'Social / engagement agents',
      },
      {
        agents: [
          {
            description:
              'Trigger workflows from natural-language requests and pass the right context into execution.',
            name: 'Workflow Trigger Agent',
          },
          {
            description:
              'Monitor running workflows, inspect outputs, and escalate or retry based on deterministic conditions.',
            name: 'Workflow Coordination Agent',
          },
          {
            description:
              'Schedule recurring workflow runs for generation and publishing, with review steps where you add them.',
            name: 'Scheduled Execution Agent',
          },
        ],
        description:
          'Agents that orchestrate and supervise deterministic workflow execution.',
        title: 'Workflow agents',
      },
      {
        agents: [
          {
            description:
              'Generate, revise, and queue Instagram content using your existing brand and workflow setup.',
            name: 'Instagram Content Agent',
          },
          {
            description:
              'Create X posts and threads, then pass them into publishing or review workflows.',
            name: 'X Content Agent',
          },
          {
            description:
              'Draft, structure, and refine long-form articles with workflow-backed quality gates.',
            name: 'Article Agent',
          },
          {
            description:
              'Plan and generate newsletters, then route them into deterministic approval and send flows.',
            name: 'Newsletter Agent',
          },
        ],
        description:
          'Agents specialized for generating channel-specific content with autonomous follow-through.',
        title: 'Content agents',
      },
    ],
    name: 'Hire Agents',
    pricing: {
      recommended: 'scale',
      why: 'Includes the full agent library, autonomous scheduled execution, and the workflow capacity needed to run deterministic agentic systems in production.',
    },
    relatedProducts: ['mcp', 'chatgpt'],
    slug: 'hire-agents',
    tagline: 'One interface, many agents, deterministic execution',
    targetAudience: [
      'Solo creators and founders running a daily content cadence',
      'Operators running multiple Genfeed products',
      'Teams that want autonomous execution without losing control',
      'Growth and engagement teams managing conversations at scale',
      'Content teams coordinating generation and publishing',
      'Agencies building repeatable agent-driven systems',
    ],
    useCases: [
      {
        description:
          'Run a unified command layer across Genfeed without touching separate tools for every task',
        example:
          'Tell the agent to generate ingredients, route them into workflows, rate outputs, and publish the approved result',
        title: 'Unified operations',
      },
      {
        description:
          'Handle live and asynchronous engagement with specialized agents',
        example:
          'A Twitch agent posts scheduled prompts while X and Instagram agents handle replies and DMs from the same operating layer',
        title: 'Engagement coverage',
      },
      {
        description:
          'Schedule autonomous execution that still runs through deterministic steps',
        example:
          'A scheduled content agent generates X posts and newsletter drafts nightly, then triggers workflow-based review and publishing steps',
        title: 'Autonomous agentic loops',
      },
    ],
  },
  {
    benefits: [
      {
        problem: 'Switching between ChatGPT and Genfeed to check stats',
        solution:
          'View Genfeed dashboards directly in ChatGPT without switching apps',
      },
      {
        problem: 'Missing trending topics while working in ChatGPT',
        solution:
          'Access real-time social trends without leaving your workflow',
      },
      {
        problem: 'Want to check credits and usage quickly',
        solution:
          'Quick access to account stats and remaining generation credits',
      },
      {
        problem: 'Need to preview content while planning',
        solution: 'View your recent Genfeed content directly in ChatGPT',
      },
    ],
    category: 'Integration',
    cta: 'Connect ChatGPT',
    description:
      'Access your Genfeed analytics, credits, and trending topics directly from ChatGPT. Monitor your workspace without leaving your chat interface.',
    features: [
      {
        description:
          'View your Genfeed credits, usage stats, and analytics from ChatGPT.',
        icon: '',
        title: 'Dashboard access',
      },
      {
        description:
          "See what's trending across social platforms without leaving ChatGPT.",
        icon: '',
        title: 'Trending topics',
      },
      {
        description:
          'Preview your Genfeed videos, images, and articles in ChatGPT.',
        icon: '',
        title: 'Content preview',
      },
      {
        description:
          'Check your publishing schedule, recent activity, and performance metrics.',
        icon: '',
        title: 'Quick stats',
      },
    ],
    headline: 'View Genfeed Dashboards in ChatGPT',
    icon: '',
    integrations: ['ChatGPT', 'OpenAI API'],
    name: 'ChatGPT Integration',
    opensAgentConnect: true,
    pricing: {
      recommended: 'pro',
      why: 'Included on every plan with per-minute API rate limits. Spend credits only on what you generate.',
    },
    relatedProducts: ['mcp', 'hire-agents'],
    seoTitle: 'ChatGPT Integration for Genfeed',
    slug: 'chatgpt',
    tagline: 'Access Genfeed data from ChatGPT',
    targetAudience: [
      'ChatGPT power users',
      'Content creators using AI',
      'Marketers who live in ChatGPT',
      'Developers building workflows',
      'Teams preferring chat interfaces',
    ],
    useCases: [
      {
        description: 'Start a content brief from a ChatGPT conversation',
        example:
          '"Create 5 TikTok videos about AI trends and schedule for this week" → Waiting for your approval',
        title: 'Quick content creation',
      },
      {
        description: 'Execute complex multi-step workflows with one prompt',
        example:
          '"Generate article about AI, create Twitter thread from it, schedule both" → Automated',
        title: 'Workflow chaining',
      },
      {
        description: 'Manage Genfeed while working in ChatGPT',
        example:
          'Brainstorming in ChatGPT → "Post this as tweet" → Draft waiting for your approval',
        title: 'Hands-free management',
      },
    ],
  },
  {
    benefits: [
      {
        problem: 'Your AI agent can write a post but cannot publish it',
        solution:
          'Genfeed MCP gives the agent real tools: generate media, schedule, publish, and read analytics',
      },
      {
        problem: 'Every agent needs its own custom integration',
        solution:
          'Connect Claude, ChatGPT, Codex, Cursor or any MCP client to the same server, with the same tools',
      },
      {
        problem: 'Pasting API keys into chats and config files',
        solution:
          'Browser OAuth by default. Scoped API keys stay an advanced fallback for clients without OAuth',
      },
      {
        problem: 'An agent publishing something you never saw',
        solution: 'Drafts wait in review before they go to a connected channel',
      },
    ],
    category: 'Developer Tools',
    cta: 'Connect Agent',
    description:
      'Connect any AI agent to Genfeed with the Model Context Protocol. Browser OAuth and tools to draft, schedule, publish and measure content and media.',
    features: [
      {
        description:
          'Hosted Streamable HTTP server at https://mcp.genfeed.ai/mcp. No local install.',
        icon: '',
        title: 'One hosted endpoint',
      },
      {
        description:
          'Sign in and approve access in the browser. No API key in chats or config files.',
        icon: '',
        title: 'Browser OAuth',
      },
      {
        description:
          'Generate images and video, draft posts, schedule, and publish to connected channels.',
        icon: '',
        title: 'Create and Publish',
      },
      {
        description:
          'Read performance data and run the workflows your account is allowed to use.',
        icon: '',
        title: 'Analytics and Workflows',
      },
      {
        description:
          'Every connection gets the tools its role may call, in one short list. There is no query string to set.',
        icon: '',
        title: 'One tool list per role',
      },
      {
        description:
          'Posts wait for your review by default. Workflows and channel auto-publish can publish directly when you turn them on.',
        icon: '',
        title: 'Review gates',
      },
    ],
    headline: 'Connect Any AI Agent to Genfeed',
    icon: '',
    integrations: [
      'Claude',
      'Claude Code',
      'ChatGPT',
      'Codex',
      'Cursor',
      'Gemini',
      'Meta Muse',
      'Grok Bot',
    ],
    name: 'MCP Server',
    opensAgentConnect: true,
    pricing: {
      recommended: 'pro',
      why: 'MCP access comes with every plan. Tool calls have no usage cap, only a standard per-minute rate limit; agents spend credits on what they generate.',
    },
    relatedLinks: [
      {
        description:
          'Call Genfeed from your own code: REST, CLI and MCP, with a quick start and the API reference.',
        href: '/developers',
        label: 'Developer hub',
      },
      ...MCP_CHANNEL_SLUGS.map((channel) => ({
        description: `What an agent can do on ${getIntegrationBySlug(channel)?.name ?? channel} through Genfeed, and its limits.`,
        href: `/mcp/${channel}`,
        label: `${getIntegrationBySlug(channel)?.name ?? channel} MCP server`,
      })),
    ],
    relatedProducts: ['chatgpt', 'hire-agents'],
    seoTitle: 'MCP Server: Connect Any AI Agent to Genfeed',
    slug: 'mcp',
    tagline: 'Your content workspace, connected to your agent',
    targetAudience: [
      'AI engineers building agents',
      'Developers creating automations',
      'Teams using Claude/ChatGPT',
      'Companies building AI workflows',
      'Tech-savvy content creators',
    ],
    useCases: [
      {
        description:
          'Schedule posts from the terminal with Claude Code or Codex',
        example:
          '"Turn this changelog into five X posts and schedule them tomorrow" → Drafts in review → Approved → Scheduled',
        title: 'Coding agents',
      },
      {
        description: 'Create content from chat in Claude, ChatGPT, or Gemini',
        example:
          '"Make a vertical product video for TikTok" → Generated with brand context → Held for review',
        title: 'Chat assistants',
      },
      {
        description: 'Let Meta Muse or Grok Bot run recurring content routines',
        example:
          'Weekly routine drafts LinkedIn posts from your blog → You approve → Genfeed publishes',
        title: 'Personal agents',
      },
    ],
  },
  {
    benefits: [
      {
        problem: 'Managing approvals and content on mobile devices',
        solution:
          'Mobile app companion to approve, review, and share content from anywhere',
      },
      {
        problem: 'Missed approvals when away from desktop',
        solution:
          'Get notifications and approve content instantly on iOS or Android',
      },
      {
        problem: 'Cannot preview content on mobile',
        solution:
          'View and approve videos, images, and articles directly on your phone',
      },
      {
        problem: 'Limited mobile access to Genfeed features',
        solution:
          'Experimental mobile app with approvals, notifications, and content preview',
      },
    ],
    category: 'Mobile',
    cta: 'Join Alpha',
    ctaBody: 'Join the alpha and approve, review and publish from your phone.',
    description:
      'Experimental mobile companion for Genfeed.ai, built from source. Approve content and manage your workspace. Not in the app stores yet.',
    features: [
      {
        description:
          'Approve or reject content directly from your mobile device with one tap.',
        icon: '',
        title: 'Content approvals',
      },
      {
        description:
          'Receive real-time notifications for approvals, publishing, and workspace activity.',
        icon: '',
        title: 'Push notifications',
      },
      {
        description:
          'Preview videos, images, and articles before approving them for publication.',
        icon: '',
        title: 'Content preview',
      },
      {
        description:
          'Built with React Native and Expo for iOS and Android. Open source and customizable.',
        icon: '',
        title: 'Cross-Platform',
      },
    ],
    headline: 'Genfeed mobile companion',
    icon: '',
    integrations: ['Genfeed API', 'Expo', 'React Native'],
    name: 'Mobile App',
    pricing: {
      recommended: 'payg',
      why: 'Experimental open-source app, not in the app stores yet. Build it from source and use it with any Genfeed account.',
    },
    relatedProducts: ['extension', 'docs', 'mcp'],
    seoTitle: 'Mobile App: Approve & Publish On the Go',
    slug: 'mobile',
    status: 'alpha',
    tagline: 'Manage Genfeed from your mobile device',
    targetAudience: [
      'Content creators on the go',
      'Managers who approve content',
      'Teams working remotely',
      'Anyone who needs mobile access',
      'Users who want notifications',
    ],
    useCases: [
      {
        description: 'Approve content approvals while away from your desk',
        example:
          'Receiving approval notification → Review content on phone → Approve instantly',
        title: 'Mobile approvals',
      },
      {
        description:
          'Stay updated on your content performance and publishing schedule',
        example:
          'Get push notifications → See what published → Check performance → All on mobile',
        title: 'Stay connected',
      },
      {
        description: 'Quick content previews and sharing from mobile',
        example:
          'Content ready → Preview on phone → Share directly to social media',
        title: 'Quick actions',
      },
    ],
  },
  {
    benefits: [
      {
        problem: 'Missing documentation for Genfeed features and integrations',
        solution:
          'Comprehensive open-source documentation for all Genfeed products',
      },
      {
        problem: 'Hard to find API examples and integration guides',
        solution: 'Complete API documentation with code examples and tutorials',
      },
      {
        problem: 'Unclear how to customize or extend Genfeed',
        solution:
          'Developer guides, architecture docs, and contribution guidelines',
      },
      {
        problem: 'Outdated or incomplete documentation',
        solution: 'Open-source docs you can contribute to and improve',
      },
    ],
    category: 'Documentation',
    cta: 'View on GitHub',
    ctaBody:
      'Read the guides and API reference, or contribute fixes on GitHub.',
    description:
      'API references, integration guides, self-hosting instructions, and step-by-step tutorials for every Genfeed product. Open source and community-driven.',
    features: [
      {
        description:
          'Comprehensive guides covering all Genfeed products, features, and integrations.',
        icon: '',
        title: 'Complete documentation',
      },
      {
        description:
          'API references with code examples, request/response formats, and authentication.',
        icon: '',
        title: 'API documentation',
      },
      {
        description:
          'Step-by-step tutorials for common workflows and integrations.',
        icon: '',
        title: 'Tutorials & guides',
      },
      {
        description:
          'Built with Nextra. Open source and open to community contributions.',
        icon: '',
        title: 'Open source',
      },
    ],
    githubUrl: 'https://github.com/genfeedai/genfeed.ai/tree/master/apps/docs',
    headline: 'Genfeed.ai documentation',
    icon: '',
    integrations: ['Nextra', 'Next.js'],
    name: 'Documentation',
    pricing: {
      recommended: 'payg',
      why: 'Documentation is free and open source. Community contributions welcome.',
    },
    relatedProducts: ['mcp', 'extension'],
    seoTitle: 'Documentation: Guides & API Reference',
    slug: 'docs',
    tagline: 'Complete documentation for Genfeed.ai',
    targetAudience: [
      'Developers integrating Genfeed',
      'Users learning the platform',
      'Contributors to open-source projects',
      'Technical content creators',
      'Anyone building with Genfeed',
    ],
    useCases: [
      {
        description: 'Find API endpoints, authentication, and code examples',
        example:
          'Need to integrate Genfeed API → Check docs → Copy example code → Implement',
        title: 'API integration',
      },
      {
        description: 'Learn how to use Genfeed features effectively',
        example:
          'New to platform → Read tutorials → Follow guides → Master features',
        title: 'Learning resources',
      },
      {
        description: 'Contribute improvements and fixes to documentation',
        example:
          'Found documentation error → Submit PR → Help improve docs for everyone',
        title: 'Community contribution',
      },
    ],
  },
  {
    benefits: [
      {
        problem: 'Missing Genfeed features when browsing social media',
        solution:
          'Chrome extension brings Genfeed capabilities directly to your browser',
      },
      {
        problem: 'Switching between browser and Genfeed to generate content',
        solution:
          'Generate and publish content directly from any webpage you are viewing',
      },
      {
        problem: 'Cannot quickly save inspiration from social media',
        solution:
          'One-click save of posts, images, and videos to your Genfeed workspace',
      },
      {
        problem: 'Limited integration with browser workflows',
        solution:
          'Full Genfeed Studio and Publishing features accessible as a browser extension',
      },
    ],
    category: 'Browser Extension',
    cta: 'Get started with Genfeed',
    ctaBody:
      'Use your Genfeed account to save sources and write posts as you browse.',
    description:
      'Chrome extension for Genfeed.ai. Generate content, publish to social media, and manage your workspace directly from your browser.',
    features: [
      {
        description:
          'Access Genfeed Studio to generate videos, images, and music from any webpage.',
        icon: '',
        title: 'In-browser generation',
      },
      {
        description:
          'Publish content directly to social media platforms without leaving your browser.',
        icon: '',
        title: 'Quick publishing',
      },
      {
        description:
          'Save interesting posts, images, and videos to your Genfeed workspace with one click.',
        icon: '',
        title: 'Inspiration saving',
      },
      {
        description:
          'Available on the Chrome Web Store for Chrome, Brave, and other Chromium browsers. The extension is open source in the Genfeed repository.',
        icon: '',
        title: 'Chrome extension',
      },
    ],
    headline: 'Genfeed Chrome extension',
    icon: '',
    integrations: ['Chrome Browser', 'Genfeed API', 'Plasmo Framework'],
    name: 'Chrome Extension',
    pricing: {
      recommended: 'payg',
      why: 'Open-source Chrome extension. Free to install and use with any Genfeed account.',
    },
    relatedLinks: [
      {
        description: 'Install the free Genfeed extension in your browser.',
        href: 'https://chromewebstore.google.com/detail/genfeedai/pelohjljpeloeegeldcdeejlkdogkpnd',
        label: 'Get Genfeed on the Chrome Web Store',
      },
    ],
    relatedProducts: ['mobile', 'docs'],
    slug: 'extension',
    status: 'available',
    tagline: 'Genfeed in your browser',
    targetAudience: [
      'Chrome browser users',
      'Content creators browsing social media',
      'Users who want quick access',
      'People who want inspiration saving',
      'Anyone who wants browser integration',
    ],
    useCases: [
      {
        description: 'Generate content inspired by what you see while browsing',
        example:
          'See interesting tweet → Click extension → Generate similar content → Publish',
        title: 'Inspiration to Creation',
      },
      {
        description: 'Save posts and content to your workspace for later',
        example:
          'Find great example → Save to Genfeed → Reference later when creating',
        title: 'Content saving',
      },
      {
        description: 'Publish content without leaving your current webpage',
        example:
          'Generate content → Publish to multiple platforms → All from extension',
        title: 'Quick publishing',
      },
    ],
  },
];

export function getProductBySlug(slug: string): Product | undefined {
  return products.find((p) => p.slug === slug);
}

export function getAllProductSlugs(): string[] {
  return products.map((p) => p.slug);
}

export function getRelatedProducts(currentSlug: string): Product[] {
  const product = getProductBySlug(currentSlug);
  if (!product) {
    return [];
  }

  const relatedProducts: Product[] = [];

  for (const slug of product.relatedProducts) {
    const relatedProduct = getProductBySlug(slug);

    if (relatedProduct) {
      relatedProducts.push(relatedProduct);
    }
  }

  return relatedProducts;
}

export function getOpenSourceProducts(): Product[] {
  return products.filter((p) => p.githubUrl);
}
