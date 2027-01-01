import { ToolRegistryService } from '@mcp/services/tool-registry.service';

/**
 * Unit coverage for the dispatch classifier + boot-time drift guard. The
 * classifier is the single source of truth for which executor runs a tool; the
 * guard rejects any MCP-surfaced tool it cannot route (this is the check that
 * would have caught the ~25 dead-wired tools at boot instead of at call time).
 *
 * `@genfeedai/actions` is mocked so the guard sees a controllable registry;
 * the agent surface retains its real catalog so classification uses the same
 * executor names as production.
 */

const mockState = vi.hoisted(() => ({
  tools: [] as { name: string }[],
}));

vi.mock('@genfeedai/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/actions')>();
  return {
    ...actual,
    get ALL_TOOLS() {
      return [
        ...actual.ALL_TOOLS,
        ...mockState.tools.map((tool) => ({
          ...tool,
          surfaces: { mcp: true },
        })),
      ];
    },
    getToolByName: vi.fn(),
    getToolsForSurface: vi.fn(
      (surface: Parameters<typeof actual.getToolsForSurface>[0]) =>
        surface === 'mcp'
          ? mockState.tools
          : actual.getToolsForSurface(surface),
    ),
    toMcpTools: vi.fn((tools) => tools),
  };
});

describe('ToolRegistryService.classify', () => {
  it.each([
    // Tool discovery meta tools are handled entirely in-process (no API
    // call); they classify first so nothing else can shadow them.
    ['manage_campaign', 'content'],
    ['get_review_queue', 'workspace-app'],
    ['manage_task', 'workspace-app'],
    ['manage_brand_kit', 'brand-kit'],
    ['manage_organization_settings', 'owner-settings'],
    ['manage_brand_settings', 'brand-settings'],
    ['manage_channel_settings', 'channel-settings'],
    ['manage_content_agent', 'content-agent'],
    ['request_media_upload', 'agent-executor'],
    ['complete_media_upload', 'agent-executor'],
    ['find_tools', 'tool-discovery'],
    ['send_chat_message', 'agent-chat'],
    ['get_chat_reply', 'agent-chat'],
    // inspect_workflow is BOTH an CuratedActionName and a workflow-control tool;
    // precedence must keep it on workflow-control (checked first).
    ['inspect_workflow', 'workflow-control'],
    // The system workflow catalog (#2223) is REST-backed on the workflows
    // collection, so both catalog tools stay on workflow-control even though
    // they are also CuratedActionName members.
    ['get_system_workflow_catalog', 'workflow-control'],
    ['install_system_workflow', 'workflow-control'],
    ['generate', 'agent-executor'],
    ['create_brand_from_url', 'agent-executor'],
    ['get_brand_scan_status', 'agent-executor'],
    ['generate_visual_code', 'agent-executor'],
    ['get_visual_code_catalog', 'agent-executor'],
    ['get_visual_code_project', 'agent-executor'],
    ['quote_visual_code_generation', 'agent-executor'],
    ['revise_visual_code_project', 'agent-executor'],
    ['export_visual_code_project', 'agent-executor'],
    ['cancel_visual_code_project', 'agent-executor'],
    ['retry_visual_code_project', 'agent-executor'],
    ['enhance_prompt', 'agent-executor'],
    ['get_generation_options', 'agent-executor'],
    ['transform_media', 'agent-executor'],
    ['generate_content', 'agent-executor'],
    ['edit_image', 'unknown'],
    ['reframe_image', 'unknown'],
    ['upscale_image', 'unknown'],
    ['get_generation_cost', 'unknown'],
    ['get_generation_settings', 'unknown'],
    ['generate_linkedin_content', 'unknown'],
    ['set_generation_settings', 'agent-executor'],
    ['get_job_status', 'account-management'],
    ['get_orgs', 'account-management'],
    // Removed in favour of get_job_status: no executor claims it any more.
    ['get_video_status', 'unknown'],
    ['get_assets', 'agent-executor'],
    ['get_clip_context', 'agent-executor'],
    ['edit_clip', 'agent-executor'],
    ['get_account', 'agent-executor'],
    ['get_brands', 'agent-executor'],
    ['get_posts', 'agent-executor'],
    // MCP-only; maps each action onto an in-app onboarding agent tool.
    ['onboard_brand', 'onboarding'],
    // Merged into get_account / get_brands / get_posts / get_assets.
    ['get_usage_stats', 'unknown'],
    ['list_videos', 'unknown'],
    ['list_images', 'unknown'],
    ['merge_videos', 'unknown'],
    ['create_article', 'unknown'],
    ['create_article_draft', 'content'],
    ['get_articles', 'content'],
    ['get_video_analytics', 'analytics'],
    ['get_workflow_status', 'workflow-status'],
    ['get_workflow_templates', 'workflow-status'],
    ['get_meta_campaigns', 'meta-ads'],
    ['get_google_ads_campaign_metrics', 'google-ads'],
    ['get_tiktok_campaigns', 'tiktok-ads'],
    ['get_tiktok_adgroups', 'tiktok-ads'],
    ['get_tiktok_top_performers', 'tiktok-ads'],
    // The platform-generic gateway tools own the `get_ads_` prefix; the
    // per-platform prefixes are checked first so they cannot be captured here.
    ['get_ads_adset_insights', 'ads-gateway'],
    ['get_ads_ad_insights', 'ads-gateway'],
    ['get_ads_discover', 'ads-gateway'],
    ['get_ads_search', 'ads-gateway'],
    ['get_account_info', 'unknown'],
    // Hard rename: the retired list_ names have no alias.
    ['list_brands', 'unknown'],
    ['list_assets', 'unknown'],
    ['list_posts', 'unknown'],
    ['post_social_reply', 'social-messages'],
    // generate_turbo_content is an CuratedActionName, so it routes through the
    // agent-executor to /agent-tools/:name/execute (re-surfaced in PR 5/6).
    ['generate_turbo_content', 'agent-executor'],
    ['fetch_instagram_inspiration', 'agent-executor'],
    ['fetch_x_posts', 'agent-executor'],
    ['fetch_x_account_activity', 'agent-executor'],
    ['create_instagram_remix_workflow', 'agent-executor'],
    ['create_ad_remix_workflow', 'agent-executor'],
    ['analyze_clipper_project', 'clipper-projects'],
    ['run_clipper', 'agent-executor'],
    ['get_clipper_project', 'clipper-projects'],
    ['render_3d', 'models3d'],
    ['get_model3d', 'models3d'],
    ['import_source_post', 'remix'],
    ['import_research_ad', 'remix'],
    ['create_remix_concept', 'remix'],
    ['get_remix_run', 'remix'],
    ['open_in_editor', 'agent-executor'],
    ['storyboard_run_capabilities', 'storyboard-capabilities'],
    ['create_storyboard_remix', 'storyboard-capabilities'],
    ['replace_storyboard_character', 'storyboard-capabilities'],
    ['storyboard_long_form', 'agent-executor'],
    ['start_storyboard_long_form', 'agent-executor'],
    ['storyboard_slideshow', 'agent-executor'],
    ['start_storyboard_slideshow', 'agent-executor'],
    ['ad_versions', 'agent-executor'],
    ['start_ad_versions', 'agent-executor'],
    ['storyboard_video', 'agent-executor'],
    ['start_storyboard_video', 'agent-executor'],
    ['update_remix_concept', 'remix'],
    ['attach_remix_analysis_source', 'remix'],
    ['quote_remix_generation', 'remix'],
    ['start_remix_generation', 'remix'],
    ['control_remix_generation', 'remix'],
    ['get_scheduled_release', 'scheduler'],
    ['get_scheduler_capabilities', 'scheduler'],
    ['get_brand_publishing_readiness', 'scheduler'],
    ['update_scheduled_release', 'scheduler'],
    ['validate_scheduler_target', 'scheduler'],
    ['verify_skills_pro_entitlement', 'skills-pro'],
    ['install_skills_pro_skill', 'skills-pro'],
    ['brands__create', 'unknown'],
    ['content_plans__find_all', 'unknown'],
    ['a_tool_that_does_not_exist', 'unknown'],
    // A merged tool is resolved to the tool each action runs; it has no
    // executor of its own.
    ['check_channel', 'unknown'],
    ['upload_media', 'unknown'],
    // The fleet/training/GPU fleet tools were dropped from the OSS MCP
    // surface in PR 5/6 (superadmin+IP-gated fleet API — a gf_ key can't reach
    // it); they no longer classify to an executor.
    ['control_comfyui', 'unknown'],
    ['start_training', 'unknown'],
    ['generate_fleet_content', 'unknown'],
    // resolve_approval is handled upstream in handleToolCall, so it is not a
    // classify-dispatch target.
    ['resolve_approval', 'unknown'],
  ])('classifies %s as %s', (name, kind) => {
    expect(ToolRegistryService.classify(name)).toBe(kind);
  });
});

describe('ToolRegistryService.validateDispatchCoverage', () => {
  it('passes when every surfaced tool routes (resolve_approval excepted)', () => {
    mockState.tools = [
      { name: 'create_brand_from_url' },
      { name: 'resolve_approval' },
      { name: 'find_tools' },
    ];
    expect(() => ToolRegistryService.validateDispatchCoverage()).not.toThrow();
  });

  it('throws when a surfaced tool has no executor', () => {
    mockState.tools = [
      { name: 'create_brand_from_url' },
      { name: 'totally_unrouted_tool' },
    ];
    expect(() => ToolRegistryService.validateDispatchCoverage()).toThrow(
      /no executor dispatch for \[totally_unrouted_tool\]/,
    );
  });
});
