/**
 * Operations a separate-tool connection does not list. The first three run
 * whatever another argument names, or search for tools; the chat tools hand
 * free text to an agent that picks its own operations. Each would reach
 * operations that are not listed for review.
 */
export const SEPARATE_EXCLUDED_OPERATIONS: ReadonlySet<string> = new Set([
  'create_chat',
  'execute_workflow',
  'find_tools',
  'install_system_workflow',
  'send_chat_message',
]);

/** It emails the organization owner with no review step. */
export const SEPARATE_EXCLUDED_WORKFLOWS: ReadonlySet<string> = new Set([
  'daily-trends-digest',
]);

/** Names that say what a person asks for, where the original name does not. */
export const SEPARATE_TOOL_NAMES: Readonly<Record<string, string>> = {
  analyze_clipper_project: 'find_clip_highlights',
  capture_knowledge: 'save_knowledge_source',
  create_clipper_project_from_youtube: 'create_clip_project_from_youtube',
  create_ads_meta_draft: 'create_meta_ad_draft',
  create_scheduled_release: 'schedule_post',
  edit_clip: 'recut_clip',
  enhance_prompt: 'improve_generation_prompt',
  fetch_instagram_inspiration: 'find_instagram_inspiration',
  fetch_instagram_inspiration_detail: 'get_instagram_account_posts',
  fetch_x_account_activity: 'get_x_account_posts',
  fetch_x_posts: 'search_x_posts',
  generate_content: 'write_content',
  generate_turbo_content: 'generate_content_batch',
  get_ad_research_detail: 'get_researched_ad',
  get_ads_ad_insights: 'get_ad_performance',
  get_ads_adset_insights: 'get_ad_set_performance',
  get_ads_discover: 'search_saved_competitor_ads',
  get_ads_research: 'get_top_performing_ads',
  get_ads_search: 'search_public_ad_library',
  get_clip_context: 'get_clip_transcript',
  get_clipper_highlights: 'get_clip_highlights',
  get_clipper_project: 'get_clip_project',
  get_clipper_projects: 'get_clip_projects',
  get_context_coverage: 'check_context_coverage',
  get_meta_adset_insights: 'get_meta_ad_set_insights',
  get_model3d: 'get_3d_model',
  get_orgs: 'get_organizations',
  get_scheduled_release: 'get_scheduled_post',
  get_scheduler_capabilities: 'get_channel_posting_rules',
  get_system_workflow_catalog: 'get_automation_catalog',
  initiate_oauth_connect: 'get_social_connect_link',
  move_library_assets: 'move_assets_to_brand',
  propose_brief: 'show_creative_brief',
  render_3d: 'generate_3d_model',
  repurpose_post: 'adapt_post_for_channel',
  run_clipper: 'generate_clips',
  show_versions: 'show_generated_versions',
  start_storyboard_long_form: 'start_long_video_stage',
  start_storyboard_slideshow: 'start_slideshow_images',
  start_storyboard_video: 'start_storyboard_video_stage',
  storyboard_run_capabilities: 'get_storyboard_options',
  update_ads_ad: 'update_ad',
  update_ads_adset: 'update_ad_set',
  update_ads_campaign: 'update_ad_campaign',
  update_scheduled_release: 'update_scheduled_post',
  validate_scheduler_target: 'check_post_before_scheduling',
};

/**
 * Operations that reach outside the workspace although their shared hints do
 * not say so. `/mcp` keeps its hints; here every hint has to be exact.
 */
export const SEPARATE_OPEN_WORLD_OPERATIONS: ReadonlySet<string> = new Set([
  'delete_post',
  'publish_article',
]);
