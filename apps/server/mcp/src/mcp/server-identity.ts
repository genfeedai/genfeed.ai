import {
  BRIEF_AGENT_INSTRUCTION,
  GENFEED_CONTENT_AGENT_MISSION,
  WHAT_WORKED_AGENT_INSTRUCTION,
} from '@genfeedai/contracts/constants';
import type { McpAccessMode } from '@genfeedai/mcp-kit';
import type { Implementation } from '@modelcontextprotocol/server';
import { MCP_BRAND_ICON_FILES } from './brand-icons';

export const MCP_SERVER_NAME = 'genfeed-mcp-server';
const MCP_SERVER_TITLE = 'Genfeed';
const MCP_SERVER_VERSION = '1.0.0';
// The stateless transport has no subscription channel for change notifications.
export const MCP_SERVER_CAPABILITIES = {
  resources: { listChanged: false },
  tools: { listChanged: false },
};
export const MCP_SERVER_DESCRIPTION =
  'Create, review, schedule, and publish on-brand posts, images, videos, and articles with Genfeed.';

/** Returned once per session in `initialize`; clients add it to the model context. */
export const MCP_SERVER_INSTRUCTIONS = [
  'Genfeed is an AI content OS for brands.',
  "Before you write or save copy, call get_context(action=brand_context) with brandId, contentType and platform and follow the brand's writing rules for that copy, or let generate_text(action=content) write it.",
  GENFEED_CONTENT_AGENT_MISSION,
  'Call get_context(action=account) first: if profile.isOnboardingCompleted is false, the user just signed up, so run setup_brand(action=onboard) with them before generating anything.',
  'If profile.needsFirstPayment is true, the organization never paid: once onboarded, tell the user to add $5 to test the agents (it buys $10 of credits and opens publishing and scheduling) and give the link the account result names.',
  'Call get_context(action=brands) and work inside the brand the user means.',
  "When get_context(action=organizations) lists several organizations with ids, the user connected all of them: every other tool call must pass organization (name, slug or id) with that organization's brandId, and a call that names none is refused with the list. A connection that lists one organization stays in it.",
  'Use generate_text(action=content) for post copy. It saves a social draft and returns postId and receiptId. To add Library media, call save_post(action=post) with its postId, the same brandId, and mediaUrls. Use get_content(action=posts) to read back the draft.',
  WHAT_WORKED_AGENT_INSTRUCTION,
  BRIEF_AGENT_INSTRUCTION,
  'For a named deliverable (a YouTube thumbnail, a reel), call find_workflows(action=templates) with a query first and run the match with manage_workflow(action=execute) and its key as workflowId: it installs and runs in one call (variations: 1 for a single version), and check_job(action=workflow_run) lists each variation with its Library asset id. No match: generate_media.',
  'Use get_assets to find Library media or generate_media(action=media) for images, video and audio. Media generation is asynchronous, so poll check_job(action=job) until the job finishes.',
  'Before setting model on generate_media (actions media and transform), call get_generation_catalog(action=options) and pass a returned models key. Omit model to let the router choose. Do not invent model aliases.',
  'Use save_post(action=post) without postId to save a new draft from supplied text or media. Never publish or schedule a post unless the user explicitly asks for it.',
  'Call find_tools when a request needs a capability that is not in the current tool list.',
  'Discovery does not load tools into the client. If a tool is listed by the connection but missing in the client, refresh its MCP tool list or reconnect to the same server URL. Do not reinstall or broaden permissions to repair a stale tool list.',
].join(' ');

export function buildMcpServerInstructions(accessMode: McpAccessMode): string {
  switch (accessMode) {
    case 'claude':
      return buildClaudeMcpServerInstructions();
    case 'admin':
      return buildAdminMcpServerInstructions();
    default:
      return MCP_SERVER_INSTRUCTIONS;
  }
}

function buildAdminMcpServerInstructions(): string {
  return [
    'Genfeed staff admin connection for organization owners and admins.',
    'It lists only the admin-only tools. Content, brand and generation tools are on the standard connection.',
  ].join(' ');
}

export function buildClaudeMcpServerInstructions(): string {
  return [
    'Genfeed connects Claude to brands, drafts, scheduling and analytics.',
    "Before you write copy, call get_context(action=brand_context) with brandId, contentType and platform and follow the brand's writing rules for that copy.",
    'Call get_context(action=account) and get_context(action=brands) first; use setup_brand(action=onboard) when onboarding is incomplete.',
    'Write the copy yourself, then use save_post(action=post or article) to save it for review.',
    'Never schedule anything unless the user explicitly asks. Use existing assets from get_assets.',
    'Image, video and audio generation, workflows, batches and remix are unavailable through this connector.',
    'Use find_tools to discover supported content operations.',
  ].join(' ');
}

function describeMcpServer(accessMode: McpAccessMode): string {
  switch (accessMode) {
    case 'claude':
      return 'Manage brands, drafts, scheduled releases and analytics in Genfeed.';
    case 'admin':
      return 'Genfeed admin actions for organization owners and admins.';
    default:
      return MCP_SERVER_DESCRIPTION;
  }
}

/**
 * `initialize` → `serverInfo`. Icons resolve against the MCP server's own
 * origin: clients are asked to reject icons served from any other origin.
 * `websiteUrl` is the operator's public site (`GENFEEDAI_PUBLIC_URL`).
 */
export function getMcpServerInfo(
  publicMcpUrl: string,
  websiteUrl: string,
  accessMode: McpAccessMode = 'standard',
): Implementation {
  const origin = new URL(publicMcpUrl).origin;

  return {
    description: describeMcpServer(accessMode),
    icons: Object.entries(MCP_BRAND_ICON_FILES).map(
      ([path, { mimeType, sizes, theme }]) => ({
        mimeType,
        sizes,
        src: `${origin}${path}`,
        ...(theme ? { theme } : {}),
      }),
    ),
    name: MCP_SERVER_NAME,
    title: MCP_SERVER_TITLE,
    version: MCP_SERVER_VERSION,
    websiteUrl,
  };
}
