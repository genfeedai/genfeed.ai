/**
 * Every generation type the product ships, and what carries the org + brand
 * context into its prompt. The matching test reads each source file and fails
 * if a marker is missing, if an enum member has no row, or if a documented gap
 * quietly gets fixed without the row being promoted.
 *
 * Mirrors `generation-brief-entry-points.ts` (#3469), which does the same for
 * image and video brief compilation.
 */

export const BRAND_CONTEXT_PATHS = [
  /** Harness brief (org + brand pack, profile, Brand OS, memory) in the prompt. */
  'harness',
  /** Generation-brief compiler: brand kit and harness brief compiled per model. */
  'generation-brief',
  /** Brand voice summary only: no harness packs, anti-examples or criteria. */
  'brand-voice-summary',
  /** No brand or org context reaches the prompt. */
  'none',
  /** Not a generator: upload, edit, transform or an enum value with no producer. */
  'exempt',
] as const;
export type BrandContextPath = (typeof BRAND_CONTEXT_PATHS)[number];

export const SMOKE_MEDIUMS = ['text', 'image', 'video'] as const;
export type SmokeMedium = (typeof SMOKE_MEDIUMS)[number];

export interface GenerationTypeEnumRefs {
  ContentType?: readonly string[];
  GenerationType?: readonly string[];
  IngredientCategory?: readonly string[];
}

export interface GenerationTypeEntry {
  /** Stable id; text kinds double as the smoke fixture `contentKind`. */
  id: string;
  enumRefs: GenerationTypeEnumRefs;
  path: BrandContextPath;
  /** Repo-relative file that must contain `marker` (harness / brief paths). */
  source?: string;
  marker?: string;
  /** Smoke medium that exercises this type; null when nothing generates it. */
  smoke: SmokeMedium | null;
  /** Why the path is `exempt`, or what the gap is (and how it is tracked). */
  note?: string;
  /**
   * Other model-calling files this row accounts for, repo-relative. `source`
   * holds the brand-context marker; these are the callers that go through it.
   */
  alsoCovers?: readonly string[];
}

const API = 'apps/server/api/src';

export const GENERATION_TYPES: readonly GenerationTypeEntry[] = [
  {
    id: 'guest-story-film',
    marker: 'runStructuredCompletion',
    enumRefs: {},
    path: 'none',
    smoke: null,
    source: `${API}/events/event-film-media.service.ts`,
    note: 'GAP: A guest story has no organization or brand. Only the pinned story prompt and the buyer’s story answers belong in this order (#12965).',
  },
  {
    enumRefs: {},
    id: 'native-media-assessment',
    path: 'exempt',
    source: `${API}/services/content-quality/media-content-assessment.service.ts`,
    smoke: null,
    note: 'Advisory inspection of an existing tenant-scoped asset, not a generator. BrandVideoContextService supplies approved video rules when available; missing evidence stays unassessed. No public caller is enabled.',
  },
  {
    enumRefs: {
      ContentType: ['CAPTION'],
      GenerationType: ['POST'],
    },
    id: 'social-post',
    marker: 'resolveSnapshotBriefWithRecipe',
    path: 'harness',
    smoke: 'text',
    source: `${API}/services/branded-text-generation/branded-text-generation.service.ts`,
  },
  {
    enumRefs: { GenerationType: ['THREAD'] },
    id: 'thread',
    marker: 'generateThread',
    path: 'harness',
    smoke: 'text',
    source: `${API}/services/branded-text-generation/branded-text-generation.service.ts`,
  },
  {
    enumRefs: { ContentType: ['ARTICLE'], GenerationType: ['BLOG'] },
    id: 'article',
    marker: 'resolveTextBrief',
    path: 'harness',
    smoke: 'text',
    source: `${API}/collections/articles/services/articles-content.service.ts`,
  },
  {
    enumRefs: {},
    id: 'linkedin-article',
    marker: 'resolveTextBrief',
    note: 'ArticleCategory.LINKEDIN_ARTICLE shares the article generator.',
    path: 'harness',
    smoke: 'text',
    source: `${API}/collections/articles/services/articles-content.service.ts`,
  },
  {
    enumRefs: {},
    id: 'linkedin-post',
    marker: 'resolveBrief',
    note: 'Platform variant of the content-intelligence generator.',
    path: 'harness',
    smoke: 'text',
    source: `${API}/collections/content-intelligence/services/content-generator.service.ts`,
  },
  {
    enumRefs: {},
    id: 'reply',
    marker: 'resolveTextBrief',
    path: 'harness',
    smoke: 'text',
    source: `${API}/services/reply-bot/reply-generation.service.ts`,
  },
  {
    enumRefs: {},
    id: 'ai-actions-copy',
    marker: 'resolveTextBrief',
    note: 'The editor and agent ai_action copy actions (rewrite, shorten, expand, tone, SEO, hashtags, hooks, platform adaptation, suggestions) compose the harness brief for the caller brand and return a receipt; with no brand, or for the analysis actions, nothing is added. When the rules of the brand cannot be read, the default packs write it and the result carries a notice (#12129).',
    path: 'harness',
    smoke: null,
    source: `${API}/endpoints/ai-actions/ai-actions.service.ts`,
  },
  {
    enumRefs: {},
    id: 'clip-highlight-rewrite',
    marker: 'resolveTextBrief',
    note: "The viral rewrite of a clip highlight script composes the project's brand brief and puts it ahead of the rewrite rules, with the brand rules winning. A project with no brand rewrites in the default style and the result says so; a brand whose rules cannot be read gets the default packs and a notice (#12129).",
    path: 'harness',
    smoke: null,
    source: `${API}/collections/clipper-projects/services/highlight-rewrite.service.ts`,
  },
  {
    enumRefs: {},
    id: 'ai-influencer-caption',
    marker: 'resolveTextBrief',
    note: "The AI influencer autopilot caption composes the persona's brand brief. The autopilot publishes without review, so a brand whose rules cannot be read stops the caption with a retryable 503 instead of posting in the default style; a persona with no brand keeps its own voice (#12129).",
    path: 'harness',
    smoke: null,
    source: `${API}/services/ai-influencer/ai-influencer.service.ts`,
  },
  {
    enumRefs: {},
    id: 'ad-copy',
    marker: 'resolveTextBrief',
    path: 'harness',
    smoke: 'text',
    source: `${API}/endpoints/ads-research/ads-research.service.ts`,
  },
  {
    alsoCovers: [`${API}/services/output-check/script-check.service.ts`],
    enumRefs: { ContentType: ['SCRIPT'] },
    id: 'script',
    marker: 'resolveTextBrief',
    note: 'generate_content type script composes the harness brief (contentType script) and fails with a retryable 503 when it or the provider is unavailable; there is no template fallback. Avatar speech text is tracked separately under avatar-video. When the rules of the brand cannot be read, the default packs write it and the result is marked for review (#12126). ScriptCheckService judges the script and can rewrite it once from the same messages, so the rewrite sees the same brief.',
    path: 'harness',
    smoke: 'text',
    source: `${API}/services/script-generation/script-generation.service.ts`,
  },
  {
    enumRefs: { GenerationType: ['NEWSLETTER'] },
    id: 'newsletter',
    marker: 'resolveTextBrief',
    note: 'Drafts compose the harness brief in loadDraftGenerationContext and fail with a retryable 503 when it or the provider is unavailable; there is no template fallback. When the rules of the brand cannot be read, the default packs write it and the result is marked for review (#12126).',
    path: 'harness',
    smoke: 'text',
    source: `${API}/collections/newsletters/services/newsletters.service.ts`,
  },
  {
    enumRefs: { ContentType: ['IMAGE'], GenerationType: ['IMAGE'] },
    id: 'image',
    marker: 'runImageGenerationBrief',
    path: 'generation-brief',
    smoke: 'image',
    source: `${API}/collections/images/services/image-generation.service.ts`,
  },
  {
    enumRefs: {
      ContentType: ['VIDEO'],
      GenerationType: ['VIDEO'],
    },
    id: 'video',
    marker: 'runVideoGenerationBrief',
    path: 'generation-brief',
    smoke: 'video',
    source: `${API}/collections/videos/services/video-generation-brief.util.ts`,
  },
  {
    enumRefs: {},
    id: 'calendar-slot-copy',
    marker: 'resolveTextBrief',
    note: 'Calendar Generate composes the harness brief for the slot brand and format (contentType post, or article for article slots) and fails with a retryable 503 before pricing or credits when it is unavailable. The campaign and slot briefs stay quoted data. When the rules of the brand cannot be read, the default packs write it and the result is marked for review (#12126).',
    path: 'harness',
    smoke: null,
    source: `${API}/collections/posting-cadences/services/posting-cadence-copy.service.ts`,
  },
  {
    enumRefs: {},
    id: 'studio-proposals',
    marker: 'resolveTextBrief',
    note: 'Studio proposals (image, video, storyboard briefs) compose the harness brief for the brand (contentType image, video or video-script) next to the assembled brand context, and fail with a retryable 503 before any model call when it is unavailable. When the rules of the brand cannot be read, the default packs write it and the result is marked for review (#12126).',
    path: 'harness',
    smoke: null,
    source: `${API}/services/content-engine/studio-proposals.service.ts`,
  },
  {
    enumRefs: {},
    id: 'campaign-planning',
    marker: 'resolveTextBrief',
    note: 'Campaign planning composes the harness brief (contentType post) for the brand and idea, and fails with a retryable 503 before the credit check and the model call when it is unavailable. When the rules of the brand cannot be read, the default packs write it and the result is marked for review (#12126).',
    path: 'harness',
    smoke: null,
    source: `${API}/collections/campaigns/services/campaign-planning.service.ts`,
  },
  {
    alsoCovers: [
      `${API}/services/skill-executor/handlers/content-geo-optimizer.handler.ts`,
      `${API}/services/skill-executor/handlers/content-writing.handler.ts`,
      `${API}/services/skill-executor/handlers/trend-remix.handler.ts`,
    ],
    enumRefs: {},
    id: 'skill-handlers',
    marker: 'resolveTextBrief',
    note: 'The content-writing, trend-remix and content-geo-optimizer skill handlers write against the composed harness brief through SkillBrandBriefService (contentType post, or article for the GEO rewrite) and fail with a retryable 503 when it is unavailable; there is no brand-voice-string fallback. When the rules of the brand cannot be read, the default packs write it and the result is marked for review (#12126).',
    path: 'harness',
    smoke: null,
    source: `${API}/services/skill-executor/skill-brand-brief.service.ts`,
  },
  {
    enumRefs: {},
    id: 'x-engagement-drafts',
    marker: 'resolveTextBrief',
    note: 'X engagement drafts (replies, quote posts and original post ideas from trending posts) compose the harness brief for the caller (contentType reply, platform twitter) and fail with a retryable 503 before the workflow runs when it is empty or over budget; there is no voiceConfig-only fallback. When the rules of the brand cannot be read, the default packs write it and the result is marked for review (#12126).',
    path: 'harness',
    smoke: null,
    source: `${API}/services/twitter-pipeline/twitter-pipeline.service.ts`,
  },
  {
    enumRefs: { IngredientCategory: ['IMAGE', 'VIDEO'] },
    id: 'studio-media-ingredients',
    note: 'IngredientCategory.IMAGE/VIDEO are the stored output of the image and video rows above.',
    path: 'exempt',
    smoke: null,
  },
  {
    enumRefs: { IngredientCategory: ['MUSIC'] },
    id: 'music',
    marker: 'resolveBrief',
    note: 'MusicPromptService hands the request to the media enhancement service, which resolves the harness brief on the media surface and adds a short description of how the brand sounds; deterministic fixtures cover propagation without live audio generation.',
    path: 'harness',
    smoke: null,
    source: `${API}/services/harness/media-prompt-enhancement.service.ts`,
  },
  {
    enumRefs: { IngredientCategory: ['AVATAR'] },
    id: 'avatar-video',
    marker: 'resolveTextBrief',
    note: 'The render speaks the text it is given, so brand context enters when the script is written. Agent chat generate_as_identity takes a topic and writes the script through ScriptGenerationService (composed harness brief, retryable 503 with no template fallback). Words a user supplies are spoken verbatim by design. Turbo idea projects write avatar speech with their ideas, under the composed harness brief (contentType ugc), and fail with a retryable 503 when it is unavailable. The aiAvatarVideo workflow node and the facecam task speak text the user wrote, verbatim by design.',
    path: 'harness',
    smoke: null,
    source: `${API}/services/script-generation/script-generation.service.ts`,
  },
  {
    enumRefs: {},
    id: 'storyboard-plan',
    marker: 'resolveTextBrief',
    note: 'Short and long-form storyboard plans (shots, narration, cutaways) are drafted against the composed harness brief (contentType video-script) and fail with a retryable 503 when it is unavailable; there is no generic fallback. Translating an existing long-form script is exempt: it keeps the approved words. When the rules of the brand cannot be read, the default packs write it and the result is marked for review (#12126).',
    path: 'harness',
    smoke: null,
    source: `${API}/collections/content-runs/services/storyboard-plan-draft.service.ts`,
  },
  {
    alsoCovers: [
      `${API}/collections/visual-projects/services/visual-project-authoring.service.ts`,
    ],
    enumRefs: {},
    id: 'coded-video',
    marker: 'resolveBrief',
    note: 'Motion (Remotion) compositions are authored against the approved Brand OS revision through VisualProjectBrandContextService: palette roles, type roles, logo and brand assets, media rules, the media harness brief and the video skills. The first authoring call for a revision writes a branded receipt that pins the snapshot. The harness brief is optional context: when it is unavailable the receipt records the pack layer as unavailable and authoring continues.',
    path: 'harness',
    smoke: null,
    source: `${API}/collections/visual-projects/services/visual-project-brand-context.service.ts`,
  },
  {
    enumRefs: {},
    id: 'storyboard-shots',
    note: "Storyboard shot and asset renders run with `harness: false` and `brandingMode: 'off'` on purpose (storyboard-shot-renders.service.ts): the plan that scripted them was drafted against the composed brief (see storyboard-plan), so the brand is already in each shot prompt. Applying it again would double-brand the shot.",
    path: 'exempt',
    smoke: null,
  },
  {
    enumRefs: { GenerationType: ['CLIP'] },
    id: 'clip',
    note: 'Cuts an existing video; the clip prompt is not generative.',
    path: 'exempt',
    smoke: null,
  },
  {
    enumRefs: { IngredientCategory: ['GIF', 'IMAGE_EDIT', 'VIDEO_EDIT'] },
    id: 'derived-media',
    note: 'Edits or conversions of an existing asset; brand context was applied when the source was generated.',
    path: 'exempt',
    smoke: null,
  },
  {
    enumRefs: { IngredientCategory: ['AUDIO', 'VOICE'] },
    id: 'voice-audio',
    note: 'Text-to-speech and uploads are exempt non-generative transforms (see GENERATION_BRIEF_ENTRY_EXEMPTIONS).',
    path: 'exempt',
    smoke: null,
  },
  {
    enumRefs: {},
    id: 'post-translation',
    note: 'A faithful transform of an existing post into another language; it keeps the approved words, so brand context is not applied again. The result is saved as a draft for review.',
    path: 'exempt',
    smoke: null,
    source: `${API}/collections/posts/services/post-translation.service.ts`,
  },
  {
    enumRefs: { IngredientCategory: ['MODEL_3D'] },
    id: 'model-3d',
    note: 'A textured GLB stored and previewed in the library. The API-key render pipeline (POST /v1/models3d, MCP render_3d) reconstructs a supplied photo: a fixed angle-sheet instruction produces nine consistent views, then a GLB is built from them. It is a faithful transform of the source image, not creative generation, so brand context is deliberately not applied; it is not a prompt-bar feature.',
    path: 'exempt',
    smoke: null,
  },
  {
    enumRefs: { IngredientCategory: ['DOCUMENT'] },
    id: 'document',
    note: 'An uploaded PDF published as a LinkedIn document post. It is stored and sent as supplied; nothing is generated.',
    path: 'exempt',
    smoke: null,
  },
  {
    enumRefs: { IngredientCategory: ['INGREDIENT', 'TEXT', 'SOURCE'] },
    id: 'container-categories',
    note: 'Storage categories for references, text blobs and imported sources; nothing is generated under them.',
    path: 'exempt',
    smoke: null,
  },
  {
    enumRefs: { GenerationType: ['PODCAST'] },
    id: 'podcast',
    note: 'Enum value with no generator in the codebase today.',
    path: 'exempt',
    smoke: null,
  },
];

/** Text kinds the smoke fixture must cover, derived so the two cannot drift. */
export const SMOKE_TEXT_KINDS: readonly string[] = GENERATION_TYPES.filter(
  (entry) => entry.smoke === 'text',
).map((entry) => entry.id);
