import type { AgentCopy } from './agent-types';

export const AGENT_COPY_EN: AgentCopy = {
  capabilities: {
    heading: 'What your agent can do with Genfeed',
    items: [
      'Generate images and video',
      'Draft and edit posts',
      'Schedule and publish',
      'Read performance data',
      'Run workflows',
      'Manage brands and keys',
    ],
    note: 'What an agent can do depends on its client and the plan on your Genfeed account.',
  },
  cli: {
    heading: 'Install the CLI',
    steps: [
      {
        label: 'Install',
        sublabel: 'Node.js 18+. npm install -g @genfeedai/cli works too.',
      },
      {
        label: 'Authenticate',
        sublabel:
          'Opens a browser PKCE flow. Use genfeed login --key gf_live_... for CI and headless machines.',
      },
      {
        label: 'Run the agent',
        sublabel:
          'The interactive agent shell. genfeed chat send "..." runs one turn and exits.',
      },
    ],
    subheading: 'Three commands from an empty terminal to a running agent.',
  },
  connect: {
    after: '.',
    before:
      'Give the agent you already use access to Genfeed’s tools, or run Genfeed’s own agent in your terminal. Connect directly from this page, then sign in or create your Genfeed account when your agent requests approval. If you call Genfeed from your own code, start at the',
    between: 'or read',
    developerHub: 'developer hub',
    docs: 'the docs',
    heading: 'Three ways to connect',
  },
  cta: {
    body: 'Create an account and connect the agent you already have. Generation uses your Genfeed credits; you review the results before publishing.',
    browseSkills: 'Browse the skill catalog',
    heading: 'Connect Agent',
  },
  hero: {
    description:
      'Add Genfeed to the agent you already use. Brief it and draft with your brand context, generate images, video and audio, then review, publish and track in the dashboard.',
    poster: {
      detail:
        'Supervised by default. Switch on auto-publish when you trust it, channel by channel.',
      eyebrow: 'Your agent, with Genfeed',
      footer: 'Publishes to the channels your agent supports',
      items: [
        {
          label: 'You say',
          value: '"Make me a TikTok slideshow about this product."',
        },
        {
          label: 'It makes',
          value: 'Six slides, hook first, caption and CTA written.',
        },
        {
          label: 'It checks',
          value: 'Your brand, your voice, the right ratio per channel.',
        },
        {
          label: 'It ships',
          value:
            'On your approval, or on its own once you switch on auto-publish.',
        },
      ],
      subtitle: 'Say what you want in a sentence',
      title: 'It makes the content and gets it out',
    },
    title: 'Use Genfeed from your agent',
  },
  meta: {
    description:
      'Use Genfeed as your AI social media agent: add it to Claude, ChatGPT, Codex or Cursor over MCP, brief it, then review, publish and track results.',
    title: 'AI Marketing Agent: Genfeed MCP, CLI and Skills',
  },
  prompts: {
    heading: 'What people ask it for',
    subheading: 'Six briefs for your agent, and what lands in your workspace.',
  },
  skills: {
    after:
      'packages that encode a repeatable content discipline. They work in any agent that reads the convention, with or without a Genfeed account.',
    before: 'Genfeed publishes an open catalog of product skills — portable',
    heading: 'Teach your agent the craft',
  },
  surfaces: [
    {
      description:
        'Point Claude, ChatGPT, Codex, Cursor, Meta Muse, Grok Bot, or any Streamable HTTP client at the hosted MCP server. Approve OAuth once; your agent gets Genfeed tools and your workspace data.',
      title: 'MCP server',
    },
    {
      description:
        'Install @genfeedai/cli and run the Genfeed agent shell in your terminal. Generate, schedule, publish, and read analytics without leaving the keyboard.',
      title: 'Genfeed CLI',
    },
    {
      description:
        'Install the product skill catalog into the agent you already use. Skills carry the content discipline; no Genfeed account required to read them.',
      title: 'Agent skills',
    },
  ],
};
