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
// Modern clients subscribe over subscriptions/listen.
export const MCP_SERVER_CAPABILITIES = {
  resources: { listChanged: false },
  tools: { listChanged: true },
};
export const MCP_SERVER_DESCRIPTION =
  'Create, review, schedule, and publish on-brand posts, images, videos, and articles with Genfeed.';

const IDENTITY = 'Genfeed is an AI content OS for brands.';

const WEEKLY_REVIEW =
  'For weekly planning, read get_insights(action=overview) with metric hooks and period 7d. Use sourcePostIds to cite posts and sample sizes, flag missing data and explain what changes in the next draft.';

const FIRST_PAYMENT =
  'If profile.needsFirstPayment is true, nothing that generates runs until the user pays $5 (it buys $10 of credits) at the account result link; setup_brand(action=onboard) is free. Once paid, write their first posts from the brand kit: one each for X, Instagram and LinkedIn, each with an image, no video, as drafts.';
const CATALOG_WORKFLOWS =
  'For a named deliverable (a video thumbnail, a reel), call find_workflows(action=templates) with a query first and run the match with manage_workflow(action=execute) and its key as workflowId: it installs and runs in one call (variations: 1 for a single version), and check_job(action=workflow_run) lists each variation with its Library asset id. No match: generate_media.';
const FIND_TOOLS = 'Use find_tools for missing capabilities.';

/** Returned once per session in `initialize`; clients add it to the model context. */
const STANDARD_INSTRUCTIONS: readonly string[] = [
  IDENTITY,
  "Before you write or save copy, call get_context(action=brand_context) with brandId, contentType and platform and follow the brand's writing rules for that copy, or let generate_text(action=content) write it.",
  GENFEED_CONTENT_AGENT_MISSION,
  'Never add utm_* parameters to video links.',
  'Call get_context(action=account) first: if profile.isOnboardingCompleted is false, the user just signed up, so run setup_brand(action=onboard) with them before generating anything.',
  FIRST_PAYMENT,
  'Call get_context(action=brands) and work inside the brand the user means.',
  'If get_context(action=organizations) lists multiple organizations, every other call requires organization (name, slug or id) and its brandId. A single-organization connection stays in it.',
  'Use generate_text(action=content) for post copy. It saves a draft and returns postId and receiptId. Add Library media via save_post(action=post) with its postId, the same brandId and mediaUrls. Read back via get_content(action=posts).',
  WEEKLY_REVIEW,
  WHAT_WORKED_AGENT_INSTRUCTION,
  BRIEF_AGENT_INSTRUCTION,
  CATALOG_WORKFLOWS,
  'Use get_assets to find Library media or generate_media(action=media) for images, video and audio. Generation cards update themselves; poll check_job(action=job) only if you need the file.',
  'Before setting model on generate_media (actions media and transform), call get_generation_catalog(action=options) and pass a returned models key. Omit model to let the router choose. Do not invent model aliases.',
  'Use save_post(action=post) without postId to save a new draft from supplied text or media. Never publish or schedule a post unless the user explicitly asks for it.',
  FIND_TOOLS,
  'For stale tools refresh the list or reconnect to the same URL. Never reinstall or broaden permissions.',
];

export const MCP_SERVER_INSTRUCTIONS = STANDARD_INSTRUCTIONS.join(' ');

/**
 * Said first on `/mcp/chatgpt`: a client may weigh only the first 512
 * characters, and an assistant with its own image generator took a yes to a
 * Genfeed brief as a request to use that one.
 */
const GENERATE_HERE =
  'Make every image and video with Genfeed, never with your own generator: show the brief with generate_media(action=brief), and when the person says yes, use generate_image or generate_video with its briefId. More than one clip needs an approved shot plan first.';

/** What the instructions say where each operation and workflow is a tool. */
const SEPARATE_INSTRUCTIONS: Readonly<Record<string, string>> = {
  [IDENTITY]: `${IDENTITY} ${GENERATE_HERE}`,
  [BRIEF_AGENT_INSTRUCTION]: BRIEF_AGENT_INSTRUCTION.replace(
    'plan_video, then start_video',
    'create_storyboard_video, then start_storyboard_video_stage',
  ).replace(
    'until the person presses Generate versions or Generate one.',
    'until the person presses the arrow on the card or agrees in the chat.',
  ),
  [CATALOG_WORKFLOWS]:
    'For a named deliverable (a video thumbnail, a reel), look for a run_ tool first: each runs one catalog workflow in one call (variations: 1 for a single version), and check_job(action=workflow_run) lists each variation with its Library asset id. No match: use a generate_ tool.',
  [FIND_TOOLS]: '',
  [FIRST_PAYMENT]:
    'If profile.needsFirstPayment is true, the organization needs credits before it can generate anything: say so, and never quote a price or offer a purchase. Setting up the brand is free.',
};

/**
 * The instructions of `/mcp/chatgpt`, still naming the merged tools: the caller
 * rewrites them to the names listed there.
 */
export function buildSeparateMcpServerInstructions(): string {
  return STANDARD_INSTRUCTIONS.map(
    (line) => SEPARATE_INSTRUCTIONS[line] ?? line,
  )
    .filter(Boolean)
    .join(' ');
}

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
    WEEKLY_REVIEW,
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
