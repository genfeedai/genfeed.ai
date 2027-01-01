import {
  createAvailabilityRewriter,
  getMcpCatalogOperations,
  getRetiredMcpCatalogTool,
  getToolByName,
  isToolAllowedInMcpAccessMode,
  type McpToolOutput,
  rewriteSchemaDescriptions,
} from '@genfeedai/actions';
import type { McpAccessMode } from '@genfeedai/mcp-kit';
import type { UngrantedTool } from '@mcp/shared/interfaces/tool-discovery.interface';
import type { McpToolError } from '@mcp/tools/mcp-tool-error';

export interface McpPermissions {
  anonymous?: boolean;
  scopes?: readonly string[];
  unavailableModules?: readonly string[];
  canManageSettings?: boolean;
  canReadAds?: boolean;
}

const publicNames = new Set([
  'check_channel',
  'get_assets',
  'get_content',
  'find_tools',
]);
export const scopeRules: Readonly<Record<string, readonly string[]>> = {
  answer_approval: ['posts:approve'],
  check_channel: ['brands:read', 'credentials:read'],
  check_job: ['videos:read', 'images:read'],
  control_release: ['posts:schedule', 'posts:publish'],
  create_brand_from_url: ['admin'],
  find_inspiration: ['analytics:read'],
  find_tools: [],
  find_workflows: ['workflows:read'],
  generate_media: ['images:create', 'videos:create'],
  generate_text: ['prompts:create', 'articles:create'],
  get_ads: ['ads:read'],
  get_assets: ['images:read', 'videos:read'],
  get_content: ['posts:read', 'posts:draft', 'posts:schedule', 'articles:read'],
  get_context: ['brands:read'],
  get_generation_catalog: ['images:read', 'videos:read'],
  get_insights: ['analytics:read'],
  get_knowledge: ['knowledge:read'],
  get_operator: ['admin'],
  get_workspace: ['brands:read'],
  manage_ads: ['ads:write'],
  manage_knowledge: ['knowledge:write'],
  manage_operator: ['admin'],
  manage_skill: ['skills:write'],
  manage_social: ['social-inbox:write'],
  manage_workflow: ['workflows:write'],
  manage_workspace: ['posts:draft'],
  resolve_approval: ['admin'],
  run_remix: ['videos:create'],
  run_video_project: ['clips:write'],
  save_post: ['posts:draft'],
  save_remix: ['posts:draft'],
  schedule_release: ['posts:schedule'],
  setup_brand: ['brands:write', 'posts:draft'],
  upload_media: ['images:create', 'videos:create'],
};
const operationScopes: Readonly<Record<string, readonly string[]>> = {
  create_article_draft: ['articles:create'],
  update_article_draft: ['articles:create'],
  get_articles: ['articles:read'],
  get_article_preview: ['articles:read'],
  get_posts: [
    'posts:read',
    'posts:draft',
    'posts:schedule',
    'posts:approve',
    'posts:publish',
  ],
  manage_brand_kit: ['brand-kit:write', 'brands:write'],
  add_character_pictures: ['brand-kit:write', 'brands:write'],
  reorder_character_pictures: ['brand-kit:write', 'brands:write'],
  remove_character_picture: ['brand-kit:write', 'brands:write'],
  check_character: ['brand-kit:write', 'brands:write'],
  merge_characters: ['brand-kit:write', 'brands:write'],
  delete_character: ['brand-kit:write', 'brands:write'],
  manage_organization_settings: ['organization-settings:write'],
  manage_brand_settings: ['brand-settings:write'],
  manage_content_agent: ['brand-settings:write'],
  create_chat: ['agent-chat:write'],
  send_chat_message: ['agent-chat:write'],
  get_chat_reply: ['agent-chat:write'],
  get_clip_context: ['clips:read'],
  get_clipper_projects: ['clips:read'],
  get_clipper_project: ['clips:read'],
  get_clipper_highlights: ['clips:read'],
  get_workflow_run: ['workflows:read'],
  get_workflow_status: ['workflows:read'],
  get_social_conversation: ['social-inbox:read'],
  get_social_conversations: ['social-inbox:read'],
  fetch_x_account_activity: ['social-inbox:read'],
  get_scheduled_release: [
    'posts:read',
    'posts:draft',
    'posts:schedule',
    'posts:approve',
    'posts:publish',
  ],
  draft_brand_voice_profile: ['brand-kit:write', 'brands:write'],
  save_brand_voice_profile: ['brand-kit:write', 'brands:write'],
  manage_channel_settings: ['brand-settings:write'],
  set_generation_settings: ['brand-settings:write'],
  get_inbox: ['social-inbox:read'],
  get_brand_publishing_readiness: [
    'credentials:read',
    'posts:draft',
    'posts:schedule',
    'posts:approve',
    'posts:publish',
  ],
};
const modules: Readonly<Record<string, string>> = {
  ads: 'ads',
  analytics: 'analytics',
  insights: 'analytics',
  workflows: 'automation',
  clipper: 'clipper',
  editor: 'editor',
  scheduler: 'publishing',
  inspiration: 'discovery',
  'social-inbox': 'messages',
  generation: 'playground',
  'visual-code': 'motion',
};
function missingScopeMessage(name: string, required: readonly string[]) {
  // Reconnecting never grants operator access, so it is not suggested there.
  const grantable = required.filter((scope) => scope !== 'admin');
  if (!grantable.length) return `This connection cannot use ${name}.`;
  return `This connection does not have permission to use ${name}. It needs ${grantable.join(' or ')}. Ask the person to reconnect Genfeed and allow it, or to use an API key that has it.`;
}

export function permissionDenial(
  name: string,
  permissions: McpPermissions,
): McpToolError | undefined {
  const canonical = getRetiredMcpCatalogTool(name)?.canonicalName ?? name;
  if (canonical === 'find_tools') return;
  const toolset = getToolByName(name)?.toolset ?? '';
  const moduleId = [
    name === 'generate_turbo_content' ? 'turbo' : undefined,
    name.includes('storyboard') ? 'storyboard' : undefined,
    modules[getToolByName(canonical)?.toolset ?? ''],
    modules[toolset],
  ].find((id) => id && permissions.unavailableModules?.includes(id));
  if (moduleId)
    return {
      code: 'plan_required',
      message: `This organization does not have access to ${moduleId}.`,
    };
  const required =
    operationScopes[name] ??
    (toolset === 'visual-code'
      ? ['visual-code:use']
      : toolset === 'models3d'
        ? [canonical === 'check_job' ? 'models3d:read' : 'models3d:write']
        : scopeRules[canonical]);
  const scopes = permissions.scopes;
  if (
    scopes &&
    !scopes.includes('admin') &&
    !required?.some((scope) => scopes.includes(scope))
  )
    return {
      code: 'insufficient_scope',
      message: missingScopeMessage(canonical, required ?? []),
    };
  if (
    (permissions.canManageSettings === false &&
      [
        'manage_organization_settings',
        'manage_brand_settings',
        'manage_content_agent',
        'manage_channel_settings',
        'set_generation_settings',
        'create_brand_from_url',
      ].includes(name)) ||
    (permissions.canReadAds === false && canonical === 'get_ads')
  )
    return {
      code: 'forbidden_role',
      message: 'Your organization role does not permit this operation.',
    };
}

/**
 * The tools and actions a connection may use. Text that names one it may not
 * use says so instead of sending the model to it.
 */
export function visibleTools(
  tools: McpToolOutput[],
  permissions: McpPermissions,
  mode: McpAccessMode,
): McpToolOutput[] {
  const offered = offeredTools(tools, permissions, mode);
  const rewrite = createAvailabilityRewriter(tools, offered);
  return offered.map((tool) => ({
    ...tool,
    description: rewrite(tool.description),
    inputSchema: rewriteSchemaDescriptions(tool.inputSchema, rewrite),
  }));
}

function offeredTools(
  tools: McpToolOutput[],
  permissions: McpPermissions,
  mode: McpAccessMode,
): McpToolOutput[] {
  return tools.flatMap((tool) => {
    if (permissions.anonymous && !publicNames.has(tool.name)) return [];
    if (!isToolAllowedInMcpAccessMode(mode, tool.name)) return [];
    const operations = getMcpCatalogOperations(tool.name);
    if (!operations.length)
      return permissionDenial(tool.name, permissions) ? [] : [tool];
    const allowed = operations.filter(
      (op) =>
        isToolAllowedInMcpAccessMode(mode, op.executionName) &&
        !permissionDenial(op.executionName, permissions),
    );
    if (!allowed.length) return [];
    if (allowed.length === operations.length) return [tool];
    const properties = tool.inputSchema.properties as Record<
      string,
      { anyOf?: unknown[] }
    >;
    const names = allowed.map((op) => op.action);
    const options = (properties.input.anyOf ?? []).filter((_, i) =>
      allowed.includes(operations[i]),
    );
    return [
      {
        ...tool,
        description: `${tool.description} This connection offers only these actions: ${names.join(', ')}.`,
        inputSchema: {
          ...tool.inputSchema,
          properties: {
            ...properties,
            action: {
              ...properties.action,
              enum: names,
            },
            input: {
              ...properties.input,
              anyOf: options,
            },
          },
        },
      },
    ];
  });
}

/** The tools left out of {@link visibleTools} only for want of a grantable scope. */
export function ungrantedTools(
  tools: McpToolOutput[],
  permissions: McpPermissions,
  mode: McpAccessMode,
): UngrantedTool[] {
  if (permissions.anonymous) return [];
  const visible = new Set(
    visibleTools(tools, permissions, mode).map((tool) => tool.name),
  );
  return tools.flatMap((tool) => {
    if (visible.has(tool.name)) return [];
    const operations = getMcpCatalogOperations(tool.name)
      .map((op) => op.executionName)
      .filter((name) => isToolAllowedInMcpAccessMode(mode, name));
    const denial = (operations.length ? operations : [tool.name])
      .map((name) => permissionDenial(name, permissions))
      .find((item) => item?.code === 'insufficient_scope');
    return denial ? [{ reason: denial.message, tool }] : [];
  });
}
