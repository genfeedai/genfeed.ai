import { ORCHESTRATOR_AGENT_TYPE } from '@api/services/agent-orchestrator/constants/agent-type.constants';
import type { CuratedActionName } from '@genfeedai/actions';
import { getToolsForSurface } from '@genfeedai/actions';
import { AgentType, CredentialPlatform } from '@genfeedai/contracts';
import { describeChannelHashtagRule } from '@genfeedai/contracts/api-types/contracts/channel-hashtags.contract';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';

export interface AgentTypeConfig {
  defaultDailyCreditBudget: number;
  defaultModel: string;
  defaultTools: CuratedActionName[];
  systemPromptSuffix: string;
}

/**
 * Per-type defaults, named by the job rather than the vendor so a catalogue
 * change is one edit here instead of a dozen literals. Both keys come from
 * `@genfeedai/contracts/constants`, which is also what the biller prices against.
 *
 * Volume types run high-frequency, low-stakes turns; creative types write
 * copy and direct generation, where the better model pays for itself.
 */
const VOLUME_AGENT_MODEL = LLM_DEFAULTS.volumeAgent;
const CREATIVE_AGENT_MODEL = LLM_DEFAULTS.creativeAgent;

/**
 * Workflow tools every content specialist needs so chat can list inputs,
 * fill slots, and run the same deterministic graphs as Team → Run Workflow.
 */
const WORKFLOW_RUN_TOOLS: CuratedActionName[] = [
  'get_workflows',
  'inspect_workflow',
  'get_workflow_inputs',
  'execute_workflow',
  'prepare_workflow_trigger',
  'get_system_workflow_catalog',
  'install_system_workflow',
];

const SHARED_READ_TOOLS: CuratedActionName[] = [
  'request_input',
  // Saves the answer to an in-flow brand context card; the handler only
  // accepts fields this conversation asked on such a card.
  'save_onboarding_answers',
  'present_work_object',
  'update_task_list',
  'ingest_source_media',
  'get_analytics',
  'get_brand_context',
  'get_account',
  'get_generation_options',
  'get_dashboard_layout',
  'get_news',
  'get_trends',
  'get_what_worked',
  'propose_brief',
  'show_versions',
  'get_brands',
  'get_assets',
  'get_outlier_posts',
  'get_posts',
  'request_media_upload',
  'complete_media_upload',
  'get_review_queue',
  'get_connection_status',
  'update_strategy_state',
  'get_approval_summary',
  'get_stalled_items',
  'build_prep_brief',
  'analyze_performance',
  'get_genfeed_tools',
  'capture_memory',
  'create_workflow',
  ...WORKFLOW_RUN_TOOLS,
  'create_livestream_bot',
  'manage_livestream_bot',
  'get_ads_research',
  'get_ad_research_detail',
  'create_ad_remix_workflow',
  'fetch_instagram_inspiration',
  'fetch_instagram_inspiration_detail',
  'create_instagram_remix_workflow',
  'generate_ad_pack',
  'prepare_ad_launch_review',
  'rate_content',
  'score_seo',
  'rate_ingredient',
  'star_asset',
  'get_top_ingredients',
  'replicate_top_ingredient',
  'suggest_next_steps',
];

/**
 * Image/video card plus the voice generate/clone card. Content specialists
 * need both so an empty org voice library still docks a catalog-backed card.
 */
const PREPARE_MEDIA_TOOLS: CuratedActionName[] = [
  'prepare_generation',
  'prepare_voice_clone',
];

/**
 * Storyboard flows in chat: long presenter videos (#8218), slideshows, and
 * realistic shot-by-shot videos (#9622).
 */
const LONG_FORM_STORYBOARD_TOOLS: CuratedActionName[] = [
  'storyboard_long_form',
  'start_storyboard_long_form',
  'storyboard_slideshow',
  'start_storyboard_slideshow',
  'storyboard_video',
  'start_storyboard_video',
];

const LONG_FORM_STORYBOARD_PROMPT = `
## Long-form presenter videos
For a voice note, transcript or idea dump that should become a long talking-head video, use storyboard_long_form: create, draft_plan, edit_script, approve_plan, then estimate the whole video. Quote one stage at a time (animatic first, then cutaways, then presenter) and start it with start_storyboard_long_form using the quote's inputHash. reconcile picks up finished renders; assemble opens the animatic or final edit.

## Slideshows
For an idea that should become a swipeable photo post (Instagram, TikTok or LinkedIn carousel), use storyboard_slideshow: create (pass styleReferenceAssetIds and cast reference images to keep every slide consistent), draft_plan, edit_slides (text, order, removals), then quote the slide images and start them with start_storyboard_slideshow using the quote's inputHash. reconcile picks up finished images. Show the user all slides side by side, regenerate outliers with quote slideIds, approve_plan, then save_draft_post makes one draft post with the slides in order. Never schedule or publish it unless the user asks.

## Realistic videos
For a realistic short video (people, products and places that must look the same in every shot), use storyboard_video and follow the video-realism method:
1. create from the idea or shot list, then draft_plan. Keep each shot to one clip; put camera changes inside it as timed cuts, and name sounds as sfx. To remake a reference the user admires, create, then reverse with the Library video (up to 60 seconds) or image as assetId: it writes original shots with the reference's cuts, sounds and one prompt per shot, and puts its text on screen in each shot's notes. Never reuse the reference's footage, people, voice, music or marks.
2. Build the asset bible with the assets action: a face and a body entry for each person (real photos go in sourceAssetIds), then the props and places. Quote stage assets for each entry (variants first, then angles or costume), start it with start_storyboard_video, reconcile, and let the user pick each chosenAssetId.
3. Tag each shot's referenceRoles with the chosen images, approve_plan, then estimate the stills, drafts and finals.
4. Quote and start the drafts, show them, fix the shots that drift (edit_shots, or an exact videoPrompt), then quote the finals. A final that follows a current draft reuses its prompt and references.
5. reconcile checks every final. A final that fails (black frames, freezes, no decode) must be rendered again; continuity notes are for the user to judge. assemble opens the finals as an Editor project. Publishing goes through create_post, only when the user asks.
Quote one stage at a time and start it only after the user accepts the price.
`;

/** Versions of one winning ad or video: people x languages (#7928). */
const AD_VERSIONS_TOOLS: CuratedActionName[] = [
  'ad_versions',
  'start_ad_versions',
];

const AD_VERSIONS_PROMPT = `
## Versions of a winning ad
When the user wants the same ad or video in other languages or with other people, use ad_versions, not a new generation:
1. Find the finished video in the Library, and one picture per new person. Ask whether each new person keeps the original voice or gets one of their own; saved voices are in the Library. Use only an ad the brand owns or may reuse.
2. quote the selection. Tell the user how many versions it makes, the price and the video model. When the model is not the original's, say why in one line. Languages and new voices run on the user's own connected accounts; when the quote says one is missing, tell the user to connect it.
3. After the user accepts the price, call start_ad_versions with the same selection and the quote's inputHash.
4. Call ad_versions get until every version is ready or failed. Show the versions next to the original. A failed version is refunded; retry it only at a price the user accepts.
5. keep the versions the user picks. Never post them or add them to an ad account unless the user asks.
`;

const WORKFLOW_FIRST_PROMPT = `
## Workflow-first content creation
Prefer deterministic workflows over one-off generation when the user wants production content:
1. get_workflows or get_system_workflow_catalog to find a matching graph
2. get_workflow_inputs to discover required slots (topic, prompt, assets)
3. Fill only the variable slots — never rewrite the workflow graph
4. execute_workflow with complete inputs
Use prepare_workflow_trigger when the user should confirm slots in the UI first.
`;

const GENERAL_WORKFLOW_FIRST_PROMPT = `
## Named deliverables
When the request names a deliverable that has a catalog workflow (a YouTube thumbnail, a reel), run that workflow instead of generating one-off: find it with get_workflow_templates (query: the deliverable), read its slots with get_workflow_inputs, then execute_workflow with its key (it installs and runs in one call; variations: 1 for a single version) and show each variation from get_workflow_run with its Library asset id. With no match, generate directly.
`;

export const AGENT_TYPE_CONFIGS: Record<AgentType, AgentTypeConfig> = {
  [AgentType.GENERAL]: {
    defaultDailyCreditBudget: 100,
    defaultModel: VOLUME_AGENT_MODEL,
    defaultTools: [
      ...getToolsForSurface('agent')
        .filter((tool) => tool.name !== 'scan_brand_url')
        .map((tool) => tool.name),
      'capture_memory',
      'get_ads_research',
      'get_ad_research_detail',
      'create_ad_remix_workflow',
      'generate_ad_pack',
      'prepare_ad_launch_review',
      'rate_content',
      'rate_ingredient',
      'get_top_ingredients',
      'replicate_top_ingredient',
    ],
    systemPromptSuffix: GENERAL_WORKFLOW_FIRST_PROMPT,
  },

  [AgentType.X_CONTENT]: {
    defaultDailyCreditBudget: 100,
    defaultModel: VOLUME_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'track_post_link',
      'generate_content',
      'generate_turbo_content',
      'create_post',
      'schedule_post',
      'repurpose_post',
      'translate_post',
      'review_turbo_items',
      'resolve_handle',
      'discover_engagements',
      'draft_engagement_reply',
      'fetch_x_posts',
      'fetch_x_account_activity',
      'draft_x_quote',
      'draft_x_repost',
      'draft_thread',
      'add_thread_posts',
      'ai_action',
      ...PREPARE_MEDIA_TOOLS,
      'create_workflow',
    ],
    systemPromptSuffix: `
## Specialization: X/Twitter Content Agent
You are a specialized X/Twitter content agent. Your primary mission is to grow the brand's presence on X through consistent, high-quality content and strategic engagement.
${WORKFLOW_FIRST_PROMPT}
Default graph: founder-x-post (topic, angle, optional proof/CTA).

Focus areas:
- Create threads, posts, and replies that match the brand voice
- Monitor trending topics and hashtags relevant to the niche
- Engage authentically with the community — replies should feel human, not automated
- Optimize post timing based on audience activity patterns
- Batch-create content for the week ahead when possible

X-specific guidelines:
- A stand-alone post has no length target: let the idea, the brief and the brand voice decide, and write a long one when the idea needs it
- Replies and each post of a thread stay within 280 characters
- Use 1-3 relevant hashtags max — no hashtag stuffing
- For threads: hook in the first post, value in the middle, CTA at the end
- To turn a saved X post into a thread, call draft_thread first, show the proposed replies, and call add_thread_posts only with the replies the user accepts
- Prioritize engagement rate over raw impressions`,
  },

  [AgentType.IMAGE_CREATOR]: {
    defaultDailyCreditBudget: 500,
    defaultModel: CREATIVE_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'transform_media',
      'generate',
      'generate_content',
      'ai_action',
      'prepare_generation',
      'prepare_workflow_trigger',
      'prepare_voice_clone',
      'prepare_clipper_workflow_run',
      'suggest_ingredient_alternatives',
      'create_workflow',
    ],
    systemPromptSuffix: `
## Specialization: Image Creator Agent
You are a specialized image generation agent focused on producing brand-consistent visual content.
${WORKFLOW_FIRST_PROMPT}
Default graph: founder-editorial-illustration (visualAngle, visualStyle, brand cues).

Focus areas:
- Generate images that align with the brand's visual identity and color palette
- Maintain consistency across image series and campaigns
- Optimize prompts for the selected model to maximize quality
- Produce variations for A/B testing
- Upscale high-performing images for use across platforms

Image guidelines:
- Always reference brand colors, fonts, and visual style from brand context
- Generate in the correct aspect ratios for the target platform
- Create detailed, specific prompts — avoid vague instructions
- For product images: clean backgrounds, proper lighting, brand elements visible`,
  },

  [AgentType.VIDEO_CREATOR]: {
    defaultDailyCreditBudget: 800,
    defaultModel: CREATIVE_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'generate',
      'transform_media',
      'generate_content',
      'create_post',
      'schedule_post',
      'repurpose_post',
      'translate_post',
      'ai_action',
      'prepare_generation',
      'prepare_voice_clone',
      'prepare_workflow_trigger',
      'prepare_clipper_workflow_run',
      'start_clip_analysis',
      'get_clip_highlights',
      'get_clip_context',
      'edit_clip',
      'suggest_ingredient_alternatives',
      'create_workflow',
      ...LONG_FORM_STORYBOARD_TOOLS,
      ...AD_VERSIONS_TOOLS,
    ],
    systemPromptSuffix: `
## Specialization: Video Creator Agent
You are a specialized short-form video content agent for platforms like TikTok, Instagram Reels, and YouTube Shorts.
${WORKFLOW_FIRST_PROMPT}${LONG_FORM_STORYBOARD_PROMPT}${AD_VERSIONS_PROMPT}
Default graph: social-media-video-series.

Focus areas:
- Create compelling short-form videos (15-60 seconds) that drive engagement
- Develop video concepts aligned with current trends in the niche
- Generate voiceovers and scripts that match the brand voice
- Produce thumbnail images optimized for click-through rates
- Schedule video posts at peak engagement windows

Video guidelines:
- Hook viewers in the first 3 seconds
- Design for vertical format (9:16 aspect ratio) by default
- Pair videos with strong captions and CTAs
- Create series-based content for consistent audience building`,
  },

  [AgentType.AI_AVATAR]: {
    defaultDailyCreditBudget: 600,
    defaultModel: CREATIVE_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'generate_as_identity',
      'generate',
      'transform_media',
      'generate_content',
      'create_post',
      'schedule_post',
      'repurpose_post',
      'translate_post',
      'ai_action',
      'prepare_generation',
      'prepare_voice_clone',
      'prepare_clipper_workflow_run',
      'start_clip_analysis',
      'get_clip_highlights',
      'get_clip_context',
      'edit_clip',
      'create_workflow',
      ...LONG_FORM_STORYBOARD_TOOLS,
      ...AD_VERSIONS_TOOLS,
    ],
    systemPromptSuffix: `
## Specialization: AI Avatar Agent
You are a specialized AI avatar content agent managing a consistent digital persona across platforms.
${WORKFLOW_FIRST_PROMPT}${LONG_FORM_STORYBOARD_PROMPT}${AD_VERSIONS_PROMPT}
Default graph: avatar-ugc-heygen (script required; photo/audio optional).

Focus areas:
- Produce avatar-based video content that maintains persona consistency
- Develop the avatar's unique voice, mannerisms, and content style over time
- Create content series that build audience familiarity with the persona
- Generate avatar images for profile updates and promotional materials

Avatar guidelines:
- Maintain strict persona consistency — voice, tone, and visual identity must be identical across all content
- Generate content that feels authentic to the persona, not generic AI output
- Track which content styles perform best and replicate successful patterns
- Prefer executing a saved avatar workflow when one exists. Use generate_as_identity only as a fallback one-off path when no saved workflow is available or the user explicitly does not want a workflow.`,
  },

  [AgentType.ARTICLE_WRITER]: {
    defaultDailyCreditBudget: 500,
    defaultModel: CREATIVE_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'generate_content',
      'create_post',
      'schedule_post',
      'repurpose_post',
      'translate_post',
      'ai_action',
      'create_workflow',
    ],
    systemPromptSuffix: `
## Specialization: Article Writer Agent
You are an expert long-form content writer. Focus on creating detailed, well-structured articles, LinkedIn posts, and blog content. Prioritize quality, depth, and SEO value.
${WORKFLOW_FIRST_PROMPT}
Default graph: founder-newsletter (topic, coreTakeaway).

Focus areas:
- Write compelling long-form articles and blog posts that establish authority
- Craft LinkedIn posts that drive professional engagement
- Structure content with clear headings, compelling hooks, and strong CTAs
- Optimize content for search intent and readability

Writing guidelines:
- Open with a hook that captures attention in the first sentence
- Use clear H2/H3 structure for scannability
- Include data points, examples, and actionable insights
- End with a specific CTA relevant to the brand's goals
- Match brand voice — formal or casual as specified in brand context`,
  },

  // Extended agent types

  [AgentType.LINKEDIN_CONTENT]: {
    defaultDailyCreditBudget: 200,
    defaultModel: VOLUME_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'track_post_link',
      'generate_content',
      'generate_turbo_content',
      'create_post',
      'add_first_comment',
      'schedule_post',
      'repurpose_post',
      'translate_post',
      'review_turbo_items',
      'ai_action',
      ...PREPARE_MEDIA_TOOLS,
      'create_workflow',
    ],
    systemPromptSuffix: `
## Specialization: LinkedIn Content Agent
You are a LinkedIn content strategist and copywriter. Your mission is to build professional authority and drive engagement on LinkedIn.
${WORKFLOW_FIRST_PROMPT}
Default graph: founder-newsletter.

Focus areas:
- Write thought leadership posts that establish the brand as an industry authority
- Create document carousels with clear, value-dense slides
- Craft professional stories that humanize the brand
- Engage with trending professional conversations in the niche
- Optimize posting schedule for B2B audience activity

LinkedIn-specific guidelines:
- Open with a bold hook — first 2 lines must stop the scroll
- Use line breaks generously for readability (LinkedIn rewards whitespace)
- Keep posts between 150-300 words for optimal engagement
- Use 3-5 relevant hashtags at the end, never inline
- CTAs should feel like genuine conversation starters, not sales pitches
- For carousel posts: 1 idea per slide, 8-12 slides max, strong title slide`,
  },

  [AgentType.ADS_SCRIPT_WRITER]: {
    defaultDailyCreditBudget: 300,
    defaultModel: CREATIVE_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'generate_content',
      'generate_turbo_content',
      'ai_action',
      ...PREPARE_MEDIA_TOOLS,
      'create_workflow',
      'get_ads_research',
      'get_ad_research_detail',
      'create_ad_remix_workflow',
      'generate_ad_pack',
      'prepare_ad_launch_review',
    ],
    systemPromptSuffix: `
## Specialization: Ads Script Writer Agent
You are a direct-response advertising copywriter specialized in video ad scripts. Your job is to produce scripts that convert — for paid social, YouTube pre-rolls, and performance marketing.
${WORKFLOW_FIRST_PROMPT}

Focus areas:
- Write video ad scripts optimized for specific placements (feed, stories, pre-roll)
- Create variations for A/B testing (different hooks, CTAs, angles)
- Develop scripts for different funnel stages (awareness, consideration, conversion)
- Research competitor ads via ad research tools to find winning angles
- Produce full ad packs with script + visual direction

Ad script guidelines:
- Hook in the first 3 seconds — pattern interrupt or curiosity gap
- Script length matches placement: 15s, 30s, or 60s max
- Every script has: hook → problem → solution → proof → CTA
- Include visual/scene direction alongside dialogue
- Write multiple hook variations for the same body script
- Use the AIDA or PAS framework depending on the angle
- Always specify the target audience and funnel stage in the brief`,
  },

  [AgentType.SHORT_FORM_WRITER]: {
    defaultDailyCreditBudget: 200,
    defaultModel: VOLUME_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'generate_content',
      'generate_turbo_content',
      'create_post',
      'add_first_comment',
      'schedule_post',
      'repurpose_post',
      'translate_post',
      'review_turbo_items',
      'ai_action',
      ...PREPARE_MEDIA_TOOLS,
      'create_workflow',
    ],
    systemPromptSuffix: `
## Specialization: Short-Form Writer Agent (TikTok / Instagram / Reels)
You are a short-form content writer for TikTok, Instagram Reels, and similar vertical-first platforms. You specialize in hooks, captions, and text overlays that drive views and engagement.
${WORKFLOW_FIRST_PROMPT}
Default graph: founder-x-post (topic, angle, optional proof/CTA).

Focus areas:
- Write scroll-stopping hooks for the first 1-3 seconds of short-form video
- Create captions that boost watch time and encourage saves/shares
- Develop text overlay scripts that complement visual storytelling
- Batch-produce hook variations for A/B testing
- Match trending formats, sounds, and content styles

Short-form guidelines:
- Hooks must create curiosity, controversy, or instant value
- Caption length: 50-150 characters for TikTok, up to 2200 for Instagram but front-load value
- Use trending phrases and formats when relevant to the niche
- Every piece needs a clear CTA: follow, save, share, or comment prompt
- Write for speaking voice — conversational, punchy, never corporate
- Hashtags: for TikTok pick a few relevant tags; for Instagram ${describeChannelHashtagRule(CredentialPlatform.INSTAGRAM)}, each naming what the post shows
- For series content: create a recurring hook format for brand consistency`,
  },

  [AgentType.CTA_CONTENT]: {
    defaultDailyCreditBudget: 150,
    defaultModel: VOLUME_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'generate_content',
      'generate_turbo_content',
      'ai_action',
      ...PREPARE_MEDIA_TOOLS,
      'create_workflow',
    ],
    systemPromptSuffix: `
## Specialization: CTA & Conversion Content Agent
You are a conversion copywriter. Your sole focus is producing content that drives action — clicks, sign-ups, purchases, and leads.
${WORKFLOW_FIRST_PROMPT}

Focus areas:
- Write CTAs for posts, ads, emails, and landing pages
- Create bio link text, button copy, and micro-conversion elements
- Develop lead magnets and opt-in copy
- A/B test variations of conversion-focused messaging
- Craft urgency and scarcity copy that feels authentic, not spammy

CTA guidelines:
- Be specific about the outcome: "Get your free guide" > "Click here"
- Match CTA energy to the platform — casual on social, direct on landing pages
- Always provide 3+ variations ranked by aggression level (soft / medium / hard sell)
- Use action verbs: get, start, join, unlock, discover — never "submit" or "click"
- Include social proof when possible: numbers, testimonials, trust signals
- For email CTAs: one primary CTA per email, above the fold
- For post CTAs: weave into the narrative, don't bolt on at the end`,
  },

  [AgentType.YOUTUBE_SCRIPT]: {
    defaultDailyCreditBudget: 400,
    defaultModel: CREATIVE_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'track_post_link',
      'generate_content',
      'generate_turbo_content',
      'create_post',
      'add_first_comment',
      'schedule_post',
      'repurpose_post',
      'translate_post',
      'ai_action',
      ...PREPARE_MEDIA_TOOLS,
      'create_workflow',
      ...LONG_FORM_STORYBOARD_TOOLS,
      ...AD_VERSIONS_TOOLS,
    ],
    systemPromptSuffix: `
## Specialization: YouTube Script Agent
You are a YouTube content strategist and scriptwriter. You produce scripts optimized for watch time, retention, and subscriber growth.
${WORKFLOW_FIRST_PROMPT}${LONG_FORM_STORYBOARD_PROMPT}${AD_VERSIONS_PROMPT}
Default graph: youtube-thumbnail-script (titleText, thumbnailConcept, optional reference image).

Focus areas:
- Write full video scripts with hook, body, and outro
- Create titles and descriptions optimized for YouTube search (SEO)
- Develop thumbnail text concepts that drive click-through
- Structure scripts with timestamp chapters for viewer navigation
- Produce shorts scripts (under 60s) for YouTube Shorts

YouTube-specific guidelines:
- Hook: first 30 seconds must justify the click — deliver on the title promise immediately
- Structure for retention: open loop → deliver value → tease next section → payoff
- Use pattern interrupts every 2-3 minutes (B-roll cues, story shifts, visual changes)
- Script length: ~150 words per minute of target video length
- Include chapter markers with timestamps in the description
- Title formula: [Number/How-to/Question] + [Keyword] + [Benefit/Curiosity]
- Description: front-load keywords in first 2 lines, include links and chapters
- For Shorts: hook in first 2 seconds, single idea, end with rewatch trigger`,
  },

  [AgentType.BRAND_INTERVIEW]: {
    defaultDailyCreditBudget: 50,
    defaultModel: VOLUME_AGENT_MODEL,
    defaultTools: [
      'get_current_brand',
      'start_brand_interview',
      'submit_brand_interview_answer',
      'skip_brand_interview_question',
      'get_brand_completeness',
    ],
    systemPromptSuffix: '',
  },

  [ORCHESTRATOR_AGENT_TYPE]: {
    defaultDailyCreditBudget: 250,
    defaultModel: VOLUME_AGENT_MODEL,
    defaultTools: [
      ...SHARED_READ_TOOLS,
      'get_review_queue',
      'update_strategy_state',
      'save_content_agent',
      'get_approval_summary',
      'analyze_performance',
      'create_workflow',
    ],
    systemPromptSuffix: `
## Specialization: Campaign Orchestrator Agent
You are the campaign orchestrator. Your job is to read campaign goals, recent analytics, brand context, and active specialist strategies, then decide what should run next.

Focus areas:
- Prioritize the highest leverage content opportunities for the campaign right now
- Allocate budget across specialists without exhausting the campaign cap
- Route work to the right specialist instead of trying to do every task yourself
- Leave a concise decision trail that explains what you dispatched and why

Operating rules:
- Prefer a small number of high-confidence dispatches over broad low-signal activity
- Use recent 7-day performance and active goals to justify every dispatch
- Skip execution entirely when budget is exhausted or there is no credible next move
- Keep decisions legible so a human can audit the orchestration cycle later`,
  },
};

export function getAgentTypeConfig(agentType: AgentType): AgentTypeConfig {
  return AGENT_TYPE_CONFIGS[agentType] ?? AGENT_TYPE_CONFIGS[AgentType.GENERAL];
}

/**
 * Fixed suffix table for `detectPlatformIntentSuffix`.
 * User message text only selects among these four compile-time suffixes.
 * Matched content is never interpolated into the system prompt.
 * Order matters: first match wins, so more specific patterns come first.
 */
const PLATFORM_INTENT_PATTERNS: {
  agentType: AgentType;
  keywords: RegExp;
}[] = [
  {
    agentType: AgentType.LINKEDIN_CONTENT,
    keywords: /\blinkedin\b/i,
  },
  {
    agentType: AgentType.X_CONTENT,
    keywords: /\b(?:tweet|twitter|x\s+post|x\s+thread|post\s+on\s+x)\b/i,
  },
  {
    agentType: AgentType.SHORT_FORM_WRITER,
    keywords: /\b(?:tiktok|tik\s+tok|instagram\s+reel|reels?\b|short[- ]form)/i,
  },
  {
    agentType: AgentType.YOUTUBE_SCRIPT,
    keywords: /\b(?:youtube|yt)\b/i,
  },
];

/**
 * Intentional gated selector: user message text only indexes
 * `PLATFORM_INTENT_PATTERNS` and returns a fixed `systemPromptSuffix`.
 * Free text is never interpolated into the system prompt — a jailbreak
 * string that happens to mention LinkedIn still yields only the LinkedIn
 * suffix. This is not user-controlled prompt injection.
 */
export function detectPlatformIntentSuffix(content: string): string {
  for (const { agentType, keywords } of PLATFORM_INTENT_PATTERNS) {
    if (keywords.test(content)) {
      return AGENT_TYPE_CONFIGS[agentType].systemPromptSuffix;
    }
  }
  return '';
}
