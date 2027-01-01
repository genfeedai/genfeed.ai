import { describe, expect, it } from 'vitest';
import { toMcpTool, toMcpTools } from '../../adapters/to-mcp-tool';
import type { CanonicalToolDefinition } from '../../interfaces/tool-definition.interface';
import {
  CURATED_ACTION_CATALOG,
  isPublishingApprovalRequired,
} from '../curated-action-catalog';
import {
  getMcpCatalogOperations,
  isMcpListedToolName,
} from '../mcp-catalog-calls';
import {
  isApprovalRequiredToolName,
  isReadOnlyToolName,
} from '../mutation-policy';
import { ALL_TOOLS, getToolByName, getToolsForSurface } from '../tool-registry';

import { deriveMcpToolPresentation } from './tool-annotations';
import { toolDataSource } from './tool-data-sources';

const READ_ONLY_PREFIXES = [
  'describe_',
  'get_',
  'search_',
  'validate_',
] as const;

const SCHEDULER_WRITES = [
  'control_scheduled_release',
  'create_scheduled_release',
  'update_scheduled_release',
] as const;

const AUDITED_PRESENTATIONS = [
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'enhance_prompt',
    title: 'Enhance Prompt',
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'generate',
    title: 'Generate',
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'fetch_x_posts',
    title: 'Fetch X Posts',
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'fetch_x_account_activity',
    title: 'Fetch X Account Activity',
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
      readOnlyHint: true,
    },
    name: 'get_ads_ad_insights',
    title: 'Get Ads Ad Insights',
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
      readOnlyHint: true,
    },
    name: 'get_ads_adset_insights',
    title: 'Get Ads Adset Insights',
  },
  {
    annotations: {
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    },
    name: 'cancel_visual_code_project',
    title: 'Cancel Visual Code Project',
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'transform_media',
    title: 'Transform Media',
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'create_post',
    title: 'Create Post',
  },
  {
    annotations: {
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'onboard_brand',
    title: 'Onboard Brand',
  },
  {
    annotations: {
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'execute_workflow',
    title: 'Execute Workflow',
  },
  {
    annotations: {
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    },
    name: 'generate_turbo_content',
    title: 'Generate Turbo Content',
  },
] satisfies ReadonlyArray<
  Pick<CanonicalToolDefinition, 'name' | 'title' | 'annotations'>
>;

const AUDITED_READ_PRESENTATIONS = [
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    name: 'get_ad_research_detail',
    title: 'Get Ad Research Detail',
  },
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    name: 'get_ads_research',
    title: 'Get Ads Research',
  },
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    name: 'get_brand_context',
    title: 'Get Brand Context',
  },
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    name: 'get_clipper_project',
    title: 'Get Clipper Project',
  },
  {
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    name: 'fetch_instagram_inspiration_detail',
    title: 'Fetch Instagram Inspiration Detail',
  },
  {
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    name: 'get_remix_run',
    title: 'Get Remix Run',
  },
  {
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    name: 'fetch_instagram_inspiration',
    title: 'Fetch Instagram Inspiration',
  },
  {
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    name: 'search_knowledge',
    title: 'Search Knowledge',
  },
  {
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    name: 'verify_skills_pro_entitlement',
    title: 'Verify Skills Pro Entitlement',
  },
] satisfies ReadonlyArray<
  Pick<CanonicalToolDefinition, 'name' | 'title' | 'annotations'>
>;

/** The read tools that run several others: read-only, open-world when any target is. */
const MERGED_READ_PRESENTATIONS = [
  ['check_job', 'Check Job', true, false, true, false],
  ['find_workflows', 'Find Workflows', true, false, true, false],
  ['get_ads', 'Get Ads', true, false, true, true],
  ['get_content', 'Get Content', true, false, true, true],
  ['get_context', 'Get Context', true, false, true, true],
  [
    'get_generation_catalog',
    'Get Generation Catalog',
    true,
    false,
    true,
    false,
  ],
  ['get_insights', 'Get Insights', true, false, true, false],
  ['get_knowledge', 'Get Knowledge', true, false, true, true],
  ['get_workspace', 'Get Workspace', true, false, true, true],
];

const MERGED_WRITE_PRESENTATIONS = [
  ['control_release', 'Control Release', false, true, false, true],
  ['find_inspiration', 'Find Inspiration', false, false, false, true],
  ['generate_media', 'Generate Media', false, true, false, true],
  ['generate_text', 'Generate Text', false, true, false, true],
  ['manage_knowledge', 'Manage Knowledge', false, true, false, true],
  ['manage_operator', 'Manage Operator', false, true, false, false],
  ['manage_ads', 'Manage Ads', false, true, false, true],
  ['manage_skill', 'Manage Skill', false, true, false, true],
  ['manage_social', 'Manage Social', false, true, false, true],
  ['manage_workflow', 'Manage Workflow', false, true, false, true],
  ['manage_workspace', 'Manage Workspace', false, true, false, false],
  ['run_video_project', 'Run Video Project', false, true, false, true],
  ['save_post', 'Save Post', false, true, false, true],
  ['run_remix', 'Run Remix', false, true, false, true],
  ['save_remix', 'Save Remix', false, true, false, true],
  ['schedule_release', 'Schedule Release', false, true, false, true],
  ['setup_brand', 'Setup Brand', false, true, false, true],
];

const FROZEN_MCP_PRESENTATIONS = [
  ['manage_campaign', 'Manage Campaign', false, true, false, false],
  ['manage_task', 'Manage Task', false, true, false, false],
  ['get_review_queue', 'Get Review Queue', true, false, true, false],
  [
    'analyze_clipper_project',
    'Analyze Clipper Project',
    false,
    true,
    false,
    false,
  ],
  ['ad_versions', 'Ad Versions', false, true, false, false],
  ['start_ad_versions', 'Start Ad Versions', false, true, false, true],
  ['analyze_performance', 'Analyze Performance', true, false, true, false],
  ['answer_approval', 'Answer Approval', false, true, false, true],
  ['approve_social_draft', 'Approve Social Draft', false, true, false, true],
  [
    'archive_knowledge_source',
    'Archive Knowledge Source',
    false,
    true,
    false,
    false,
  ],
  ['archive_skill', 'Archive Skill', false, true, false, false],
  [
    'assign_knowledge_purpose',
    'Assign Knowledge Purpose',
    false,
    true,
    false,
    false,
  ],
  [
    'assign_social_conversation',
    'Assign Social Conversation',
    false,
    true,
    false,
    false,
  ],
  [
    'attach_remix_analysis_source',
    'Attach Remix Analysis Source',
    false,
    true,
    false,
    false,
  ],
  ['build_prep_brief', 'Build Prep Brief', true, false, true, false],
  [
    'cancel_visual_code_project',
    'Cancel Visual Code Project',
    false,
    true,
    false,
    false,
  ],
  ['capture_knowledge', 'Capture Knowledge', false, true, false, true],
  ['compare_meta_campaigns', 'Compare Meta Campaigns', true, false, true, true],
  ['complete_media_upload', 'Complete Media Upload', false, false, false, true],
  [
    'connect_social_account',
    'Connect Social Account',
    false,
    true,
    false,
    false,
  ],
  [
    'control_remix_generation',
    'Control Remix Generation',
    false,
    true,
    false,
    true,
  ],
  [
    'control_scheduled_release',
    'Control Scheduled Release',
    false,
    true,
    false,
    true,
  ],
  [
    'create_ad_remix_workflow',
    'Create Ad Remix Workflow',
    false,
    true,
    false,
    false,
  ],
  ['create_article_draft', 'Create Article Draft', false, true, false, false],
  ['update_ads_ad', 'Update Ads Ad', false, true, false, true],
  ['update_ads_adset', 'Update Ads Adset', false, true, false, true],
  ['update_ads_campaign', 'Update Ads Campaign', false, true, false, true],
  ['update_article_draft', 'Update Article Draft', false, true, false, false],
  ['create_brand_from_url', 'Create Brand From Url', false, true, false, false],
  ['create_chat', 'Create Chat', false, true, false, false],
  [
    'create_instagram_remix_workflow',
    'Create Instagram Remix Workflow',
    false,
    true,
    false,
    false,
  ],
  ['create_post', 'Create Post', false, false, false, true],
  ['create_remix_concept', 'Create Remix Concept', false, false, false, false],
  [
    'create_scheduled_release',
    'Create Scheduled Release',
    false,
    true,
    false,
    true,
  ],
  ['create_skill', 'Create Skill', false, true, false, false],
  [
    'create_social_reply_draft',
    'Create Social Reply Draft',
    false,
    true,
    false,
    false,
  ],
  [
    'create_storyboard_remix',
    'Create Storyboard Remix',
    false,
    false,
    false,
    false,
  ],
  ['create_task', 'Create Task', false, false, false, false],
  ['create_workflow', 'Create Workflow', false, true, false, false],
  ['duplicate_workflow', 'Duplicate Workflow', false, true, false, false],
  ['edit_clip', 'Edit Clip', false, true, false, false],
  ['enhance_prompt', 'Enhance Prompt', false, false, false, true],
  ['execute_workflow', 'Execute Workflow', false, true, false, true],
  ['export_skill', 'Export Skill', true, false, true, false],
  [
    'export_visual_code_project',
    'Export Visual Code Project',
    false,
    true,
    false,
    false,
  ],
  ['find_tools', 'Find Tools', true, false, true, false],
  ['fork_skill', 'Fork Skill', false, true, false, false],
  ['generate', 'Generate', false, false, false, true],
  ['run_clipper', 'Run Clipper', false, true, false, true],
  ['generate_content', 'Generate Content', false, true, false, true],
  [
    'generate_turbo_content',
    'Generate Turbo Content',
    false,
    true,
    false,
    true,
  ],
  ['generate_visual_code', 'Generate Visual Code', false, true, false, true],
  ['get_account', 'Get Account', true, false, true, false],
  ['get_ad_research_detail', 'Get Ad Research Detail', true, false, true, true],
  ['get_ads_ad_insights', 'Get Ads Ad Insights', true, false, true, true],
  ['get_ads_adset_insights', 'Get Ads Adset Insights', true, false, true, true],
  ['get_ads_discover', 'Get Ads Discover', true, false, true, false],
  ['get_ads_search', 'Get Ads Search', true, false, true, true],
  ['get_analytics', 'Get Analytics', true, false, true, false],
  ['get_article_preview', 'Get Article Preview', true, false, true, false],
  ['get_articles', 'Get Articles', true, false, true, true],
  [
    'get_brand_completeness',
    'Get Brand Completeness',
    true,
    false,
    true,
    false,
  ],
  ['get_brand_context', 'Get Brand Context', true, false, true, true],
  ['get_brand_scan_status', 'Get Brand Scan Status', true, false, true, false],
  ['get_brands', 'Get Brands', true, false, true, false],
  [
    'get_clipper_highlights',
    'Get Clipper Highlights',
    true,
    false,
    true,
    false,
  ],
  ['get_clip_context', 'Get Clip Context', true, false, true, false],
  ['get_clipper_project', 'Get Clipper Project', true, false, true, true],
  ['get_editor_project', 'Get Editor Project', true, false, true, false],
  ['get_task', 'Get Task', true, false, true, false],
  ['get_connection_status', 'Get Connection Status', true, false, true, false],
  ['get_content_analytics', 'Get Content Analytics', true, false, true, false],
  ['get_context_coverage', 'Get Context Coverage', true, false, true, false],
  [
    'get_generation_options',
    'Get Generation Options',
    true,
    false,
    true,
    false,
  ],
  [
    'get_google_ads_adgroup_insights',
    'Get Google Ads Adgroup Insights',
    true,
    false,
    true,
    true,
  ],
  [
    'get_google_ads_campaign_metrics',
    'Get Google Ads Campaign Metrics',
    true,
    false,
    true,
    true,
  ],
  [
    'get_google_ads_keyword_performance',
    'Get Google Ads Keyword Performance',
    true,
    false,
    true,
    true,
  ],
  [
    'get_google_ads_search_terms',
    'Get Google Ads Search Terms',
    true,
    false,
    true,
    true,
  ],
  [
    'fetch_instagram_inspiration_detail',
    'Fetch Instagram Inspiration Detail',
    false,
    false,
    false,
    true,
  ],
  ['get_job_status', 'Get Job Status', true, false, true, false],
  [
    'get_linkedin_analytics',
    'Get Linkedin Analytics',
    true,
    false,
    true,
    false,
  ],
  [
    'get_linkedin_connection_status',
    'Get Linkedin Connection Status',
    true,
    false,
    true,
    false,
  ],
  ['get_meta_ad_insights', 'Get Meta Ad Insights', true, false, true, true],
  [
    'get_meta_adset_insights',
    'Get Meta Adset Insights',
    true,
    false,
    true,
    true,
  ],
  [
    'get_meta_campaign_insights',
    'Get Meta Campaign Insights',
    true,
    false,
    true,
    true,
  ],
  [
    'get_meta_top_performers',
    'Get Meta Top Performers',
    true,
    false,
    true,
    true,
  ],
  ['get_posts', 'Get Posts', true, false, true, false],
  ['get_preset', 'Get Preset', true, false, true, false],
  ['get_presets', 'Get Presets', true, false, true, false],
  ['get_remix_run', 'Get Remix Run', false, true, true, false],
  ['get_scheduled_release', 'Get Scheduled Release', true, false, true, false],
  [
    'get_scheduler_capabilities',
    'Get Scheduler Capabilities',
    true,
    false,
    true,
    false,
  ],
  [
    'get_social_conversation',
    'Get Social Conversation',
    true,
    false,
    true,
    true,
  ],
  [
    'get_tiktok_campaign_insights',
    'Get Tiktok Campaign Insights',
    true,
    false,
    true,
    true,
  ],
  [
    'get_tiktok_top_performers',
    'Get Tiktok Top Performers',
    true,
    false,
    true,
    true,
  ],
  ['get_news', 'Get News', true, false, true, false],
  ['get_trends', 'Get Trends', true, false, true, false],
  ['get_video_analytics', 'Get Video Analytics', true, false, true, false],
  [
    'get_visual_code_catalog',
    'Get Visual Code Catalog',
    true,
    false,
    true,
    false,
  ],
  [
    'get_visual_code_project',
    'Get Visual Code Project',
    true,
    false,
    true,
    false,
  ],
  ['get_workflow_run', 'Get Workflow Run', true, false, true, false],
  ['get_workflow_status', 'Get Workflow Status', true, false, true, false],
  ['fetch_x_posts', 'Fetch X Posts', false, false, false, true],
  ['import_source_post', 'Import Source Post', false, false, false, true],
  ['import_research_ad', 'Import Research Ad', false, false, false, true],
  [
    'initiate_oauth_connect',
    'Initiate Oauth Connect',
    false,
    true,
    false,
    false,
  ],
  ['inspect_workflow', 'Inspect Workflow', true, false, true, false],
  [
    'install_skills_pro_skill',
    'Install Skills Pro Skill',
    false,
    true,
    false,
    true,
  ],
  [
    'install_system_workflow',
    'Install System Workflow',
    false,
    true,
    false,
    false,
  ],
  ['get_ads_research', 'Get Ads Research', true, false, true, true],
  ['get_assets', 'Get Assets', true, false, true, false],
  [
    'get_brand_publishing_readiness',
    'Get Brand Publishing Readiness',
    true,
    false,
    true,
    false,
  ],
  ['get_activity', 'Get Activity', true, false, true, false],
  ['get_clipper_projects', 'Get Clipper Projects', true, false, true, false],
  ['get_editor_projects', 'Get Editor Projects', true, false, true, false],
  ['get_inbox', 'Get Inbox', true, false, true, false],
  ['get_chat_reply', 'Get Chat Reply', true, false, true, false],
  ['get_tasks', 'Get Tasks', true, false, true, false],
  [
    'get_google_ads_campaigns',
    'Get Google Ads Campaigns',
    true,
    false,
    true,
    true,
  ],
  [
    'get_google_ads_customers',
    'Get Google Ads Customers',
    true,
    false,
    true,
    true,
  ],
  [
    'fetch_instagram_inspiration',
    'Fetch Instagram Inspiration',
    false,
    false,
    false,
    true,
  ],
  ['get_knowledge_sources', 'Get Knowledge Sources', true, false, true, false],
  ['get_meta_ad_accounts', 'Get Meta Ad Accounts', true, false, true, true],
  ['get_meta_ad_creatives', 'Get Meta Ad Creatives', true, false, true, true],
  ['get_meta_campaigns', 'Get Meta Campaigns', true, false, true, true],
  ['get_model3d', 'Get Model3d', true, false, true, false],
  ['get_operator', 'Get Operator', true, false, true, false],
  ['get_orgs', 'Get Orgs', true, false, true, false],
  [
    'get_social_conversations',
    'Get Social Conversations',
    true,
    false,
    true,
    true,
  ],
  ['get_stalled_items', 'Get Stalled Items', true, false, true, false],
  [
    'get_system_workflow_catalog',
    'Get System Workflow Catalog',
    true,
    false,
    true,
    false,
  ],
  ['get_tiktok_ad_accounts', 'Get Tiktok Ad Accounts', true, false, true, true],
  ['get_tiktok_adgroups', 'Get Tiktok Adgroups', true, false, true, true],
  ['get_tiktok_ads', 'Get Tiktok Ads', true, false, true, true],
  ['get_tiktok_campaigns', 'Get Tiktok Campaigns', true, false, true, true],
  ['get_workflow_runs', 'Get Workflow Runs', true, false, true, false],
  [
    'get_workflow_templates',
    'Get Workflow Templates',
    true,
    false,
    true,
    false,
  ],
  ['get_workflows', 'Get Workflows', true, false, true, false],
  [
    'fetch_x_account_activity',
    'Fetch X Account Activity',
    false,
    false,
    false,
    true,
  ],
  [
    'mark_social_conversation_resolved',
    'Mark Social Conversation Resolved',
    false,
    true,
    false,
    false,
  ],
  ['onboard_brand', 'Onboard Brand', false, true, false, true],
  ['open_in_editor', 'Open In Editor', false, false, false, false],
  ['post_social_reply', 'Post Social Reply', false, true, false, true],
  ['publish_article', 'Publish Article', false, true, false, false],
  ['publish_skill', 'Publish Skill', false, true, false, true],
  [
    'quote_remix_generation',
    'Quote Remix Generation',
    false,
    true,
    false,
    false,
  ],
  [
    'quote_visual_code_generation',
    'Quote Visual Code Generation',
    true,
    false,
    true,
    false,
  ],
  ['read_knowledge_source', 'Read Knowledge Source', true, false, true, false],
  ['reject_social_draft', 'Reject Social Draft', false, true, false, false],
  ['render_3d', 'Render 3d', false, true, false, true],
  [
    'replace_storyboard_character',
    'Replace Storyboard Character',
    false,
    true,
    false,
    true,
  ],
  ['repurpose_post', 'Repurpose Post', false, true, false, false],
  ['request_media_upload', 'Request Media Upload', false, false, false, true],
  ['resolve_approval', 'Resolve Approval', false, true, false, true],
  [
    'retry_knowledge_ingestion',
    'Retry Knowledge Ingestion',
    false,
    true,
    false,
    false,
  ],
  [
    'retry_visual_code_project',
    'Retry Visual Code Project',
    false,
    true,
    false,
    false,
  ],
  [
    'revise_visual_code_project',
    'Revise Visual Code Project',
    false,
    true,
    false,
    false,
  ],
  ['rollback_skill', 'Rollback Skill', false, true, false, false],
  ['search_knowledge', 'Search Knowledge', true, false, true, true],
  ['send_chat_message', 'Send Chat Message', false, true, false, false],
  ['send_social_dm', 'Send Social Dm', false, true, false, true],
  [
    'set_generation_settings',
    'Set Generation Settings',
    false,
    true,
    false,
    false,
  ],
  ['set_workflow_schedule', 'Set Workflow Schedule', false, true, false, false],
  [
    'skip_brand_interview_question',
    'Skip Brand Interview Question',
    false,
    true,
    false,
    false,
  ],
  ['start_brand_interview', 'Start Brand Interview', false, true, false, false],
  ['start_editor_render', 'Start Editor Render', false, false, false, false],
  [
    'start_remix_generation',
    'Start Remix Generation',
    false,
    true,
    false,
    true,
  ],
  [
    'start_storyboard_long_form',
    'Start Storyboard Long Form',
    false,
    true,
    false,
    true,
  ],
  [
    'start_storyboard_slideshow',
    'Start Storyboard Slideshow',
    false,
    true,
    false,
    true,
  ],
  [
    'start_storyboard_video',
    'Start Storyboard Video',
    false,
    true,
    false,
    true,
  ],
  ['storyboard_long_form', 'Storyboard Long Form', false, true, false, false],
  ['storyboard_slideshow', 'Storyboard Slideshow', false, true, false, false],
  ['storyboard_video', 'Storyboard Video', false, true, false, false],
  [
    'storyboard_run_capabilities',
    'Storyboard Run Capabilities',
    true,
    false,
    true,
    false,
  ],
  [
    'submit_brand_interview_answer',
    'Submit Brand Interview Answer',
    false,
    true,
    false,
    false,
  ],
  [
    'tag_social_conversation',
    'Tag Social Conversation',
    false,
    true,
    false,
    false,
  ],
  ['track_post_link', 'Track Post Link', false, true, false, false],
  ['transform_media', 'Transform Media', false, false, false, true],
  ['translate_post', 'Translate Post', false, true, false, false],
  ['update_remix_concept', 'Update Remix Concept', false, true, false, false],
  [
    'update_scheduled_release',
    'Update Scheduled Release',
    false,
    true,
    false,
    true,
  ],
  [
    'validate_scheduler_target',
    'Validate Scheduler Target',
    true,
    false,
    true,
    false,
  ],
  [
    'verify_skills_pro_entitlement',
    'Verify Skills Pro Entitlement',
    false,
    false,
    true,
    true,
  ],
] as const;

describe('MCP tool annotations', () => {
  it.each(AUDITED_READ_PRESENTATIONS)(
    'emits audited read presentation for $name',
    ({ name, title, annotations }) => {
      const canonical = getToolByName(name);
      expect(canonical, name).toBeDefined();
      expect(canonical?.title, name).toBe(title);
      expect(canonical?.annotations, name).toEqual(annotations);
      const first = deriveMcpToolPresentation(name, canonical?.mutationPolicy);
      const second = deriveMcpToolPresentation(name, canonical?.mutationPolicy);
      expect(first.annotations, name).toEqual(annotations);
      expect(first.annotations).not.toBe(second.annotations);
      first.annotations.readOnlyHint = !annotations.readOnlyHint;
      expect(second.annotations, name).toEqual(annotations);
      const listed = canonical ? toMcpTool(canonical) : undefined;
      expect(listed?.title, name).toBe(title);
      expect(listed?.annotations, name).toEqual(annotations);
    },
  );

  it('preserves the frozen complete MCP presentation catalog', () => {
    const rows = toMcpTools(getToolsForSurface('mcp'))
      .map(({ name, title, annotations }) => [
        name,
        title,
        annotations.readOnlyHint,
        annotations.destructiveHint,
        annotations.idempotentHint,
        annotations.openWorldHint,
      ])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0])));
    const expected = [
      ...FROZEN_MCP_PRESENTATIONS.filter((row) =>
        isMcpListedToolName(String(row[0])),
      ),
      ['check_channel', 'Check Channel', true, false, true, true],
      ['upload_media', 'Upload Media', false, true, false, true],
      ...MERGED_READ_PRESENTATIONS,
      ...MERGED_WRITE_PRESENTATIONS,
    ].sort((left, right) => String(left[0]).localeCompare(String(right[0])));
    for (const row of FROZEN_MCP_PRESENTATIONS.filter(
      (entry) => !isMcpListedToolName(String(entry[0])),
    )) {
      const tool = getToolByName(String(row[0]));
      expect([
        tool?.name,
        tool?.title,
        tool?.annotations?.readOnlyHint,
        tool?.annotations?.destructiveHint,
        tool?.annotations?.idempotentHint,
        tool?.annotations?.openWorldHint,
      ]).toEqual(row);
    }
    expect(rows.map((row) => row[0])).toEqual(expected.map((row) => row[0]));
    expect(rows).toEqual(expected);
  });

  it('isolates every derived annotations object from stored overrides and other calls', () => {
    const first = deriveMcpToolPresentation('get_account', undefined);
    const second = deriveMcpToolPresentation('get_account', undefined);
    expect(first.annotations).not.toBe(second.annotations);
    first.annotations.readOnlyHint = true;
    first.annotations.destructiveHint = true;
    first.annotations.idempotentHint = false;
    first.annotations.openWorldHint = true;
    expect(
      deriveMcpToolPresentation('get_account', undefined).annotations,
    ).toEqual({
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    });
    expect(second.annotations).toEqual({
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    });
    expect(
      deriveMcpToolPresentation('get_brands', undefined).annotations,
    ).toEqual({
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    });
  });

  it.each(AUDITED_PRESENTATIONS)(
    'emits audited presentation for $name',
    ({ name, title, annotations }) => {
      const canonical = getToolByName(name);
      expect(canonical, name).toBeDefined();
      expect(canonical?.title, name).toBe(title);
      expect(canonical?.annotations, name).toEqual(annotations);
      const listed = canonical ? toMcpTool(canonical) : undefined;
      expect(listed?.title, name).toBe(title);
      expect(listed?.annotations, name).toEqual(annotations);
    },
  );

  it('puts a title and all four hints on every MCP-surfaced tool', () => {
    const mcpTools = getToolsForSurface('mcp');
    expect(mcpTools.length).toBeGreaterThan(0);

    for (const tool of mcpTools) {
      expect(tool.title, tool.name).toEqual(expect.any(String));
      expect(tool.title?.length, tool.name).toBeGreaterThan(0);
      expect(tool.annotations?.readOnlyHint, tool.name).toEqual(
        expect.any(Boolean),
      );
      expect(tool.annotations?.destructiveHint, tool.name).toEqual(
        expect.any(Boolean),
      );
      expect(tool.annotations?.idempotentHint, tool.name).toEqual(
        expect.any(Boolean),
      );
      expect(tool.annotations?.openWorldHint, tool.name).toEqual(
        expect.any(Boolean),
      );
    }

    for (const listed of toMcpTools(mcpTools)) {
      expect(listed.title, listed.name).toBe(getToolByName(listed.name)?.title);
      expect(listed.annotations, listed.name).toEqual(
        getToolByName(listed.name)?.annotations,
      );
    }
  });

  it('does not annotate agent-only tools', () => {
    const agentOnly = ALL_TOOLS.filter((tool) => !tool.surfaces.mcp);
    expect(agentOnly.length).toBeGreaterThan(0);
    for (const tool of agentOnly) {
      expect(tool.title, tool.name).toBeUndefined();
      expect(tool.annotations, tool.name).toBeUndefined();
    }
  });

  it('marks approval-required tools destructive and not read-only', () => {
    for (const tool of getToolsForSurface('mcp')) {
      if (!isApprovalRequiredToolName(tool.name)) continue;
      // Draft create and source import add records; they do not overwrite
      // or publish. transform_media is pinned in NON_DESTRUCTIVE_WRITE_NAMES.
      if (
        tool.name === 'create_post' ||
        tool.name === 'import_source_post' ||
        tool.name === 'import_research_ad' ||
        tool.name === 'fetch_x_posts' ||
        tool.name === 'fetch_x_account_activity' ||
        tool.name === 'transform_media'
      ) {
        continue;
      }
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(false);
      expect(tool.annotations?.destructiveHint, tool.name).toBe(true);
      expect(tool.annotations?.idempotentHint, tool.name).toBe(false);
    }
  });

  it('marks prefixed reads read-only, idempotent, and not destructive', () => {
    for (const tool of getToolsForSurface('mcp')) {
      const matchesPrefix = READ_ONLY_PREFIXES.some((prefix) =>
        tool.name.startsWith(prefix),
      );
      if (
        !matchesPrefix ||
        AUDITED_READ_PRESENTATIONS.some(({ name }) => name === tool.name) ||
        isApprovalRequiredToolName(tool.name) ||
        !isReadOnlyToolName(tool.name)
      ) {
        continue;
      }
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
      expect(tool.annotations?.idempotentHint, tool.name).toBe(true);
    }
  });

  it('keeps paid X reads off the read-only hint', () => {
    for (const name of ['fetch_x_posts', 'fetch_x_account_activity'] as const) {
      expect(getToolByName(name)?.annotations, name).toMatchObject({
        destructiveHint: false,
        readOnlyHint: false,
      });
    }
  });

  it('pins the reviewed exceptions', () => {
    expect(getToolByName('resolve_approval')?.annotations).toMatchObject({
      destructiveHint: true,
      readOnlyHint: false,
    });
    for (const name of SCHEDULER_WRITES) {
      expect(getToolByName(name)?.annotations?.destructiveHint, name).toBe(
        true,
      );
      expect(getToolByName(name)?.annotations?.readOnlyHint, name).toBe(false);
    }
    for (const name of [
      'get_account',
      'get_analytics',
      'get_articles',
      'get_assets',
      'get_brand_context',
      'get_brands',
      'get_connection_status',
      'get_content_analytics',
      'get_generation_options',
      'get_social_conversation',
      'get_social_conversations',
      'get_workflows',
      'validate_scheduler_target',
    ]) {
      expect(getToolByName(name)?.annotations?.readOnlyHint, name).toBe(true);
      expect(getToolByName(name)?.annotations?.destructiveHint, name).toBe(
        false,
      );
    }
  });

  it('marks generation and publishing tools open-world', () => {
    const publishing = new Set<string>(
      CURATED_ACTION_CATALOG.filter((entry) =>
        isPublishingApprovalRequired(entry),
      ).map((entry) => entry.name),
    );

    const isOpenWorldName = (name: string): boolean =>
      toolDataSource(name) !== 'stored' ||
      name === 'get_ad_research_detail' ||
      name === 'get_articles' ||
      name === 'get_social_conversation' ||
      name === 'get_ads_research' ||
      name === 'get_social_conversations' ||
      name === 'get_brand_context' ||
      name === 'get_clipper_project' ||
      name === 'run_clipper' ||
      name === 'fetch_instagram_inspiration_detail' ||
      name === 'fetch_instagram_inspiration' ||
      name === 'search_knowledge' ||
      name === 'onboard_brand' ||
      name === 'execute_workflow' ||
      name === 'enhance_prompt' ||
      name === 'fetch_x_posts' ||
      name === 'fetch_x_account_activity' ||
      name === 'get_ads_ad_insights' ||
      name === 'get_ads_adset_insights' ||
      name === 'get_ads_search' ||
      name === 'generate' ||
      name.startsWith('generate_') ||
      name === 'transform_media' ||
      name === 'import_source_post' ||
      name === 'import_research_ad' ||
      name === 'create_ads_meta_draft' ||
      name === 'capture_knowledge' ||
      name === 'request_media_upload' ||
      name === 'complete_media_upload' ||
      name === 'publish_skill' ||
      name === 'install_skills_pro_skill' ||
      name === 'verify_skills_pro_entitlement' ||
      name === 'render_3d' ||
      name === 'start_remix_generation' ||
      name === 'control_remix_generation' ||
      name === 'replace_storyboard_character' ||
      name === 'start_storyboard_long_form' ||
      name === 'start_storyboard_slideshow' ||
      name === 'start_storyboard_video' ||
      name === 'start_ad_versions' ||
      name === 'update_ads_ad' ||
      name === 'update_ads_adset' ||
      name === 'update_ads_campaign' ||
      // Approving runs the queued write, which can publish.
      name === 'answer_approval' ||
      name === 'resolve_approval' ||
      publishing.has(name);

    for (const tool of getToolsForSurface('mcp')) {
      const operations = getMcpCatalogOperations(tool.name);
      // A merged tool is open-world when any tool it runs is.
      const isOpenWorld =
        operations.length > 0
          ? operations.some((operation) =>
              isOpenWorldName(operation.executionName),
            )
          : isOpenWorldName(tool.name);
      expect(tool.annotations?.openWorldHint, tool.name).toBe(isOpenWorld);
    }
  });

  it('keeps media upload and get_posts hints off the global write default', () => {
    expect(getToolByName('request_media_upload')?.annotations).toMatchObject({
      destructiveHint: false,
      idempotentHint: false,
      readOnlyHint: false,
    });
    expect(getToolByName('get_posts')?.annotations).toMatchObject({
      destructiveHint: false,
      idempotentHint: true,
      readOnlyHint: true,
    });
    expect(getToolByName('complete_media_upload')?.annotations).toMatchObject({
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
      readOnlyHint: false,
    });
    expect(getToolByName('complete_media_upload')?.mutationPolicy).toBe(
      'direct',
    );
    expect(getToolByName('request_media_upload')?.mutationPolicy).toBe(
      'direct',
    );
    expect(getToolByName('get_posts')?.toolset).toBe('content');
    expect(getToolByName('request_media_upload')?.toolset).toBe('content');
    expect(getToolByName('complete_media_upload')?.toolset).toBe('content');
  });

  it('derives a title from the tool name', () => {
    expect(getToolByName('get_account')?.title).toBe('Get Account');
    expect(getToolByName('create_post')?.title).toBe('Create Post');
  });

  it.each(['import_source_post', 'import_research_ad'])(
    'marks %s as a non-destructive external write',
    (name) => {
      const tool = getToolByName(name);
      expect(tool?.annotations).toMatchObject({
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
        readOnlyHint: false,
      });
      expect(tool?.mutationPolicy).toBe('approval-required');
    },
  );

  it('marks Open in Editor as a non-destructive draft create', () => {
    const tool = getToolByName('open_in_editor');
    expect(tool?.annotations).toMatchObject({
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    });
    expect(tool?.mutationPolicy).toBe('direct');
    expect(tool?.toolset).toBe('editor');
    expect(tool?.creditCost).toBe(0);
  });

  it('marks Start Editor Render as a free, direct, non-destructive write', () => {
    const tool = getToolByName('start_editor_render');
    expect(tool?.annotations).toMatchObject({
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    });
    expect(tool?.mutationPolicy).toBe('direct');
    expect(tool?.toolset).toBe('editor');
    expect(tool?.creditCost).toBe(0);
  });

  it('marks MCP create_post as a non-destructive draft', () => {
    const tool = getToolByName('create_post');
    expect(tool?.annotations).toMatchObject({
      destructiveHint: false,
      idempotentHint: false,
      readOnlyHint: false,
    });
    expect(tool?.description).toContain('create_scheduled_release');
    expect(tool?.description).toContain('never publishes');
    expect(tool?.mutationPolicy).toBe('approval-required');
    expect(tool?.toolset).toBe('content');
  });
});
