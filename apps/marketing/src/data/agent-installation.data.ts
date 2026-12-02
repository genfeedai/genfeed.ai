import type { AgentInstallation } from '@genfeedai/contracts/interfaces/website/agent-installation.interface';
import { AGENT_CLIENTS_COPY_EN } from '@website-src/i18n/copy/agent-clients.en';

const PLUS_SIGNS_PATTERN = /\+/g;
const SLASHES_PATTERN = /\//g;
const BASE64_PADDING_PATTERN = /=+$/;

const repository = 'https://github.com/genfeedai/agent';
// claude.ai universal links open the Claude app (iOS and Android) on this path
// only with `modal=add-custom-connector`; without it the link stays in the browser.
const CLAUDE_CONNECTORS_URL =
  'https://claude.ai/customize/connectors?modal=add-custom-connector';
const INSTALL_TEXTS = AGENT_CLIENTS_COPY_EN.installations;

/** The English install steps. A page in another language reads its own words from the copy. */
export const agentInstallations = {
  chatgpt: {
    ...INSTALL_TEXTS.chatgpt,
    destination: 'https://chatgpt.com/plugins',
  },
  claude: { ...INSTALL_TEXTS.claude, destination: CLAUDE_CONNECTORS_URL },
  'claude-code': { ...INSTALL_TEXTS['claude-code'] },
  'claude-cowork': {
    ...INSTALL_TEXTS['claude-cowork'],
    destination: CLAUDE_CONNECTORS_URL,
  },
  codex: {
    ...INSTALL_TEXTS.codex,
    command: 'codex plugin marketplace add genfeedai/agent',
  },
  cursor: { ...INSTALL_TEXTS.cursor },
  gemini: {
    ...INSTALL_TEXTS.gemini,
    command: `gemini extensions install ${repository}`,
  },
  hermes: { ...INSTALL_TEXTS.hermes },
  grok: { ...INSTALL_TEXTS.grok, destination: 'https://grok.com/connectors' },
  'grok-bot': { ...INSTALL_TEXTS['grok-bot'] },
  muse: { ...INSTALL_TEXTS.muse },
  openclaw: {
    ...INSTALL_TEXTS.openclaw,
    command: 'npx skills add genfeedai/agent',
  },
} satisfies Record<string, AgentInstallation>;

export function buildCursorInstallUrl(url: string): string {
  const config = btoa(JSON.stringify({ url }));
  return `https://cursor.com/link/mcp/install?name=genfeed&config=${encodeURIComponent(config)}`;
}

export function buildHermesInstallUrl(url: string): string {
  const config = btoa(JSON.stringify({ url, auth: 'oauth' }))
    .replace(PLUS_SIGNS_PATTERN, '-')
    .replace(SLASHES_PATTERN, '_')
    .replace(BASE64_PADDING_PATTERN, '');
  return `hermes://mcp/install?name=genfeed&config=${config}`;
}
