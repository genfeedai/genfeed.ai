import { GENFEED_PUBLIC_MCP_URL } from '@data/agent-clients.data';

export const MCP_SCHEDULE_PATH = '/mcp/schedule-social-posts';
export const MCP_SCHEDULE_URL = `https://genfeed.ai${MCP_SCHEDULE_PATH}`;

/** Browser tab title; the brand suffix is added by the metadata helper. */
export const MCP_SCHEDULE_TITLE =
  'Schedule Social Posts with MCP and AI Agents';
export const MCP_SCHEDULE_H1 = 'Schedule social posts with MCP';
export const MCP_SCHEDULE_DESCRIPTION =
  'Let your AI agent draft, generate media for and schedule posts to LinkedIn, X, Instagram, TikTok and Facebook over MCP. Drafts wait for your review.';

export interface McpScheduleStep {
  detail: string;
  title: string;
  /** The MCP tool the agent calls at this step. */
  tool: string;
}

/**
 * The agent-driven path from request to scheduled post. Tool names are the ones
 * the hosted server lists; `generate_media` runs asynchronously, so the agent
 * polls `check_job` before it saves.
 */
export const MCP_SCHEDULE_STEPS: readonly McpScheduleStep[] = [
  {
    detail:
      'Add the server URL to your agent and sign in with your browser. The agent never sees your channel credentials.',
    title: 'Connect once',
    tool: 'get_context',
  },
  {
    detail:
      'The agent writes the post from your brand context: voice, audience and what worked before. The result is saved as a draft in Genfeed.',
    title: 'Draft the post',
    tool: 'generate_text',
  },
  {
    detail:
      'Images and video come from the same server. Generation runs in the background, so the agent checks the job until the file is ready.',
    title: 'Generate the media',
    tool: 'generate_media',
  },
  {
    detail:
      'You review the draft in Genfeed, then the agent confirms with you and schedules it for the time and channels you named.',
    title: 'Approve and schedule',
    tool: 'schedule_release',
  },
];

export const MCP_SCHEDULE_PROMPTS: readonly string[] = [
  'Write three LinkedIn posts about our launch, add a chart image to each, and schedule them for Tuesday, Wednesday and Thursday at 9am.',
  'Turn this week’s changelog into one X post and one Instagram carousel. Hold both as drafts.',
  'Show me which of my last 20 posts performed best, then draft a follow-up and schedule it for tomorrow morning.',
  'Make a 20-second vertical video for TikTok and Instagram Reels from this brief and queue it for Friday.',
];

export const MCP_SCHEDULE_LIMITS: readonly string[] = [
  'Agents are told to confirm with you in chat before they schedule or publish. Genfeed cannot check that they asked, so turn on “A person must approve every post” for the brand when you want approval in Genfeed.',
  'Each channel keeps its own rules: caption length, media count and format. The agent is told when a draft breaks one, per channel page.',
  'Instagram publishing needs a professional account. LinkedIn posts go out as the person who connected the account.',
  'Every client on the standard MCP endpoint can draft, generate media, schedule and read analytics, Claude included.',
];

export const MCP_SCHEDULE_FAQ = [
  {
    answer:
      'Add the Genfeed MCP server to your agent, connect your channels in Genfeed once, then ask in plain language. The agent drafts the post, generates its media, saves it for your review and schedules it once you approve. The same server works in Claude, ChatGPT, Cursor, Codex and any client that speaks Streamable HTTP MCP.',
    question: 'How do I schedule social media posts with an AI agent?',
  },
  {
    answer:
      'By default, drafts wait in Genfeed for your review. To schedule or publish, the agent has to confirm with you first, in your chat. Genfeed cannot check that it asked, except on newsletters, which always need your approval in Genfeed. To require that on every channel, turn on “A person must approve every post” for the brand, or connect with a draft-only API key.',
    question: 'Can an agent post without my approval?',
  },
  {
    answer:
      'LinkedIn, Instagram, X, TikTok and Facebook, each with its own page that states the limits for that channel. YouTube is available only in the Genfeed app.',
    question: 'Which channels can my agent schedule to?',
  },
  {
    answer:
      'Yes. The same server generates images and video from your brand context, so the agent can hand back a finished post rather than a caption that still needs media. Generation is paid per output with credits.',
    question: 'Can the agent make the images and video too?',
  },
  {
    answer: `No. You sign in to Genfeed from your browser and the agent reaches ${GENFEED_PUBLIC_MCP_URL} with that sign-in. For scripts and servers you can use a scoped API key instead.`,
    question: 'Do I need API keys for each social network?',
  },
  {
    answer:
      'Yes. Genfeed is open source under AGPL-3.0. The hosted MCP server is the quickest way to start.',
    question: 'Is Genfeed open source?',
  },
] as const;

export function buildMcpScheduleJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        description: MCP_SCHEDULE_DESCRIPTION,
        isPartOf: {
          '@type': 'WebSite',
          name: 'Genfeed',
          url: 'https://genfeed.ai',
        },
        name: MCP_SCHEDULE_TITLE,
        url: MCP_SCHEDULE_URL,
      },
      {
        '@type': 'HowTo',
        name: 'How to schedule social posts with an AI agent over MCP',
        step: MCP_SCHEDULE_STEPS.map((step, index) => ({
          '@type': 'HowToStep',
          name: step.title,
          position: index + 1,
          text: step.detail,
        })),
      },
      {
        '@type': 'FAQPage',
        mainEntity: MCP_SCHEDULE_FAQ.map((item) => ({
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
            item: 'https://genfeed.ai/mcp',
            name: 'MCP server',
            position: 1,
          },
          {
            '@type': 'ListItem',
            item: MCP_SCHEDULE_URL,
            name: 'Schedule social posts',
            position: 2,
          },
        ],
      },
    ],
  };
}
