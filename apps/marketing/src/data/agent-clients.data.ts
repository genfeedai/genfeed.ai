import {
  agentInstallations,
  buildCursorInstallUrl,
  buildHermesInstallUrl,
} from '@data/agent-installation.data';
import type {
  ConnectGenfeedClient,
  ConnectGenfeedInstructions,
} from '@genfeedai/contracts/interfaces';
import type { AgentInstallation } from '@genfeedai/contracts/interfaces/website/agent-installation.interface';
import {
  buildConnectGenfeedChatPrompt,
  buildConnectGenfeedInstructions,
  buildGenfeedAgentSetupPrompt,
  GENFEED_SKILLS_INSTALL_COMMAND,
} from '@genfeedai/helpers/integrations/connect-genfeed.helper';
import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import {
  AGENT_CLIENT_SLUGS,
  type AgentClientSlug,
} from '@website-src/i18n/copy/agent-client-slugs';
import { getAgentClientsCopy } from '@website-src/i18n/copy/agent-clients';
import { AGENT_CLIENTS_COPY_EN } from '@website-src/i18n/copy/agent-clients.en';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';

/**
 * Hosted MCP endpoint the connect helper is called with on marketing pages.
 * Matches the helper's own fixtures. Do not read EnvironmentService.mcpEndpoint
 * here: off-cloud builds rewrite that to localhost, and the helper does not
 * emit a second URL or a `?profile=` query.
 */
export const GENFEED_PUBLIC_MCP_URL = 'https://mcp.genfeed.ai/mcp';

export const GENFEED_AGENT_REPOSITORY_URL =
  'https://github.com/genfeedai/agent';

export const GENFEED_MCP_DOCS_URL = 'https://docs.genfeed.ai/api-reference/mcp';

export const GENFEED_AUTH_DOCS_URL = 'https://genfeed.ai/auth.md';

export const AGENT_CLIENT_MANUAL_KEY_HEADING =
  AGENT_CLIENTS_COPY_EN.setup.manualKeyHeading;
export const AGENT_CLIENT_SKILLS_ONLY_COPY =
  AGENT_CLIENTS_COPY_EN.setup.skillsOnlyCopy;

export { AGENT_CLIENT_SLUGS, type AgentClientSlug };

export interface AgentClientFaq {
  answer: string;
  question: string;
}

export interface AgentClientChannel {
  name: string;
  slug: string;
}

export interface AgentClientCommandBlock {
  label: string;
  value: string;
}

export interface AgentClient {
  about: string;
  capabilities: readonly string[];
  examplePrompts: readonly string[];
  /** Paste-into-chat prompt for agents that build their own connector. */
  chatPrompt?: string;
  connectInstruction: string;
  connectUrl: string;
  description: string;
  faq: readonly AgentClientFaq[];
  helperClient: ConnectGenfeedClient;
  installation: AgentInstallation;
  /** First-party application mark, served locally instead of hotlinked. */
  logo: string;
  /** Chat agents only take OAuth; a pasted key would land in the chat log. */
  manualKey?: ConnectGenfeedInstructions;
  name: string;
  oauth: ConnectGenfeedInstructions;
  preview: string;
  setupPrompt?: string;
  skillsCommand?: string;
  slug: AgentClientSlug;
  title: string;
}

export const AGENT_CLIENT_CAPABILITIES =
  AGENT_CLIENTS_COPY_EN.shared.capabilities;

export const AGENT_CLIENT_EXAMPLE_PROMPTS =
  AGENT_CLIENTS_COPY_EN.shared.examplePrompts;

const HELPER_CLIENT: Record<AgentClientSlug, ConnectGenfeedClient> = {
  chatgpt: 'generic',
  claude: 'generic',
  'claude-code': 'claude-code',
  'claude-cowork': 'generic',
  codex: 'codex',
  cursor: 'generic',
  gemini: 'generic',
  grok: 'generic',
  'grok-bot': 'generic',
  muse: 'generic',
  openclaw: 'generic',
  hermes: 'generic',
};

const CLIENT_LOGOS = {
  chatgpt: cdnAsset('/assets/branding/agent-logos/openai.svg'),
  claude: cdnAsset('/assets/branding/agent-logos/claude.svg'),
  'claude-code': cdnAsset('/assets/branding/agent-logos/claude.svg'),
  'claude-cowork': cdnAsset('/assets/branding/agent-logos/claude.svg'),
  codex: cdnAsset('/assets/branding/agent-logos/openai.svg'),
  cursor: cdnAsset('/assets/branding/agent-logos/cursor-mark.svg'),
  gemini: cdnAsset('/assets/branding/agent-logos/gemini.png'),
  grok: cdnAsset('/assets/branding/agent-logos/grok-mark.svg'),
  'grok-bot': cdnAsset('/assets/branding/agent-logos/grok-mark.svg'),
  muse: cdnAsset('/assets/branding/agent-logos/meta.svg'),
  openclaw: cdnAsset('/assets/branding/agent-logos/openclaw.svg'),
  hermes: cdnAsset('/assets/branding/agent-logos/hermes.png'),
} as const satisfies Record<AgentClientSlug, string>;

interface AgentClientBase {
  isChatConnector?: boolean;
  name: string;
  slug: AgentClientSlug;
}

function buildClient(
  base: AgentClientBase,
  locale: MarketingLocale,
): AgentClient {
  const words = getAgentClientsCopy(locale);
  const texts = words.clients[base.slug];
  const helperClient = HELPER_CLIENT[base.slug];
  const connectUrl = GENFEED_PUBLIC_MCP_URL;
  const oauth = buildConnectGenfeedInstructions(
    helperClient,
    connectUrl,
    'oauth',
  );
  if (base.slug === 'hermes') {
    oauth.configuration = `mcp_servers:\n  genfeed:\n    url: ${connectUrl}\n    auth: oauth`;
    oauth.primaryCommand = 'hermes mcp login genfeed';
    oauth.authorizationInstruction = words.setup.hermesAuthorization;
  }
  const isOAuthOnly =
    base.isChatConnector ||
    [
      'chatgpt',
      'claude',
      'claude-code',
      'claude-cowork',
      'grok',
      'hermes',
    ].includes(base.slug);
  const installation: AgentInstallation = {
    ...agentInstallations[base.slug],
    ...words.installations[base.slug],
  };
  if (base.slug === 'cursor')
    installation.destination = buildCursorInstallUrl(connectUrl);
  if (base.slug === 'hermes')
    installation.destination = buildHermesInstallUrl(connectUrl);
  const manualKey = isOAuthOnly
    ? undefined
    : buildConnectGenfeedInstructions(helperClient, connectUrl, 'manual-key');
  if (manualKey && locale !== 'en') {
    manualKey.authorizationInstruction = words.setup.manualKeyInstruction;
  }
  const chatPrompt = base.isChatConnector
    ? buildConnectGenfeedChatPrompt(connectUrl)
    : undefined;
  const connectInstruction = installation.instruction;
  const faq = words.shared.faq;
  return {
    about: texts.about,
    capabilities: words.shared.capabilities,
    examplePrompts: words.shared.examplePrompts,
    chatPrompt,
    connectInstruction,
    connectUrl: connectUrl,
    description: texts.description,
    setupPrompt: isOAuthOnly
      ? undefined
      : buildGenfeedAgentSetupPrompt(GENFEED_PUBLIC_MCP_URL, base.name),
    skillsCommand:
      isOAuthOnly || installation.command === GENFEED_SKILLS_INSTALL_COMMAND
        ? undefined
        : GENFEED_SKILLS_INSTALL_COMMAND,
    logo: CLIENT_LOGOS[base.slug],
    faq: [
      {
        answer: connectInstruction,
        question: faq.connect(base.name),
      },
      {
        answer: texts.about,
        question: faq.what(base.name),
      },
      {
        answer: faq.urlAnswer(connectUrl),
        question: faq.url,
      },
      {
        answer: isOAuthOnly ? faq.apiKeyAnswerOauth : faq.apiKeyAnswerDefault,
        question: faq.apiKey(base.name),
      },
      {
        answer: faq.publishAnswer(base.name),
        question: faq.publish(base.name),
      },
      ...texts.extraFaq,
      {
        answer: faq.paidAnswer,
        question: faq.paid,
      },
      {
        answer: faq.sourceAnswer(
          GENFEED_AGENT_REPOSITORY_URL,
          GENFEED_MCP_DOCS_URL,
        ),
        question: faq.source,
      },
    ],
    helperClient,
    installation,
    manualKey,
    name: base.name,
    oauth,
    preview:
      chatPrompt ?? installation.command ?? oauth.primaryCommand ?? connectUrl,
    slug: base.slug,
    title: words.content.title(base.name),
  };
}

const AGENT_CLIENT_BASES: readonly AgentClientBase[] = [
  { name: 'Claude', slug: 'claude' },
  { name: 'Claude Code', slug: 'claude-code' },
  { name: 'Claude Cowork', slug: 'claude-cowork' },
  { name: 'ChatGPT', slug: 'chatgpt' },
  { name: 'Codex', slug: 'codex' },
  { name: 'Cursor', slug: 'cursor' },
  { name: 'Gemini CLI', slug: 'gemini' },
  { name: 'OpenClaw', slug: 'openclaw' },
  { name: 'Hermes', slug: 'hermes' },
  { name: 'Grok', slug: 'grok' },
  { isChatConnector: true, name: 'Grok Bot', slug: 'grok-bot' },
  { isChatConnector: true, name: 'Meta Muse', slug: 'muse' },
];

export const agentClients: readonly AgentClient[] = AGENT_CLIENT_BASES.map(
  (base) => buildClient(base, 'en'),
);

const clientsByLocale = new Map<MarketingLocale, readonly AgentClient[]>([
  ['en', agentClients],
]);

/** Every agent page's data in one language, built once. */
export function getAgentClients(
  locale: MarketingLocale = 'en',
): readonly AgentClient[] {
  const cached = clientsByLocale.get(locale);
  if (cached) {
    return cached;
  }
  const built = AGENT_CLIENT_BASES.map((base) => buildClient(base, locale));
  clientsByLocale.set(locale, built);
  return built;
}

export const AGENT_CLIENT_FAMILIES = [
  {
    name: 'Claude',
    description: 'Chat, Cowork or Code',
    slugs: ['claude', 'claude-cowork', 'claude-code'],
  },
  {
    name: 'OpenAI',
    description: 'ChatGPT or Codex',
    slugs: ['chatgpt', 'codex'],
  },
  { name: 'Cursor', description: 'Connect in your editor', slugs: ['cursor'] },
  {
    name: 'Gemini CLI',
    description: 'Install the CLI extension',
    slugs: ['gemini'],
  },
  {
    name: 'OpenClaw',
    description: 'Playbook and MCP setup',
    slugs: ['openclaw'],
  },
  { name: 'Hermes', description: 'Desktop or terminal', slugs: ['hermes'] },
  {
    name: 'Grok',
    description: 'Chat or Grok Bot',
    slugs: ['grok', 'grok-bot'],
  },
  { name: 'Meta Muse', description: 'Connect from a chat', slugs: ['muse'] },
] as const satisfies readonly {
  name: string;
  description: string;
  slugs: readonly AgentClientSlug[];
}[];

export function getAgentClient(
  slug: AgentClientSlug,
  locale: MarketingLocale = 'en',
): AgentClient {
  const client = getAgentClients(locale).find((entry) => entry.slug === slug);
  if (!client) {
    throw new Error(`Missing agent client page: ${slug}`);
  }
  return client;
}

export function getAllAgentClientSlugs(): AgentClientSlug[] {
  return agentClients.map((client) => client.slug);
}

export function getAgentClientCommandBlocks(
  client: AgentClient,
  locale: MarketingLocale = 'en',
): readonly AgentClientCommandBlock[] {
  const words = getAgentClientsCopy(locale);
  const blocks: AgentClientCommandBlock[] = [];

  if (client.chatPrompt) {
    blocks.push({
      label: words.setup.pasteInto(client.name),
      value: client.chatPrompt,
    });
  }

  if (client.installation.command) {
    blocks.push({
      label: client.installation.method,
      value: client.installation.command,
    });
  }

  if (client.skillsCommand) {
    blocks.push({
      label: words.setup.skillsOnlyLabel,
      value: client.skillsCommand,
    });
  }
  if (client.setupPrompt) {
    blocks.push({
      label: words.setup.setupPromptLabel,
      value: client.setupPrompt,
    });
  }

  blocks.push({ label: words.commands.connectUrl, value: client.connectUrl });

  if (!client.chatPrompt && (client.oauth.primaryCommand || client.manualKey)) {
    blocks.push(...getAgentClientMcpBlocks(client, locale));
  }

  return blocks;
}

export function getAgentClientMcpBlocks(
  client: AgentClient,
  locale: MarketingLocale = 'en',
): readonly AgentClientCommandBlock[] {
  const { commands } = getAgentClientsCopy(locale);
  const blocks: AgentClientCommandBlock[] = [];
  const configuration = {
    label:
      client.slug === 'hermes'
        ? '~/.hermes/config.yaml'
        : commands.configuration,
    value: client.oauth.configuration,
  };
  if (client.slug === 'hermes') blocks.push(configuration);
  if (client.oauth.primaryCommand) {
    blocks.push({
      label:
        client.slug === 'hermes'
          ? commands.authorizeHermes
          : commands.installCommand,
      value: client.oauth.primaryCommand,
    });
  }
  if (client.slug !== 'hermes') blocks.push(configuration);
  if (client.oauth.verifyCommand) {
    blocks.push({ label: commands.verify, value: client.oauth.verifyCommand });
  }
  return blocks;
}

export function getAgentClientManualBlocks(
  client: AgentClient,
  locale: MarketingLocale = 'en',
): readonly AgentClientCommandBlock[] {
  const { manualKey } = client;
  if (!manualKey) {
    return [];
  }
  const { commands } = getAgentClientsCopy(locale);

  const blocks: AgentClientCommandBlock[] = [];

  if (manualKey.environmentCommand) {
    blocks.push({
      label: commands.environment,
      value: manualKey.environmentCommand,
    });
  }

  if (manualKey.primaryCommand) {
    blocks.push({
      label: commands.installCommand,
      value: manualKey.primaryCommand,
    });
  }

  blocks.push({
    label: commands.configuration,
    value: manualKey.configuration,
  });

  if (manualKey.verifyCommand) {
    blocks.push({
      label: commands.verify,
      value: manualKey.verifyCommand,
    });
  }

  return blocks;
}

export function buildAgentClientJsonLd(
  client: AgentClient,
  url: string,
  locale: MarketingLocale = 'en',
) {
  const { content } = getAgentClientsCopy(locale);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        ...(locale === 'en' ? {} : { inLanguage: locale }),
        about: {
          '@type': 'SoftwareApplication',
          applicationCategory: 'BusinessApplication',
          name: 'Genfeed MCP Server',
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
          operatingSystem: 'Web',
          url: client.connectUrl,
        },
        description: client.description,
        isPartOf: {
          '@type': 'WebSite',
          name: 'Genfeed',
          url: 'https://genfeed.ai',
        },
        name: client.title,
        url,
      },
      {
        '@type': 'HowTo',
        name: content.howTo(client.name),
        step: getAgentClientCommandBlocks(client, locale).map(
          (block, index) => ({
            '@type': 'HowToStep',
            name: block.label,
            position: index + 1,
            text: block.value,
          }),
        ),
      },
      {
        '@type': 'FAQPage',
        mainEntity: client.faq.map((item) => ({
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
            item: `https://genfeed.ai${locale === 'en' ? '' : `/${locale}`}/agent`,
            name: content.breadcrumb,
            position: 1,
          },
          { '@type': 'ListItem', item: url, name: client.name, position: 2 },
        ],
      },
    ],
  };
}

function pushCommand(lines: string[], label: string, value: string): void {
  lines.push(`**${label}**`);
  lines.push('');
  lines.push('```');
  lines.push(value);
  lines.push('```');
  lines.push('');
}

function pushClientInstall(
  lines: string[],
  client: AgentClient,
  includeManualKey: boolean,
): void {
  lines.push(`### ${client.name}`);
  lines.push('');
  lines.push(`- Page: https://genfeed.ai/${client.slug}`);
  lines.push(`- Connect URL: ${client.connectUrl}`);
  lines.push('');
  lines.push(client.connectInstruction);
  lines.push('');

  for (const block of getAgentClientCommandBlocks(client)) {
    if (block.label === 'Connect URL') {
      continue;
    }
    pushCommand(lines, block.label, block.value);
  }

  if (!includeManualKey || !client.manualKey) {
    return;
  }

  lines.push(`#### ${AGENT_CLIENT_MANUAL_KEY_HEADING}`);
  lines.push('');
  lines.push(client.manualKey.authorizationInstruction);
  lines.push('');

  for (const block of getAgentClientManualBlocks(client)) {
    pushCommand(lines, block.label, block.value);
  }
}

export function renderAgentConnectMarkdown(input: {
  includeManualKey: boolean;
  pricingSummary: string;
}): string {
  const lines: string[] = [];

  lines.push('## Connect an agent');
  lines.push('');
  lines.push(
    'Genfeed is the content studio you run from your own agent. Agents connect over MCP, draft and generate with review gates, and publish to connected channels. YouTube is available only in the Genfeed app.',
  );
  lines.push('');
  lines.push(`- MCP URL: ${GENFEED_PUBLIC_MCP_URL}`);
  lines.push(
    `- Claude, Claude Code and Cowork use the same URL: ${GENFEED_PUBLIC_MCP_URL}.`,
  );
  lines.push(
    '- Auth: OAuth in the browser. Claude requires OAuth. For other clients, the advanced path is a scoped API key exported as GENFEED_API_KEY.',
  );
  lines.push(`- Pricing: ${input.pricingSummary}`);
  lines.push(`- Agent repository: ${GENFEED_AGENT_REPOSITORY_URL}`);
  lines.push(`- MCP docs: ${GENFEED_MCP_DOCS_URL}`);
  lines.push(`- Auth guide: ${GENFEED_AUTH_DOCS_URL}`);
  lines.push('- Pricing page: https://genfeed.ai/pricing');
  lines.push('');
  lines.push(
    'Claude Code and Codex offer packaged plugins; Gemini CLI offers an extension. Cursor has a native MCP install link. ChatGPT, Claude, Cowork, and Grok use custom OAuth connectors. Meta Muse and Grok Bot connect from a pasted chat prompt. OpenClaw needs the playbook and a separately configured connector.',
  );
  lines.push('');

  for (const client of agentClients) {
    pushClientInstall(lines, client, input.includeManualKey);
  }

  return lines.join('\n');
}
