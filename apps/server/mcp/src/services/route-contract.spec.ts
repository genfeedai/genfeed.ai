import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_TOOLS,
  getMcpCatalogOperations,
  getToolsForSurface,
} from '@genfeedai/actions';
import { TOOL_DISCOVERY_TOOL_NAMES } from '@mcp/tools/tool-discovery.tool';

/**
 * Route-contract test (PR 5/6). The MCP server is a thin HTTP proxy: every tool
 * handler calls a path on the main API. Nothing in the type system links the
 * client path the MCP calls to a route the API actually mounts, so a rename or
 * a wrong prefix ships a tool the server advertises but that 404s at call time
 * (the "dead-wired" class this PR fixes — e.g. the client called
 * `/integrations/*-ads/*` while the controllers mount `/services/*-ads/*`).
 *
 * This spec is that missing link. For every MCP-surfaced tool it declares the
 * `{ method, path }` the client hits and the controller that must mount it, then
 * statically verifies the controller source really declares that
 * `@Controller(prefix)` + method decorator. It is deliberately source-based (no
 * API boot, no DB) so it runs in the MCP package's focused suite; it goes RED if
 * a depended-on route is renamed, moved, or deleted.
 *
 * The boot-time drift guard (PR 2/6) proves tool→executor coverage; this proves
 * executor→mounted-route. Together they close the dead-wiring gap.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const apiSrc = path.resolve(here, '../../../api/src');

/** A tool that dispatches through the agent-executor to a single shared route. */
const BASE_CRUD_LIST = '__BASE_CRUD_LIST__';
const BASE_CRUD_CREATE = '__BASE_CRUD_CREATE__';

/**
 * Controllers the MCP proxy depends on. `prefix` is the `@Controller(...)`
 * argument (after the global `v1` prefix); `baseCrud` marks controllers that
 * inherit their collection routes from `BaseCRUDController`.
 */
const API_CONTROLLERS: Record<string, { file: string; prefix: string }> = {
  postFollowUps: {
    file: 'collections/post-follow-ups/controllers/post-follow-ups.controller.ts',
    prefix: 'post-follow-ups',
  },
  brandSettings: {
    file: 'collections/brands/controllers/brand-settings.controller.ts',
    prefix: 'brands/:id/settings',
  },
  contentAgents: {
    file: 'collections/agent-strategies/controllers/brand-content-agents.controller.ts',
    prefix: 'brands/:brandId/content-agents',
  },
  credentialSettings: {
    file: 'collections/credentials/controllers/credential-settings.controller.ts',
    prefix: 'credentials/:credentialId/settings',
  },
  organizationSettings: {
    file: 'collections/organizations/controllers/organizations-settings.controller.ts',
    prefix: 'organizations',
  },
  brandKitEdits: {
    file: 'collections/brands/controllers/brand-kit-edits.controller.ts',
    prefix: 'brands/:id/brand-kit',
  },
  campaigns: {
    file: 'collections/campaigns/controllers/campaigns.controller.ts',
    prefix: 'campaigns',
  },
  storyboardRuns: {
    file: 'collections/content-runs/controllers/storyboard-runs.controller.ts',
    prefix: 'brands/:brandId/storyboard-runs',
  },
  models3d: {
    file: 'endpoints/v1/models3d/models3d.controller.ts',
    prefix: 'models3d',
  },
  remixRuns: {
    file: 'collections/content-runs/controllers/content-runs.controller.ts',
    prefix: '',
  },
  remixGeneration: {
    file: 'collections/content-runs/controllers/brand-remix-generation.controller.ts',
    prefix: '',
  },
  socialSources: {
    file: 'collections/social-sources/controllers/social-sources.controller.ts',
    prefix: 'social-sources',
  },
  adsResearch: {
    file: 'endpoints/ads-research/ads-research.controller.ts',
    prefix: 'ads/research',
  },
  agentTools: {
    file: 'services/agent-orchestrator/agent-tools.controller.ts',
    prefix: 'agent-tools',
  },
  agentThreads: {
    file: 'collections/agent-threads/controllers/agent-threads.controller.ts',
    prefix: 'agent/threads',
  },
  agentOrchestrator: {
    file: 'services/agent-orchestrator/agent-orchestrator.controller.ts',
    prefix: 'agent',
  },
  agentTurnReply: {
    file: 'services/agent-threading/controllers/agent-turn-reply.controller.ts',
    prefix: 'agent/threads/:threadId/turns',
  },
  approvals: {
    file: 'collections/mcp-approvals/controllers/mcp-approvals.controller.ts',
    prefix: 'mcp-approvals',
  },
  articles: {
    file: 'collections/articles/controllers/articles.controller.ts',
    prefix: 'articles',
  },
  presets: {
    file: 'collections/presets/controllers/presets.controller.ts',
    prefix: 'presets',
  },
  credentials: {
    file: 'collections/credentials/controllers/credentials.controller.ts',
    prefix: 'credentials',
  },
  credentialsPublishing: {
    file: 'collections/credentials/controllers/credentials-publishing.controller.ts',
    prefix: 'credentials',
  },
  contentPerformance: {
    file: 'collections/content-performance/controllers/content-performance.controller.ts',
    prefix: 'content-performance',
  },
  ingredients: {
    file: 'collections/ingredients/controllers/ingredients-relationships.controller.ts',
    prefix: 'ingredients',
  },
  ingredientsOperations: {
    file: 'collections/ingredients/controllers/ingredients-operations.controller.ts',
    prefix: 'ingredients',
  },
  personas: {
    file: 'collections/personas/controllers/personas.controller.ts',
    prefix: 'personas',
  },
  personaReferences: {
    file: 'collections/personas/controllers/persona-references.controller.ts',
    prefix: 'personas',
  },
  characterLifecycle: {
    file: 'collections/personas/controllers/character-lifecycle.controller.ts',
    prefix: 'personas',
  },
  ingredientsMoves: {
    file: 'collections/ingredients/controllers/ingredients-moves.controller.ts',
    prefix: 'ingredients',
  },
  postsRemoval: {
    file: 'collections/posts/controllers/operations/posts-removal.controller.ts',
    prefix: 'posts',
  },
  postsPlatformEdit: {
    file: 'collections/posts/controllers/operations/posts-platform-edit.controller.ts',
    prefix: 'posts',
  },
  workflowCrud: {
    file: 'collections/workflows/controllers/workflow-crud.controller.ts',
    prefix: 'workflows',
  },
  workflowMarketplace: {
    file: 'collections/workflows/controllers/workflow-marketplace.controller.ts',
    prefix: 'workflows',
  },
  workflowExecution: {
    file: 'collections/workflows/controllers/workflow-execution.controller.ts',
    prefix: 'workflows',
  },
  workflowExecutions: {
    file: 'collections/workflow-executions/controllers/workflow-executions.controller.ts',
    prefix: 'workflow-executions',
  },
  socialInbox: {
    file: 'collections/social-inbox/controllers/social-inbox.controller.ts',
    prefix: 'messages',
  },
  clipperProjects: {
    file: 'collections/clipper-projects/clipper-projects.controller.ts',
    prefix: 'clipper-projects',
  },
  editorProjects: {
    file: 'collections/editor-projects/editor-projects.controller.ts',
    prefix: 'editor-projects',
  },
  tasks: {
    file: 'collections/tasks/controllers/tasks.controller.ts',
    prefix: 'tasks',
  },
  taskComments: {
    file: 'collections/task-comments/controllers/task-comments.controller.ts',
    prefix: 'tasks/:taskId/comments',
  },
  activities: {
    file: 'collections/activities/controllers/activities.controller.ts',
    prefix: 'activities',
  },
  reviewInbox: {
    file: 'collections/review-inbox/controllers/review-inbox.controller.ts',
    prefix: 'review-inbox',
  },
  turboRuns: {
    file: 'services/turbo-run/turbo-run.controller.ts',
    prefix: 'turbo-runs',
  },
  clipperProjectGeneration: {
    file: 'collections/clipper-projects/clipper-project-generation.controller.ts',
    prefix: 'clipper-projects',
  },
  clipperProjectIngestion: {
    file: 'collections/clipper-projects/clipper-project-ingestion.controller.ts',
    prefix: 'clipper-projects',
  },
  clipperProjectHighlights: {
    file: 'collections/clipper-projects/clipper-project-highlights.controller.ts',
    prefix: 'clipper-projects',
  },
  postGroups: {
    file: 'collections/post-groups/controllers/post-groups.controller.ts',
    prefix: 'post-groups',
  },
  schedules: {
    file: 'collections/schedules/controllers/schedules.controller.ts',
    prefix: 'schedules',
  },
  metaAds: {
    file: 'services/integrations/meta-ads/controllers/meta-ads.controller.ts',
    prefix: 'services/meta-ads',
  },
  googleAds: {
    file: 'services/integrations/google-ads/controllers/google-ads.controller.ts',
    prefix: 'services/google-ads',
  },
  organizations: {
    file: 'collections/organizations/controllers/organizations.controller.ts',
    prefix: 'organizations',
  },
  adsGatewayWrite: {
    file: 'services/ads-gateway/ads-gateway-write.controller.ts',
    prefix: 'ads',
  },
  adsGateway: {
    file: 'services/ads-gateway/ads-gateway.controller.ts',
    prefix: 'ads',
  },
  skillsPro: {
    file: 'skills-pro/controllers/skill-download.controller.ts',
    prefix: 'skills-pro',
  },
  skillLibrary: {
    file: 'collections/skills/controllers/skill-library.controller.ts',
    prefix: 'skills',
  },
  adminOrganizations: {
    file: 'endpoints/admin/organizations-report/organizations-report.controller.ts',
    prefix: 'admin/organizations',
  },
  adminOrganizationApps: {
    file: 'endpoints/admin/organization-apps-report/organization-apps-report.controller.ts',
    prefix: 'admin/organization-apps',
  },
  adminOrganizationBrands: {
    file: 'endpoints/admin/organization-brands/organization-brands.controller.ts',
    prefix: 'admin/organizations/:organizationId/brands',
  },
  adminOrganizationBrandOs: {
    file: 'endpoints/admin/organization-brands/organization-brand-os.controller.ts',
    prefix: 'admin/organizations/:organizationId/brands/:brandId/brand-os',
  },
  adminOrganizationMembers: {
    file: 'endpoints/admin/organization-members/organization-members.controller.ts',
    prefix: 'admin/organizations/:organizationId/members',
  },
  adminOrganizationCredits: {
    file: 'endpoints/admin/organization-credits/organization-credits.controller.ts',
    prefix: 'admin/organizations/:organizationId/credits',
  },
};

interface ContractRoute {
  /** HTTP method decorator: Get | Post | Patch | Put | Delete */
  method: 'Get' | 'Post' | 'Patch' | 'Put' | 'Delete';
  /** The method-decorator argument, '' for a bare decorator, or BASE_CRUD_LIST. */
  sub: string;
  /** Key into API_CONTROLLERS. */
  controller: keyof typeof API_CONTROLLERS;
  /** Surfaced MCP tools that depend on this route. */
  tools: string[];
}

/**
 * Every non-agent-executor MCP tool's client path ↔ the API route that mounts
 * it. Agent-executor tools (those in `CuratedActionName`) all proxy through
 * `POST /agent-tools/:name/execute`; they are covered by the single agentTools
 * route below plus the coverage assertion.
 */
const ROUTE_CONTRACT: ContractRoute[] = [
  ...[
    { method: 'Get' as const, sub: '' },
    { method: 'Get' as const, sub: ':id' },
    { method: 'Post' as const, sub: '' },
    { method: 'Patch' as const, sub: ':id' },
  ].map((route) => ({
    ...route,
    controller: 'campaigns',
    tools: ['manage_campaign'],
  })),

  {
    method: 'Post',
    sub: '',
    controller: 'storyboardRuns',
    tools: ['create_storyboard_remix'],
  },
  {
    method: 'Post',
    sub: ':runId/shots/:shotId/character-replacement',
    controller: 'storyboardRuns',
    tools: ['replace_storyboard_character'],
  },
  {
    method: 'Get',
    sub: ':runId/capabilities',
    controller: 'storyboardRuns',
    tools: ['storyboard_run_capabilities'],
  },
  { method: 'Post', sub: '', controller: 'models3d', tools: ['render_3d'] },
  { method: 'Get', sub: ':id', controller: 'models3d', tools: ['get_model3d'] },
  {
    method: 'Post',
    sub: 'import-post',
    controller: 'socialSources',
    tools: ['import_source_post'],
  },
  {
    method: 'Post',
    sub: 'import',
    controller: 'adsResearch',
    tools: ['import_research_ad'],
  },
  {
    method: 'Post',
    sub: 'brands/:brandId/content-runs/remixes',
    controller: 'remixRuns',
    tools: ['create_remix_concept'],
  },
  {
    method: 'Get',
    sub: 'content-runs/:id/remix',
    controller: 'remixRuns',
    tools: [
      'get_remix_run',
      'quote_remix_generation',
      'start_remix_generation',
      'control_remix_generation',
    ],
  },
  {
    method: 'Patch',
    sub: 'content-runs/:id/remix',
    controller: 'remixRuns',
    tools: ['update_remix_concept'],
  },
  {
    method: 'Patch',
    sub: 'content-runs/:id/remix/scenes/source',
    controller: 'remixRuns',
    tools: ['attach_remix_analysis_source'],
  },
  {
    method: 'Post',
    sub: 'content-runs/:id/remix/generation/quote',
    controller: 'remixGeneration',
    tools: ['quote_remix_generation'],
  },
  {
    method: 'Post',
    sub: 'content-runs/:id/remix/generation/execute',
    controller: 'remixGeneration',
    tools: ['start_remix_generation'],
  },
  {
    method: 'Post',
    sub: 'content-runs/:id/remix/scenes/quote',
    controller: 'remixRuns',
    tools: ['quote_remix_generation'],
  },
  {
    method: 'Post',
    sub: 'content-runs/:id/remix/scenes/execute',
    controller: 'remixRuns',
    tools: ['start_remix_generation'],
  },
  {
    method: 'Post',
    sub: 'content-runs/:id/remix/scenes/cancel',
    controller: 'remixRuns',
    tools: ['control_remix_generation'],
  },
  {
    method: 'Post',
    sub: 'content-runs/:id/remix/scenes/resume',
    controller: 'remixRuns',
    tools: ['control_remix_generation'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'presets',
    tools: ['get_presets', 'get_preset'],
  },
  // ── Skills Pro organization entitlements ──
  {
    method: 'Post',
    sub: 'scoped',
    controller: 'skillLibrary',
    tools: ['create_skill'],
  },
  {
    method: 'Post',
    sub: ':id/fork',
    controller: 'skillLibrary',
    tools: ['fork_skill'],
  },
  {
    method: 'Get',
    sub: ':id/export',
    controller: 'skillLibrary',
    tools: ['export_skill'],
  },
  {
    method: 'Post',
    sub: ':id/publish',
    controller: 'skillLibrary',
    tools: ['publish_skill'],
  },
  {
    method: 'Post',
    sub: ':id/archive',
    controller: 'skillLibrary',
    tools: ['archive_skill'],
  },
  {
    method: 'Post',
    sub: ':id/rollback',
    controller: 'skillLibrary',
    tools: ['rollback_skill'],
  },
  {
    method: 'Post',
    sub: 'verify',
    controller: 'skillsPro',
    tools: ['verify_skills_pro_entitlement'],
  },
  {
    method: 'Post',
    sub: 'install',
    controller: 'skillsPro',
    tools: ['install_skills_pro_skill'],
  },

  // ── Operator layer on /mcp/admin: the reviewed /admin/* routes ──
  {
    method: 'Get',
    sub: '',
    controller: 'adminOrganizations',
    tools: ['get_operator'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'adminOrganizationApps',
    tools: ['get_operator'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'adminOrganizationBrands',
    tools: ['get_operator', 'manage_operator'],
  },
  {
    method: 'Get',
    sub: ':brandId',
    controller: 'adminOrganizationBrands',
    tools: ['get_operator', 'manage_operator'],
  },
  {
    method: 'Post',
    sub: '',
    controller: 'adminOrganizationBrands',
    tools: ['manage_operator'],
  },
  {
    method: 'Patch',
    sub: ':brandId',
    controller: 'adminOrganizationBrands',
    tools: ['manage_operator'],
  },
  {
    method: 'Post',
    sub: 'approve',
    controller: 'adminOrganizationBrandOs',
    tools: ['manage_operator'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'adminOrganizationMembers',
    tools: ['get_operator', 'manage_operator'],
  },
  {
    method: 'Post',
    sub: '',
    controller: 'adminOrganizationMembers',
    tools: ['manage_operator'],
  },
  {
    method: 'Get',
    sub: 'usage',
    controller: 'adminOrganizationCredits',
    tools: ['get_operator', 'manage_operator'],
  },
  {
    method: 'Get',
    sub: 'ledger',
    controller: 'adminOrganizationCredits',
    tools: ['get_operator'],
  },
  {
    method: 'Post',
    sub: '',
    controller: 'adminOrganizationCredits',
    tools: ['manage_operator'],
  },

  // ── Agent executor (shared route for all CuratedActionName tools) ──
  // The content analytics tools are catalog REST tools, not `CuratedActionName`s,
  // but they proxy to the agent executor — so they are named here explicitly
  // rather than being covered by the blanket agent-executor entry.
  {
    method: 'Post',
    sub: ':name/execute',
    controller: 'agentTools',
    tools: ['get_video_analytics', 'get_content_analytics'],
  },
  // onboard_brand is MCP-only; each action proxies onto an onboarding agent
  // tool through the same execute route (#6268).
  {
    method: 'Post',
    sub: ':name/execute',
    controller: 'agentTools',
    tools: ['onboard_brand'],
  },

  // ── Agent chat ──
  {
    method: 'Post',
    sub: '',
    controller: 'agentThreads',
    tools: ['create_chat'],
  },
  // Every tool of a local CLI turn resolves its thread's organization here.
  { method: 'Get', sub: ':threadId', controller: 'agentThreads', tools: [] },
  {
    method: 'Post',
    sub: 'threads/:threadId/turns',
    controller: 'agentOrchestrator',
    tools: ['send_chat_message'],
  },
  {
    method: 'Get',
    sub: ':runId',
    controller: 'agentTurnReply',
    tools: ['get_chat_reply'],
  },
  // ── Approvals (createApproval + resolve_approval) ──
  { method: 'Post', sub: '', controller: 'approvals', tools: [] },
  { method: 'Get', sub: ':id', controller: 'approvals', tools: [] },
  {
    method: 'Post',
    sub: ':id/resolve',
    controller: 'approvals',
    tools: ['resolve_approval'],
  },
  { method: 'Post', sub: ':id/result', controller: 'approvals', tools: [] },

  // ── Legacy media / content ──
  {
    method: 'Get',
    sub: BASE_CRUD_LIST,
    controller: 'articles',
    tools: ['get_articles'],
  },
  {
    method: 'Get',
    sub: ':id',
    controller: 'articles',
    tools: ['get_articles'],
  },
  {
    method: 'Post',
    sub: BASE_CRUD_CREATE,
    controller: 'articles',
    tools: ['create_article_draft'],
  },
  {
    method: 'Get',
    sub: ':articleId/preview-links',
    controller: 'articles',
    tools: ['get_article_preview'],
  },
  {
    method: 'Patch',
    sub: ':articleId',
    controller: 'articles',
    tools: ['publish_article', 'update_article_draft'],
  },

  // ── Analytics → content-performance (video/content analytics) ──
  {
    method: 'Get',
    sub: '',
    controller: 'contentPerformance',
    tools: [],
  },
  {
    method: 'Get',
    sub: ':id',
    controller: 'contentPerformance',
    tools: ['get_linkedin_analytics'],
  },

  // ── LinkedIn ──
  {
    method: 'Get',
    sub: 'mentions',
    controller: 'credentialsPublishing',
    tools: ['get_linkedin_connection_status'],
  },

  // ── Account management ──
  {
    method: 'Get',
    sub: '',
    controller: 'organizations',
    tools: ['get_orgs'],
  },
  {
    method: 'Get',
    sub: ':ingredientId/metadata',
    controller: 'ingredients',
    tools: ['get_job_status'],
  },

  // ── Editing and deleting a post (with its media) and a Library asset ──
  {
    method: 'Post',
    sub: ':postId/platform-edits',
    controller: 'postsPlatformEdit',
    tools: ['edit_published_post'],
  },
  {
    method: 'Post',
    sub: ':postId/deletions',
    controller: 'postsRemoval',
    tools: ['delete_post'],
  },
  {
    method: 'Delete',
    sub: ':ingredientId',
    controller: 'ingredientsOperations',
    tools: ['delete_asset'],
  },
  {
    method: 'Post',
    sub: 'moves',
    controller: 'ingredientsMoves',
    tools: ['move_library_assets'],
  },

  // ── Saving a Library image as a character ──
  {
    method: 'Post',
    sub: 'from-sheet',
    controller: 'personas',
    tools: ['save_character'],
  },

  // ── A character's reference pictures ──
  {
    method: 'Post',
    sub: ':id/references',
    controller: 'personaReferences',
    tools: ['add_character_pictures'],
  },
  {
    method: 'Put',
    sub: ':id/references',
    controller: 'personaReferences',
    tools: ['reorder_character_pictures'],
  },
  {
    method: 'Delete',
    sub: ':id/references/:ingredientId',
    controller: 'personaReferences',
    tools: ['remove_character_picture'],
  },
  {
    method: 'Get',
    sub: ':id/usage',
    controller: 'characterLifecycle',
    tools: ['check_character'],
  },
  {
    method: 'Get',
    sub: ':id/merge',
    controller: 'characterLifecycle',
    tools: ['check_character'],
  },
  {
    method: 'Post',
    sub: ':id/merge',
    controller: 'characterLifecycle',
    tools: ['merge_characters'],
  },
  {
    method: 'Delete',
    sub: ':id',
    controller: 'personas',
    tools: ['delete_character'],
  },

  // ── Workflows (control + status) ──
  {
    method: 'Get',
    sub: ':workflowId',
    controller: 'workflowCrud',
    tools: ['inspect_workflow', 'get_workflow_status'],
  },
  {
    method: 'Post',
    sub: '',
    controller: 'workflowCrud',
    tools: ['duplicate_workflow'],
  },
  {
    method: 'Get',
    sub: 'templates',
    controller: 'workflowMarketplace',
    tools: ['get_workflow_templates'],
  },
  {
    method: 'Patch',
    sub: ':workflowId',
    controller: 'workflowCrud',
    tools: ['set_workflow_schedule'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'workflowExecutions',
    tools: ['get_workflow_runs'],
  },
  {
    method: 'Get',
    sub: ':id',
    controller: 'workflowExecutions',
    tools: ['get_workflow_run'],
  },
  {
    method: 'Post',
    sub: ':workflowId/executions/:executionId/approve',
    controller: 'workflowExecution',
    tools: ['answer_approval'],
  },

  // ── Social inbox ──
  {
    method: 'Get',
    sub: '',
    controller: 'socialInbox',
    tools: ['get_social_conversations'],
  },
  {
    method: 'Get',
    sub: ':conversationId',
    controller: 'socialInbox',
    tools: ['get_social_conversation'],
  },
  {
    method: 'Get',
    sub: ':conversationId/messages',
    controller: 'socialInbox',
    tools: ['get_social_conversation'],
  },
  {
    method: 'Post',
    sub: ':conversationId/drafts',
    controller: 'socialInbox',
    tools: ['create_social_reply_draft'],
  },
  {
    method: 'Patch',
    sub: ':conversationId/drafts/:messageId',
    controller: 'socialInbox',
    tools: ['approve_social_draft', 'reject_social_draft'],
  },
  {
    method: 'Post',
    sub: ':conversationId/replies',
    controller: 'socialInbox',
    tools: ['post_social_reply'],
  },
  {
    method: 'Post',
    sub: ':conversationId/dms',
    controller: 'socialInbox',
    tools: ['send_social_dm'],
  },
  {
    method: 'Patch',
    sub: ':conversationId',
    controller: 'socialInbox',
    tools: [
      'tag_social_conversation',
      'assign_social_conversation',
      'mark_social_conversation_resolved',
    ],
  },

  // ── Clip projects ──
  {
    method: 'Post',
    sub: 'from-ingredient',
    controller: 'clipperProjectIngestion',
    tools: ['analyze_clipper_project'],
  },
  {
    method: 'Get',
    sub: ':projectId/highlights',
    controller: 'clipperProjectHighlights',
    tools: ['get_clipper_highlights'],
  },
  {
    method: 'Get',
    sub: ':id',
    controller: 'clipperProjects',
    tools: ['get_clipper_project'],
  },

  // ── Workspace: tasks, review inbox, activity ──
  {
    method: 'Get',
    sub: BASE_CRUD_LIST,
    controller: 'tasks',
    tools: ['get_tasks'],
  },
  { method: 'Get', sub: ':id', controller: 'tasks', tools: ['get_task'] },
  { method: 'Post', sub: '', controller: 'tasks', tools: ['create_task'] },
  { method: 'Patch', sub: ':id', controller: 'tasks', tools: ['manage_task'] },
  {
    method: 'Patch',
    sub: '',
    controller: 'brandSettings',
    tools: ['manage_brand_settings'],
  },
  {
    method: 'Delete',
    sub: '',
    controller: 'brandSettings',
    tools: ['manage_brand_settings'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'contentAgents',
    tools: ['manage_content_agent'],
  },
  {
    method: 'Patch',
    sub: ':agentId/daily-video-plan',
    controller: 'contentAgents',
    tools: ['manage_content_agent'],
  },
  {
    method: 'Post',
    sub: ':agentId/pause',
    controller: 'contentAgents',
    tools: ['manage_content_agent'],
  },
  {
    method: 'Get',
    sub: 'disconnect-preview',
    controller: 'credentialSettings',
    tools: ['manage_channel_settings'],
  },
  {
    method: 'Delete',
    sub: '',
    controller: 'credentialSettings',
    tools: ['manage_channel_settings'],
  },
  {
    method: 'Get',
    sub: ':credentialId/posting-times',
    controller: 'credentialsPublishing',
    tools: ['manage_channel_settings'],
  },
  {
    method: 'Put',
    sub: ':credentialId/posting-times',
    controller: 'credentialsPublishing',
    tools: ['manage_channel_settings'],
  },
  {
    method: 'Get',
    sub: ':organizationId/settings',
    controller: 'organizationSettings',
    tools: ['manage_organization_settings'],
  },
  {
    method: 'Patch',
    sub: ':organizationId/settings',
    controller: 'organizationSettings',
    tools: ['manage_organization_settings'],
  },
  {
    method: 'Patch',
    sub: 'visual-identity',
    controller: 'brandKitEdits',
    tools: ['manage_brand_kit'],
  },
  {
    method: 'Patch',
    sub: 'identity',
    controller: 'brandKitEdits',
    tools: ['manage_brand_kit'],
  },
  {
    method: 'Get',
    sub: 'approval',
    controller: 'brandKitEdits',
    tools: ['manage_brand_kit'],
  },
  {
    method: 'Post',
    sub: 'approve',
    controller: 'brandKitEdits',
    tools: ['manage_brand_kit'],
  },
  {
    method: 'Patch',
    sub: 'writing-voice',
    controller: 'brandKitEdits',
    tools: ['manage_brand_kit'],
  },
  {
    method: 'Patch',
    sub: 'strategy',
    controller: 'brandKitEdits',
    tools: ['manage_brand_kit'],
  },
  {
    method: 'Post',
    sub: '',
    controller: 'taskComments',
    tools: ['manage_task'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'turboRuns',
    tools: ['get_review_queue'],
  },
  {
    method: 'Get',
    sub: ':id',
    controller: 'turboRuns',
    tools: ['get_review_queue'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'reviewInbox',
    tools: ['get_inbox', 'get_review_queue'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'activities',
    tools: ['get_activity'],
  },

  // ── Scheduler releases ──
  {
    method: 'Post',
    sub: '',
    controller: 'postGroups',
    tools: ['create_scheduled_release'],
  },
  {
    method: 'Get',
    sub: ':id',
    controller: 'postGroups',
    tools: ['get_scheduled_release'],
  },
  {
    method: 'Get',
    sub: '',
    controller: 'postFollowUps',
    tools: ['manage_post_follow_up'],
  },
  {
    method: 'Post',
    sub: '',
    controller: 'postFollowUps',
    tools: ['manage_post_follow_up'],
  },
  {
    method: 'Patch',
    sub: ':id',
    controller: 'postFollowUps',
    tools: ['manage_post_follow_up'],
  },
  {
    method: 'Post',
    sub: ':id/approve',
    controller: 'postFollowUps',
    tools: ['manage_post_follow_up'],
  },
  {
    method: 'Delete',
    sub: ':id',
    controller: 'postFollowUps',
    tools: ['manage_post_follow_up'],
  },
  // Field updates and lifecycle ({ action }) share PATCH :id.
  {
    method: 'Patch',
    sub: ':id',
    controller: 'postGroups',
    tools: ['update_scheduled_release', 'control_scheduled_release'],
  },
  {
    method: 'Patch',
    sub: ':id/targets/:targetId',
    controller: 'postGroups',
    tools: ['update_scheduled_release'],
  },
  {
    method: 'Get',
    sub: 'channel-capabilities',
    controller: 'schedules',
    tools: ['get_scheduler_capabilities'],
  },
  {
    method: 'Get',
    sub: 'brand/:brandId/publishing-readiness',
    controller: 'credentialsPublishing',
    tools: ['get_brand_publishing_readiness'],
  },
  {
    method: 'Get',
    sub: 'channel-capabilities/:platform',
    controller: 'schedules',
    tools: ['get_scheduler_capabilities'],
  },
  {
    method: 'Post',
    sub: 'channel-capabilities/validate',
    controller: 'schedules',
    tools: ['validate_scheduler_target'],
  },

  {
    method: 'Get',
    sub: ':credentialId/instagram/audio',
    controller: 'credentialsPublishing',
    tools: ['search_instagram_music'],
  },

  // ── Meta Ads (services/meta-ads) ──
  {
    method: 'Get',
    sub: 'accounts',
    controller: 'metaAds',
    tools: ['get_meta_ad_accounts'],
  },
  {
    method: 'Get',
    sub: 'campaigns',
    controller: 'metaAds',
    tools: ['get_meta_campaigns'],
  },
  {
    method: 'Get',
    sub: 'campaigns/compare',
    controller: 'metaAds',
    tools: ['compare_meta_campaigns'],
  },
  {
    method: 'Get',
    sub: 'campaigns/:id/insights',
    controller: 'metaAds',
    tools: ['get_meta_campaign_insights'],
  },
  {
    method: 'Get',
    sub: 'adsets/:id/insights',
    controller: 'metaAds',
    tools: ['get_meta_adset_insights'],
  },
  {
    method: 'Get',
    sub: 'ads/:id/insights',
    controller: 'metaAds',
    tools: ['get_meta_ad_insights'],
  },
  {
    method: 'Get',
    sub: 'creatives',
    controller: 'metaAds',
    tools: ['get_meta_ad_creatives'],
  },
  {
    method: 'Get',
    sub: 'top-performers',
    controller: 'metaAds',
    tools: ['get_meta_top_performers'],
  },

  // ── Google Ads (services/google-ads) ──
  {
    method: 'Get',
    sub: 'customers',
    controller: 'googleAds',
    tools: ['get_google_ads_customers'],
  },
  {
    method: 'Get',
    sub: 'campaigns',
    controller: 'googleAds',
    tools: ['get_google_ads_campaigns'],
  },
  {
    method: 'Get',
    sub: 'campaigns/:id/metrics',
    controller: 'googleAds',
    tools: ['get_google_ads_campaign_metrics'],
  },
  {
    method: 'Get',
    sub: 'ad-groups/:id/insights',
    controller: 'googleAds',
    tools: ['get_google_ads_adgroup_insights'],
  },
  {
    method: 'Get',
    sub: 'keywords',
    controller: 'googleAds',
    tools: ['get_google_ads_keyword_performance'],
  },
  {
    method: 'Get',
    sub: 'search-terms/:campaignId',
    controller: 'googleAds',
    tools: ['get_google_ads_search_terms'],
  },

  // ── TikTok Ads (platform-generic ads gateway, `/ads/:platform/*`) ──
  {
    method: 'Get',
    sub: ':platform/accounts',
    controller: 'adsGateway',
    tools: ['get_tiktok_ad_accounts'],
  },
  {
    method: 'Get',
    sub: ':platform/campaigns',
    controller: 'adsGateway',
    tools: ['get_tiktok_campaigns'],
  },
  {
    method: 'Get',
    sub: ':platform/campaigns/:campaignId/insights',
    controller: 'adsGateway',
    tools: ['get_tiktok_campaign_insights'],
  },
  {
    method: 'Get',
    sub: ':platform/top-performers',
    controller: 'adsGateway',
    tools: ['get_tiktok_top_performers'],
  },
  {
    method: 'Get',
    sub: ':platform/adsets',
    controller: 'adsGateway',
    tools: ['get_tiktok_adgroups'],
  },
  {
    method: 'Get',
    sub: ':platform/ads',
    controller: 'adsGateway',
    tools: ['get_tiktok_ads'],
  },

  {
    method: 'Put',
    sub: ':platform/campaigns/:campaignId',
    controller: 'adsGatewayWrite',
    tools: ['update_ads_campaign'],
  },
  {
    method: 'Put',
    sub: ':platform/adsets/:adSetId',
    controller: 'adsGatewayWrite',
    tools: ['update_ads_adset'],
  },
  {
    method: 'Put',
    sub: ':platform/ads/:adId',
    controller: 'adsGatewayWrite',
    tools: ['update_ads_ad'],
  },
  {
    method: 'Post',
    sub: 'meta/library-drafts',
    controller: 'adsGatewayWrite',
    tools: ['create_ads_meta_draft'],
  },
  // ── Ads gateway (platform-generic, backed by IAdsAdapter) ──
  {
    method: 'Get',
    sub: ':platform/adsets/:adSetId/insights',
    controller: 'adsGateway',
    tools: ['get_ads_adset_insights'],
  },
  {
    method: 'Get',
    sub: ':platform/ads/:adId/insights',
    controller: 'adsGateway',
    tools: ['get_ads_ad_insights'],
  },

  // ── Public ads research (saved discovery + live archive keyword search) ──
  {
    method: 'Get',
    sub: 'discover',
    controller: 'adsResearch',
    tools: ['get_ads_discover'],
  },
  {
    method: 'Post',
    sub: 'search',
    controller: 'adsResearch',
    tools: ['get_ads_search'],
  },
];

const readController = (() => {
  const cache = new Map<string, string>();
  return (key: keyof typeof API_CONTROLLERS): string => {
    const { file } = API_CONTROLLERS[key];
    if (!cache.has(key)) {
      cache.set(key, readFileSync(path.join(apiSrc, file), 'utf8'));
    }
    return cache.get(key) as string;
  };
})();

const decoratorFor = (route: ContractRoute): string =>
  route.sub === '' ? `@${route.method}()` : `@${route.method}('${route.sub}')`;

const catalog = getToolsForSurface('mcp').map((tool) => tool.name);
const agentExecutorNames = new Set<string>(
  getToolsForSurface('agent').map((tool) => tool.name),
);

describe('MCP → API route contract', () => {
  it('mounts every controller the MCP proxy depends on at its expected prefix', () => {
    const wrong: string[] = [];
    for (const [key, { prefix }] of Object.entries(API_CONTROLLERS)) {
      const src = readController(key as keyof typeof API_CONTROLLERS);
      if (
        !src.includes(prefix ? `@Controller('${prefix}')` : '@Controller()')
      ) {
        wrong.push(`${key} → @Controller('${prefix}')`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('mounts a real route for every MCP client path', () => {
    const missing: string[] = [];
    for (const route of ROUTE_CONTRACT) {
      const src = readController(route.controller);
      const mounted =
        route.sub === BASE_CRUD_CREATE
          ? src.includes('extends BaseCRUDController') &&
            readFileSync(
              path.join(
                apiSrc,
                'shared/controllers/base-crud/base-crud.controller.ts',
              ),
              'utf8',
            ).includes('@Post()')
          : route.sub === BASE_CRUD_LIST
            ? src.includes('extends BaseCRUDController')
            : src.includes(decoratorFor(route));
      if (!mounted) {
        const shown =
          route.sub === BASE_CRUD_LIST
            ? `${route.controller} extends BaseCRUDController (inherited @Get())`
            : `${route.controller} ${decoratorFor(route)}`;
        missing.push(
          `${route.method.toUpperCase()} for [${route.tools.join(', ') || route.controller}] → ${shown}`,
        );
      }
    }
    expect(missing).toEqual([]);
  });

  it('covers every MCP-surfaced tool with a mounted route (no dead-wiring)', () => {
    const contractTools = new Set(ROUTE_CONTRACT.flatMap((r) => r.tools));
    const operationNames = catalog.flatMap((name) => {
      const operations = getMcpCatalogOperations(name);
      return operations.length
        ? operations.map((operation) => operation.executionName)
        : [name];
    });
    const uncovered = operationNames.filter(
      (name) =>
        !agentExecutorNames.has(name) &&
        !contractTools.has(name) &&
        name !== 'resolve_approval' &&
        name !== 'answer_approval' &&
        // The tool discovery meta tool (`find_tools`) is handled entirely
        // in-process against the registry's own catalog — it never calls out
        // to the API, so it has no mounted route to cover.
        !TOOL_DISCOVERY_TOOL_NAMES.has(name),
    );
    expect(uncovered).toEqual([]);
  });

  it('has no stale contract entries (every contract tool is still surfaced)', () => {
    const surfaced = new Set<string>(
      ALL_TOOLS.filter((tool) => tool.surfaces.mcp).map((tool) => tool.name),
    );
    const stale = [...new Set(ROUTE_CONTRACT.flatMap((r) => r.tools))].filter(
      (name) => !surfaced.has(name),
    );
    expect(stale).toEqual([]);
  });
});
