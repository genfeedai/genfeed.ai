import type {
  ConnectGenfeedAuthMethod,
  ConnectGenfeedClient,
  ConnectGenfeedInstructions,
} from '@genfeedai/contracts/interfaces';

const TRAILING_SLASHES_PATTERN = /\/+$/;
const CLAUDE_MCP_PATH_SUFFIX_PATTERN = /\/mcp\/claude\/*$/i;
const SAFE_URL_CHARS_PATTERN = /^[A-Za-z0-9:/._-]+$/;
const SINGLE_QUOTES_PATTERN = /'/g;

const ENVIRONMENT_VARIABLE = 'GENFEED_API_KEY';
export const GENFEED_SKILLS_INSTALL_COMMAND = 'npx skills add genfeedai/agent';

function normalizeEndpoint(endpoint: string): string {
  const url = new URL(endpoint);

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('The MCP endpoint must use HTTP or HTTPS.');
  }

  let end = endpoint.length;
  while (end > 0 && endpoint[end - 1] === '/') {
    end -= 1;
  }

  return end === endpoint.length ? endpoint : endpoint.slice(0, end);
}

function toShellArgument(value: string): string {
  return SAFE_URL_CHARS_PATTERN.test(value)
    ? value
    : `'${value.replace(SINGLE_QUOTES_PATTERN, `'"'"'`)}'`;
}

/** The standard endpoint for a URL that may point at the Claude connector. */
function toStandardEndpoint(endpoint: string): string {
  const url = new URL(normalizeEndpoint(endpoint));
  if (
    url.pathname
      .replace(TRAILING_SLASHES_PATTERN, '')
      .toLowerCase()
      .endsWith('/mcp/claude')
  ) {
    url.pathname = url.pathname.replace(CLAUDE_MCP_PATH_SUFFIX_PATTERN, '/mcp');
    url.search = '';
    url.hash = '';
  }
  return normalizeEndpoint(url.toString());
}

/**
 * The standard endpoint without a query or fragment, so a client that pasted
 * the Claude connector URL gets the standard server.
 */
function toDefaultStandardEndpoint(endpoint: string): string {
  const url = new URL(toStandardEndpoint(endpoint));
  url.search = '';
  url.hash = '';
  return normalizeEndpoint(url.toString());
}

/**
 * A message the user pastes into a chat agent that builds its own connectors
 * from a remote MCP URL (Meta Muse, Grok Bot). The agent adds the server,
 * the user approves OAuth in the browser, and no secret enters the chat.
 */
export function buildConnectGenfeedChatPrompt(endpoint: string): string {
  const mcpEndpoint = normalizeEndpoint(endpoint);

  return [
    'Add Genfeed as a custom connector.',
    '',
    `MCP server URL: ${mcpEndpoint}`,
    'Transport: remote Streamable HTTP',
    'Authentication: OAuth. Send me the sign-in link and wait while I approve access in my browser. Never ask me for a password, token, or API key in this chat.',
    '',
    'After I approve, list my Genfeed brands to confirm the connection works. Before publishing anything, show me the draft and wait for my approval.',
  ].join('\n');
}

/**
 * The prompt a visitor copies from the homepage into any agent (Claude, ChatGPT,
 * Codex, Cursor): it connects Genfeed, then sets up their brand and, when the
 * organization never paid, hands them the payment link. For someone without an
 * account, an agent that can send web requests opens the workspace itself while
 * Genfeed offers that (auth.md says when); everyone else signs up on the page
 * where they approve access. No secret enters the chat.
 */
export function buildConnectOnboardingPrompt(endpoint: string): string {
  const mcpEndpoint = toStandardEndpoint(endpoint);

  return [
    'Connect Genfeed for me.',
    '',
    `Genfeed MCP server URL: ${mcpEndpoint}`,
    'Transport: remote Streamable HTTP. Authentication: OAuth.',
    'Setup steps by agent: https://genfeed.ai/claude, https://genfeed.ai/claude-code, https://genfeed.ai/chatgpt, https://genfeed.ai/codex, https://genfeed.ai/cursor',
    '',
    'If Genfeed is already connected here, use it. If not, ask me whether I have a Genfeed account. If I don\'t and you can send web requests, read https://genfeed.ai/auth.md and follow "Start before the user signs up": you open the workspace and I sign up later. If that isn\'t available, connect the MCP server instead.',
    '',
    "To connect it, add it yourself if you can. If you can't, tell me exactly how to add it. Then wait while I sign up or sign in and approve access in my browser. If you need a restart to load it, tell me to paste this prompt again afterwards. Never ask me for a password, token, or API key in this chat, and never show me one.",
    '',
    'Once Genfeed works, check my account and set up my brand with me. If my account still needs its first payment, send me the payment link. Show me every post and wait for my approval before you publish anything.',
  ].join('\n');
}

/** Setup instructions for a local agent with access to its client's configuration. */
export function buildGenfeedAgentSetupPrompt(
  endpoint: string,
  clientName = 'the local agent I am using',
): string {
  const mcpEndpoint = toStandardEndpoint(endpoint);
  const claude = buildConnectGenfeedInstructions('claude-code', mcpEndpoint);
  const codex = buildConnectGenfeedInstructions('codex', mcpEndpoint);

  return `Set up the Genfeed MCP server on this machine for ${clientName}. Install the agent playbook too where the client supports it; Claude clients connect through OAuth only.

Endpoint: ${mcpEndpoint}
Authentication: browser OAuth (no API key required)
Setup reference: https://github.com/genfeedai/agent/blob/main/llms-install.md

Do this end to end:
1. Inspect the selected client's existing Genfeed plugins, skills, and MCP configuration. Preserve unrelated configuration and use the existing Genfeed installation when present. Set up only this client; ask which client to use if you cannot identify it.
2. For Claude Code, Claude chat, Desktop, Cowork and every other Claude client, skip playbook installation and connect through their supported OAuth flow instead. Never run skills add for any Claude client. For non-Claude clients, install the Genfeed playbook with ${GENFEED_SKILLS_INSTALL_COMMAND} and select only the intended client in the installer. Skip this step if the playbook is already available through an installed Genfeed plugin, extension, or standalone skill. Installing skills alone does not configure or authenticate MCP.
3. If Genfeed MCP is not already configured, add the remote Streamable HTTP server for the selected client using browser authorization:
   - Only if the selected client is Claude Code: ${claude.primaryCommand}
   - Only if the selected client is Codex: ${codex.primaryCommand}
   - For Codex only, equivalent user-level ~/.codex/config.toml:

${codex.configuration}

For other clients, follow their supported remote MCP configuration. Claude and Cowork use the same endpoint as every other client. Do not duplicate a server provided by an installed plugin.
4. Only for Claude Code: ${claude.authorizationInstruction}
   Only for Codex: ${codex.authorizationInstruction}
   For other clients, open their OAuth connection flow. Authenticate only the selected client.
5. Ask the user to complete consent in their browser. Never request tokens or passwords in this chat. If authorization is denied or expires, restart the client authorization flow.
6. Verify access with read-only get_account and get_brands calls (list my Genfeed brands); request only the profile section from get_account. A copied command, registered plugin source, or server list entry alone does not verify authorization.
7. Do not generate content, schedule, publish, or resolve approvals during setup. Report skill installation, MCP configuration, and authenticated verification separately, including any remaining user step. Claude requires OAuth. If another client does not support OAuth, direct its user to Genfeed's guided setup for the advanced manual-key path.`;
}

export function buildConnectGenfeedInstructions(
  client: ConnectGenfeedClient,
  endpoint: string,
  authMethod: ConnectGenfeedAuthMethod = 'oauth',
): ConnectGenfeedInstructions {
  const isClaude = client === 'claude-code';
  if (isClaude) {
    authMethod = 'oauth';
  }
  const mcpEndpoint = isClaude
    ? toDefaultStandardEndpoint(endpoint)
    : toStandardEndpoint(endpoint);
  const shellEndpoint = toShellArgument(mcpEndpoint);

  if (authMethod === 'oauth') {
    const authorizationInstruction =
      client === 'codex'
        ? 'Run codex mcp login genfeed if authorization did not open during setup. Sign in and approve access in your browser, then return to Codex.'
        : client === 'claude-code'
          ? 'Open /mcp inside Claude Code, select genfeed, and authenticate. Sign in and approve access in your browser, then return to Claude Code.'
          : `Add this endpoint as a remote Streamable HTTP server in your client, choose OAuth, and complete browser sign-in and consent. If your client does not support OAuth, use the advanced manual-key path.`;
    return {
      authMethod,
      authorizationInstruction,
      client,
      configuration:
        client === 'codex'
          ? `[mcp_servers.genfeed]\nurl = ${JSON.stringify(mcpEndpoint)}`
          : JSON.stringify(
              { transport: 'streamable-http', url: mcpEndpoint },
              null,
              2,
            ),
      environmentCommand: '',
      primaryCommand:
        client === 'codex'
          ? `codex mcp add genfeed --url ${shellEndpoint}`
          : client === 'claude-code'
            ? `claude mcp add --transport http genfeed --scope user ${shellEndpoint}`
            : undefined,
      verifyCommand:
        client === 'codex'
          ? 'codex mcp list'
          : client === 'claude-code'
            ? 'claude mcp list'
            : undefined,
    };
  }

  const environmentCommand = `read -s ${ENVIRONMENT_VARIABLE} && export ${ENVIRONMENT_VARIABLE}`;

  if (client === 'codex') {
    return {
      authMethod,
      authorizationInstruction:
        'Configure your client with the scoped key, then verify the connection.',
      client,
      configuration: [
        '[mcp_servers.genfeed]',
        `url = ${JSON.stringify(mcpEndpoint)}`,
        `bearer_token_env_var = "${ENVIRONMENT_VARIABLE}"`,
      ].join('\n'),
      environmentCommand,
      primaryCommand: `codex mcp add genfeed --url ${shellEndpoint} --bearer-token-env-var ${ENVIRONMENT_VARIABLE}`,
      verifyCommand: 'codex mcp list',
    };
  }

  return {
    authMethod,
    authorizationInstruction:
      'Configure your client with the scoped key, then verify the connection.',
    client,
    configuration: JSON.stringify(
      {
        headers: {
          Authorization: `Bearer \${${ENVIRONMENT_VARIABLE}}`,
        },
        transport: 'streamable-http',
        url: mcpEndpoint,
      },
      null,
      2,
    ),
    environmentCommand,
  };
}
