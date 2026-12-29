import type { AgentClientsCopy } from './agent-clients-types';

const CLAUDE_CONNECTOR =
  'In Claude, open Customize → Connectors → + Add → Add custom connector. Name it Genfeed, paste the URL below and approve browser sign-in. If Add is unavailable, ask your workspace owner.';

export const AGENT_CLIENTS_COPY_EN: AgentClientsCopy = {
  clients: {
    chatgpt: {
      about:
        'ChatGPT is OpenAI’s AI assistant. It can connect remote MCP servers, so Genfeed tools run from a ChatGPT conversation.',
      description:
        'Bring Genfeed into ChatGPT. Connect your brand context, generate images and video, and turn a conversation into content ready for review.',
      extraFaq: [
        {
          answer:
            'ChatGPT connects through a custom MCP app. Follow the ChatGPT setup on this page; account and workspace permissions determine availability.',
          question: 'Is there a ChatGPT install command?',
        },
      ],
    },
    claude: {
      about:
        'Claude is Anthropic’s AI assistant on the web, desktop, and mobile. It can add a remote MCP server as a custom connector, so Genfeed tools work inside a normal Claude chat.',
      description:
        'Draft, generate, schedule and measure content in Claude with your Genfeed brands. Connect through a remote MCP connector, and review drafts first.',
      extraFaq: [
        {
          answer:
            'No. Claude uses the generic remote MCP configuration on this page. Claude Code is the client with a dedicated install command.',
          question: 'Does Claude get its own install command?',
        },
      ],
    },
    'claude-code': {
      about:
        'Claude Code is Anthropic’s agentic coding tool for the terminal and IDE. It adds a remote MCP server with one command, so the session that ships code can also draft posts, schedule existing assets and read analytics.',
      description:
        'Manage brands, drafts, media, scheduling and analytics in Claude Code. Add the remote MCP server with one command and sign in with your browser.',
      extraFaq: [
        {
          answer:
            'Run the verify command after browser sign-in, then ask Claude Code to list your brands. Never paste a key into chat.',
          question: 'How do I know Claude Code is connected?',
        },
      ],
    },
    'claude-cowork': {
      about:
        'Claude Cowork is Anthropic’s desktop agent for knowledge work outside the terminal. It uses the same remote MCP connectors as Claude, so Genfeed connects with the shared URL.',
      description:
        'Plan campaigns, generate assets and schedule them with Claude Cowork and Genfeed. Connect the remote MCP server and review every draft first.',
      extraFaq: [
        {
          answer:
            'No. Cowork uses the same URL as every other client: https://mcp.genfeed.ai/mcp.',
          question: 'Does Cowork use a different endpoint?',
        },
      ],
    },
    codex: {
      about:
        'Codex is OpenAI’s coding agent for the terminal and IDE. It reads MCP servers from ~/.codex/config.toml and adds them with codex mcp add.',
      description:
        'Give Codex a creative toolkit. Install Genfeed to work with your brands, generate campaign assets, and manage content from the same workspace.',
      extraFaq: [
        {
          answer:
            'Yes. The configuration block on this page is the TOML the connect helper emits for Codex, next to the install command.',
          question: 'Where does the Codex config come from?',
        },
      ],
    },
    cursor: {
      about:
        'Cursor is an AI code editor. Its agent loads remote MCP servers, so Genfeed tools sit next to your code.',
      description:
        'Bring Genfeed’s creative tools into Cursor. Add the connector to access brand context, generate media, and prepare launch content in your editor.',
      extraFaq: [
        {
          answer:
            'Use Add to Cursor to open the native connector installation flow, then complete browser OAuth. You can also add the server manually in Cursor MCP settings.',
          question: 'Does Cursor have a separate CLI?',
        },
      ],
    },
    gemini: {
      about:
        'Gemini CLI is Google’s terminal agent. Its Genfeed extension adds the playbook and hosted MCP connector; these instructions do not connect the Gemini web app.',
      description:
        'Extend Gemini CLI with Genfeed. Install the extension to bring brand context, media generation, and content workflows into your terminal.',
      extraFaq: [
        {
          answer:
            'Install the Genfeed extension in Gemini CLI with the command on this page. It includes the playbook and connects to the same hosted MCP server.',
          question: 'Can Gemini use the same server as Claude?',
        },
      ],
    },
    grok: {
      about:
        'Grok is xAI’s AI assistant. It supports remote MCP servers, so Genfeed tools can run from a Grok conversation.',
      description:
        'Connect Grok to your Genfeed workspace. Explore your brands, generate media, and develop campaigns from one conversation.',
      extraFaq: [
        {
          answer:
            'No. Grok is the chat assistant. Grok Bot is the always-on teammate with its own cloud computer and has its own page at https://genfeed.ai/grok-bot. Both use the same MCP URL.',
          question: 'Is Grok the same as Grok Bot?',
        },
      ],
    },
    'grok-bot': {
      about:
        'Grok Bot is the always-on AI teammate from xAI and Cursor. Each Bot runs on its own cloud computer and uses plugins and remote MCP servers, so routines keep running while you are offline.',
      description:
        'Give Grok Bot a connected creative workspace. Use Genfeed’s brand context and media tools in the routines you already run.',
      extraFaq: [
        {
          answer:
            'Yes. Ask the Bot to turn a request into a routine. Each run drafts in Genfeed and holds posts for your review, and you decide what publishes when you are back.',
          question: 'Can Grok Bot post on a schedule?',
        },
        {
          answer:
            'No. Grok is xAI’s chat assistant (https://genfeed.ai/grok). Grok Bot is the always-on teammate that runs routines on its own cloud computer.',
          question: 'Is Grok Bot the same as Grok?',
        },
      ],
    },
    hermes: {
      about:
        'Hermes is Nous Research’s open-source agent. It connects to remote MCP servers through Hermes Desktop or the terminal client’s config.yaml.',
      description:
        'Connect Hermes to Genfeed with browser OAuth. Bring your brand context, content drafts and publishing tools into your agent.',
      extraFaq: [
        {
          answer:
            'Add Genfeed under mcp_servers in ~/.hermes/config.yaml with the hosted URL and auth: oauth. Run hermes mcp login genfeed from a fresh terminal, then restart Hermes or use /reload-mcp.',
          question: 'How do I connect from the Hermes terminal client?',
        },
      ],
    },
    muse: {
      about:
        'Meta Muse is Meta’s personal AI agent. It completes tasks through connectors and can build a custom connector from a remote MCP server URL you give it in chat. It is separate from Meta AI, the assistant inside Facebook, Instagram, and Messenger.',
      description:
        'Bring Genfeed into Meta Muse. Connect once to work with your brands, generate creative assets, and prepare campaigns from a conversation.',
      extraFaq: [
        {
          answer:
            'Not yet. Genfeed connects as a Muse custom connector. Paste the prompt on this page into a Muse chat and approve the sign-in link it sends back.',
          question: 'Is Genfeed in the Muse connector directory?',
        },
        {
          answer:
            'No. Meta AI is the assistant inside Facebook, Instagram, and Messenger. Meta Muse is the separate agent that takes actions through connectors.',
          question: 'Is Meta Muse the same as Meta AI?',
        },
      ],
    },
    openclaw: {
      about:
        'OpenClaw is an open-source personal AI agent you run yourself. It loads remote MCP servers, so Genfeed tools are available wherever OpenClaw already listens.',
      description:
        'Connect your OpenClaw agent to Genfeed. Add the playbook and creative tools for brand-aware media, content, and repeatable workflows.',
      extraFaq: [
        {
          answer:
            'No. OpenClaw uses the generic remote MCP configuration and the same connect URL as every other client.',
          question: 'Is OpenClaw configured differently?',
        },
      ],
    },
  },
  commands: {
    authorizeHermes: 'Authorize Hermes',
    configuration: 'Configuration',
    connectUrl: 'Connect URL',
    copy: 'Copy',
    copyLabel: (label) => `Copy ${label}`,
    environment: 'Environment',
    installCommand: 'Install command',
    verify: 'Verify',
  },
  content: {
    breadcrumb: 'Genfeed Agent',
    ctaDescription:
      'Bring your brand context and creative tools into the place you already work.',
    ctaTitle: (name) => `Use Genfeed from ${name}.`,
    faqTitle: (name) => `${name} and Genfeed: frequently asked questions`,
    heroDetails: (method) =>
      `${method} · Browser sign-in · Your Genfeed workspace`,
    howTo: (name) => `How to connect ${name} to Genfeed`,
    lead: (name) => `Connected to Genfeed, ${name} can:`,
    metaTitle: (title) => `${title}: Connect via MCP`,
    othersDescription: 'Connect your agent to your Genfeed workspace.',
    othersTitle: 'Use Genfeed with other AI agents',
    platformsDescription: (name) =>
      `${name} drafts and schedules for the channels you connect in Genfeed, and publishes with your go-ahead. YouTube is available only in the Genfeed app.`,
    platformsTitle: (name) => `Which platforms can ${name} post to?`,
    signUp: 'Start creating',
    title: (name) => `Genfeed for ${name}`,
    viewPricing: 'View pricing',
    workspaceTitle: (name) => `Your creative workspace, inside ${name}`,
  },
  examples: {
    eyebrow: '02 / From a brief to something real',
    figures: [
      {
        alt: 'Generated amber glass product campaign in a sunlit terracotta studio',
        asset: 'campaign',
        prompt:
          'Generate product imagery from my brand guidelines and prepare three creative directions for review.',
        title: 'A campaign with your visual identity',
      },
      {
        alt: 'Generated editorial portrait of a creative director in a blue studio',
        asset: 'creator',
        prompt:
          'Turn my launch brief into a vertical video concept, with a script and matching visuals.',
        title: 'A story built for the screen',
      },
    ],
    illustrative: 'Illustrative generated output',
    intro:
      'Your brand context, creative tools, and content library travel with you. These examples show the kind of work you can ask for.',
    titleAfter: 'Create with Genfeed.',
    titleBefore: (name) => `Plan in ${name}.`,
  },
  installations: {
    chatgpt: {
      destinationLabel: 'Open ChatGPT',
      instruction:
        'In ChatGPT on the web, open Settings → Apps and enable Developer mode where your account or workspace allows it. Choose Create, name the app Genfeed, paste the connector URL below and select OAuth. Full read/write MCP access requires Business or Enterprise/Edu and workspace permission; Pro supports read/fetch. If Create is unavailable, ask your workspace admin. Genfeed is not yet listed in the public directory.',
      label: 'Connect to ChatGPT',
      method: 'Custom ChatGPT app',
    },
    claude: {
      destinationLabel: 'Open Claude Customize',
      instruction: CLAUDE_CONNECTOR,
      label: 'Add to Claude',
      method: 'Claude connector',
    },
    'claude-code': {
      instruction:
        'Run `claude mcp add --transport http genfeed --scope user https://mcp.genfeed.ai/mcp` in your terminal, then open /mcp in Claude Code, select Genfeed, and complete browser sign-in. The connector URL below is the same address.',
      label: 'Add to Claude Code',
      method: 'Claude Code MCP server',
    },
    'claude-cowork': {
      destinationLabel: 'Open Claude Customize',
      instruction: `${CLAUDE_CONNECTOR} Then enable Genfeed in your Cowork task.`,
      label: 'Add to Cowork',
      method: 'Cowork connector',
    },
    codex: {
      instruction:
        'Run this command to register the Genfeed plugin source. Refresh or restart Codex, open Plugins, select the Genfeed source, and install Genfeed. Registration alone does not install the plugin. Complete OAuth when prompted.',
      label: 'Install in Codex',
      method: 'Codex plugin',
    },
    cursor: {
      destinationLabel: 'Add Genfeed to Cursor',
      instruction:
        'Open the install link, confirm the Genfeed MCP server in Cursor, and sign in with Genfeed OAuth. This installs the connector; the packaged playbook is available separately in the agent repository.',
      label: 'Add to Cursor',
      method: 'Native Cursor install',
    },
    gemini: {
      instruction:
        'Run this command in Gemini CLI to install the Genfeed extension, including its playbook and MCP connector. Complete authentication in the client. This setup is for Gemini CLI, not the Gemini web app.',
      label: 'Install in Gemini CLI',
      method: 'Gemini CLI extension',
    },
    grok: {
      destinationLabel: 'Open Grok connectors',
      instruction:
        'Open Grok Connectors, choose New Connector → Custom, paste the Genfeed MCP URL, and complete OAuth.',
      label: 'Add to Grok',
      method: 'Grok connector',
    },
    'grok-bot': {
      instruction:
        'Paste the connection prompt below into your Grok Bot chat, then approve the Genfeed sign-in link in your browser.',
      label: 'Connect Grok Bot',
      method: 'Connect from chat',
    },
    hermes: {
      destinationLabel: 'Add Genfeed to Hermes',
      instruction:
        'Open the install link in Hermes Desktop, confirm the Genfeed MCP server and approve browser sign-in. For the terminal client, follow the CLI setup instructions.',
      label: 'Add to Hermes',
      method: 'Hermes MCP connector',
    },
    muse: {
      instruction:
        'Paste the connection prompt below into Meta Muse, then approve the Genfeed sign-in link in your browser.',
      label: 'Connect Meta Muse',
      method: 'Connect from chat',
    },
    openclaw: {
      instruction:
        'Install the Genfeed playbook with this command, then configure the hosted MCP connector in your OpenClaw runtime using the URL below. Skill installation alone does not connect or authenticate Genfeed.',
      label: 'Set up OpenClaw',
      method: 'Playbook + connector',
    },
  },
  setup: {
    cliSetup: 'CLI setup',
    connectorUrl: 'Genfeed connector URL',
    headingAfter: 'Now connected.',
    headingBefore: 'Your tools.',
    hermesAuthorization:
      'Merge this entry into ~/.hermes/config.yaml without replacing other servers. Run the login command from a fresh terminal and approve browser sign-in, then restart Hermes or run /reload-mcp.',
    manualConfiguration: 'Advanced: manual MCP configuration',
    manualKeyHeading: 'Advanced: scoped API key',
    manualKeyInstruction:
      'Configure your client with the scoped key, then verify the connection.',
    pasteInto: (name) => `Paste into ${name}`,
    setupPromptIntro: (name) =>
      `Skills add the Genfeed playbook. To connect your account too, paste the setup prompt into ${name} with local shell access.`,
    setupPromptLabel: 'Setup prompt',
    signInNote: (name) =>
      `Sign in to Genfeed in your browser. Then ask ${name} to show your brands to check the connection.`,
    skillsOnlyCopy:
      'Packaged Genfeed plugins already include the playbook. Use this skills-only alternative when connecting through MCP without a Genfeed plugin.',
    skillsOnlyLabel: 'Skills-only alternative',
  },
  shared: {
    capabilities: [
      'Draft posts and hold them for review before anything publishes.',
      'Generate images and video from the same brand context.',
      'Schedule and publish to channels already connected in Genfeed.',
      'Read performance and run the workflows the account is allowed to use.',
    ],
    examplePrompts: [
      'Draft three LinkedIn posts from my latest blog article and hold them for review.',
      'Generate a vertical product video for TikTok and schedule it for Friday at 9am.',
      'Show last week’s best-performing posts across my connected channels.',
      'Turn this podcast transcript into an X thread and a TikTok script.',
    ],
    faq: {
      apiKey: (name) => `Do I need an API key to use Genfeed with ${name}?`,
      apiKeyAnswerDefault:
        'No. Browser OAuth is the default. A scoped API key is the advanced fallback for clients without OAuth, and it stays in the GENFEED_API_KEY environment variable.',
      apiKeyAnswerOauth:
        'No. You approve OAuth in your browser. Never paste an API key or password into the chat.',
      connect: (name) => `How do I connect ${name} to Genfeed?`,
      paid: 'Do I have to pay to start?',
      paidAnswer:
        'You can create an account and set up your brand at no cost. Generating and publishing start with your first payment: $5 for $10 of credits, or a monthly plan; see https://genfeed.ai/pricing.',
      publish: (name) => `Can ${name} publish without my approval?`,
      publishAnswer: (name) =>
        `By default, drafts wait in Genfeed for your review. To schedule or publish, ${name} has to confirm with you first, in your chat. Genfeed can’t check that it asked, except on newsletters, which always need your approval in Genfeed. To require that on every channel, turn on “A person must approve every post” for the brand, or connect with a draft-only API key.`,
      source: 'Where is the source and the setup guide?',
      sourceAnswer: (repository, docs) =>
        `The agent repository is ${repository}. Connection, OAuth, API keys, and scopes are documented at ${docs}.`,
      url: 'What URL do I connect?',
      urlAnswer: (url) => `Connect this client to: ${url}.`,
      what: (name) => `What is ${name}?`,
    },
  },
  visual: {
    alt: 'The Genfeed agent working next to its output.',
    brandContext: 'Brand context',
    creativeTools: 'Creative tools',
    preview: 'Integration preview',
    workspace: 'Your workspace',
  },
};
