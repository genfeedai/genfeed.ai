import { AGENT_CHAT_MODEL_KEYS } from '@genfeedai/contracts/constants';

/**
 * The open-world hint of `/mcp/chatgpt`, for operations and workflows alike.
 *
 * OpenAI's rule: true for "public or open-ended entities, including read-only
 * web search and arbitrary destinations"; a tool "confined to a bounded private
 * account, workspace, or catalog may use false, even when externally hosted".
 *
 * So a tool is open world when it publishes or sends, reads a public platform
 * or website, or loads a file from any web address it is given. Calling an AI
 * provider is not enough. `/mcp` and `/mcp/claude` keep their own hints.
 */

/** Listed tools that are open world although their shared hint is not. */
const OPEN_WORLD_TOOLS: ReadonlySet<string> = new Set([
  'create_ad_remix_workflow',
  'create_clip_project_from_youtube',
  'create_instagram_remix_workflow',
  'delete_post',
  'draft_brand_voice_profile',
  'find_clip_highlights',
  'get_news',
  'get_trends',
  'publish_article',
  'retry_knowledge_ingestion',
  'track_post_link',
]);

/** Listed tools confined to the workspace, a connected account or a catalog. */
const CLOSED_WORLD_TOOLS: ReadonlySet<string> = new Set([
  'cancel_remix_generation',
  'check_media_edit',
  'compare_meta_campaigns',
  'create_digital_twin',
  'create_post',
  'finish_account_setup',
  'generate_music',
  'generate_visual_code',
  'generate_voiceover',
  'get_ad_performance',
  'get_ad_set_performance',
  'get_articles',
  'get_brand_context',
  'get_clip_project',
  'get_google_ads_adgroup_insights',
  'get_google_ads_campaign_metrics',
  'get_google_ads_campaigns',
  'get_google_ads_customers',
  'get_google_ads_keyword_performance',
  'get_google_ads_search_terms',
  'get_meta_ad_accounts',
  'get_meta_ad_creatives',
  'get_meta_ad_insights',
  'get_meta_ad_set_insights',
  'get_meta_campaign_insights',
  'get_meta_campaigns',
  'get_meta_top_performers',
  'get_post_follow_ups',
  'get_social_conversation',
  'get_social_conversations',
  'get_tiktok_ad_accounts',
  'get_tiktok_adgroups',
  'get_tiktok_ads',
  'get_tiktok_campaign_insights',
  'get_tiktok_campaigns',
  'get_tiktok_top_performers',
  'improve_generation_prompt',
  'install_skills_pro_skill',
  'quote_video_upscale',
  'renew_digital_twin_consent_link',
  'request_media_upload',
  'save_brand_goals',
  'search_knowledge',
  'verify_skills_pro_entitlement',
  'write_content',
]);

/**
 * Workflow steps confined to the workspace. Any other step counts as open
 * world, so a new one is never understated.
 */
const CLOSED_WORLD_STEPS: ReadonlySet<string> = new Set([
  'analyticsFeedback',
  'attachPostIngredient',
  'brandContext',
  'daily-publishing.resolve',
  'llm',
  'newsletterGen',
  'orbitBlockout',
  'postGen',
  'promptConstructor',
  'read_knowledge_source',
  'search_knowledge',
  'sourceCorpus',
  'story.generate-song',
  'textToSpeech',
  'workflow.collect-output',
]);

/** Text models that answer without reading the web. */
const OFFLINE_TEXT_MODELS: ReadonlySet<unknown> = new Set(
  Object.values(AGENT_CHAT_MODEL_KEYS),
);

export const SEPARATE_OPEN_WORLD_OVERRIDES: readonly string[] = [
  ...OPEN_WORLD_TOOLS,
  ...CLOSED_WORLD_TOOLS,
];

/** The hint of a listed operation, from its shared hint where that is exact. */
export function isOpenWorldSeparateTool(
  name: string,
  sharedHint: boolean,
): boolean {
  if (OPEN_WORLD_TOOLS.has(name)) return true;
  return sharedHint && !CLOSED_WORLD_TOOLS.has(name);
}

/**
 * Whether a workflow step reaches past the workspace. An `llm` step takes any
 * model, and some read the web, so one that is not ours counts as open.
 */
export function isOpenWorldWorkflowStep(
  actionId: string,
  model?: unknown,
): boolean {
  if (!CLOSED_WORLD_STEPS.has(actionId)) return true;
  return (
    actionId === 'llm' && model !== undefined && !OFFLINE_TEXT_MODELS.has(model)
  );
}
