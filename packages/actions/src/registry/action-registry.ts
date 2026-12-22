import type {
  ActionCreditPolicy,
  ActionWorkflowCategory,
  CreateGenfeedActionNodeInput,
  GenfeedActionDefinition,
  GenfeedActionNodeDefinition,
} from '../interfaces/action-definition.interface';
import type { CanonicalToolDefinition } from '../interfaces/tool-definition.interface';
import {
  AUTOMATION_ACTION_IDS,
  INWARD_AUTOMATION_ACTION_IDS,
} from './automation-action-ids';
import { getExplicitActionContract } from './contracts/explicit-action-contracts';
import { getKnowledgeToolActionContract } from './contracts/knowledge-tool-action-contracts';
import {
  closeObjectSchemas,
  materializeJsonDocumentSchema,
} from './contracts/schema-builders';
import { TOOL_ACTION_OUTPUT_SCHEMA } from './contracts/tool-action-contract';
import { VISUAL_CODE_ACTION_ALIASES } from './contracts/visual-code-action-contracts';
import {
  CURATED_ACTION_CATALOG,
  type CuratedActionCatalogEntry,
  isActionOnSurface,
} from './curated-action-catalog';
import { SOCIAL_COLLECTION_ACTIONS } from './social-collection-actions';
import { ALL_TOOLS } from './tool-registry';

const ACTION_ID_SEPARATOR_PATTERN = /[.-]/;

const CURATED_ACTIONS_BY_NAME = new Map(
  CURATED_ACTION_CATALOG.map((entry) => [entry.name, entry]),
);

// Every tool action shares one materialized envelope: the recursive JSON
// document marker has to become a real `$defs` reference before the engine
// compiles the contract, and one shared instance keeps that compile cached.
const MATERIALIZED_TOOL_ACTION_OUTPUT_SCHEMA = materializeJsonDocumentSchema(
  TOOL_ACTION_OUTPUT_SCHEMA,
);

const PROVIDER_CALLBACK_ACTION_IDS = new Set([
  'aiAvatarVideo',
  'imageGen',
  'lipSync',
  'motionControl',
  'reframe',
  'upscale',
  'videoGen',
  'workspace.task.facecam.generate',
]);

function internalAction(
  id: string,
  label: string,
  description: string,
  options: Partial<
    Pick<
      GenfeedActionDefinition,
      | 'authorization'
      | 'credits'
      | 'idempotency'
      | 'isOutbound'
      | 'visibility'
      | 'workflowCategory'
      | 'workflowIcon'
    >
  > = {},
): GenfeedActionDefinition {
  const contract = getExplicitActionContract(id);
  return {
    approval: 'none',
    authorization: options.authorization ?? 'system',
    completionMode: PROVIDER_CALLBACK_ACTION_IDS.has(id)
      ? 'provider-callback'
      : 'synchronous',
    credits: options.credits ?? { amount: 0, mode: 'fixed' },
    description,
    id,
    idempotency: options.idempotency ?? 'run-node',
    inputSchema: contract.inputSchema,
    isOutbound: options.isOutbound,
    label,
    outputSchema: contract.outputSchema,
    visibility: options.visibility ?? 'internal',
    workflowCategory: options.workflowCategory,
    workflowIcon: options.workflowIcon,
  };
}

/** Only the tools a workflow may run are ever steps of a scheduled graph. */
function toolOutboundClass(
  entry: CuratedActionCatalogEntry | undefined,
): boolean | undefined {
  if (entry?.actionClass === 'outbound') return true;
  return entry && isActionOnSurface(entry, 'workflow') ? false : undefined;
}

function toolAction(tool: CanonicalToolDefinition): GenfeedActionDefinition {
  const catalogEntry = CURATED_ACTIONS_BY_NAME.get(tool.name);
  const isWorkflowVisible = Boolean(
    catalogEntry && isActionOnSurface(catalogEntry, 'workflow'),
  );
  const knowledgeContract = getKnowledgeToolActionContract(tool.name);
  return {
    approval: tool.mutationPolicy === 'approval-required' ? 'required' : 'none',
    authorization: tool.requiredRole,
    completionMode: 'synchronous',
    credits:
      !tool.creditPricing || tool.creditPricing.mode === 'fixed'
        ? { amount: tool.creditCost, mode: 'fixed' }
        : { mode: 'dynamic' },
    description: tool.description,
    id: tool.name,
    idempotency: 'run-node',
    inputSchema: materializeJsonDocumentSchema(
      closeObjectSchemas(tool.parameters),
    ),
    isOutbound: toolOutboundClass(catalogEntry),
    label: tool.name
      .split('_')
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join(' '),
    outputSchema: knowledgeContract
      ? materializeJsonDocumentSchema(knowledgeContract.outputSchema)
      : MATERIALIZED_TOOL_ACTION_OUTPUT_SCHEMA,
    visibility: isWorkflowVisible ? 'workflow' : 'tool',
    ...(isWorkflowVisible
      ? {
          workflowCategory: 'input' as const,
          workflowIcon: 'BookOpen',
        }
      : {}),
  };
}

type WorkflowActionCatalogEntry = readonly [
  id: string,
  label: string,
  description: string,
  category: ActionWorkflowCategory,
  icon: string,
  isOutbound: boolean,
];

const WORKFLOW_ACTIONS = [
  [
    'daily-publishing.collect-analytics',
    'Metrics',
    'Recent post metrics.',
    'input',
    'ChartLine',
    false,
  ],
  [
    'daily-publishing.resolve',
    'Accounts',
    'Brand settings and connected accounts.',
    'input',
    'Users',
    false,
  ],
  [
    'daily-publishing.refresh',
    'Sources',
    'Refresh trend sources.',
    'input',
    'TrendingUp',
    false,
  ],
  [
    'daily-publishing.select',
    'Source',
    "Pick today's source.",
    'input',
    'Calendar',
    false,
  ],
  [
    'daily-publishing.generate',
    'Daily draft',
    'Draft a post from the selected source.',
    'ai',
    'Sparkles',
    false,
  ],
  [
    'daily-publishing.evaluate',
    'Evaluate draft',
    'Score the draft and hold weak copy.',
    'processing',
    'Check',
    false,
  ],
  [
    'daily-publishing.schedule',
    'Schedule draft',
    'Queue the approved post.',
    'output',
    'Send',
    true,
  ],
  [
    'ai-enhance',
    'Enhance Media',
    'Enhances media quality with AI.',
    'processing',
    'WandSparkles',
    false,
  ],
  [
    'ai-transcribe',
    'Transcribe Media',
    'Transcribes workflow audio or video.',
    'ai',
    'FileText',
    false,
  ],
  [
    'aiAvatarVideo',
    'Generate Avatar Video',
    'Generates one avatar video.',
    'ai',
    'Video',
    false,
  ],
  [
    'analyticsFeedback',
    'Analytics',
    'Performance stats.',
    'input',
    'Eye',
    false,
  ],
  [
    'annotation',
    'Annotate Image',
    'Draws shapes, arrows and text over one image.',
    'processing',
    'Pencil',
    false,
  ],
  [
    'attachPostIngredient',
    'Attach Post Ingredient',
    'Attaches a generated ingredient to a post draft.',
    'composition',
    'Puzzle',
    false,
  ],
  ['brand', 'Brand', 'Colors, voice, and models.', 'input', 'Layers', false],
  [
    'brandAsset',
    'Brand asset',
    'Logo or reference file.',
    'input',
    'Image',
    false,
  ],
  [
    'brandContext',
    'Brand context',
    'Combined brand settings.',
    'input',
    'Layers',
    false,
  ],
  ['castPrompt', 'Cast', 'Cast-aware prompt.', 'input', 'Film', false],
  [
    'brandCover',
    'Compose Brand Cover',
    'Lays the brand title and signature over one image.',
    'composition',
    'Image',
    false,
  ],
  [
    'cinematicColorGrade',
    'Apply Cinematic Color Grade',
    'Applies cinematic color grading to media.',
    'processing',
    'Film',
    false,
  ],
  [
    'colorGrade',
    'Apply Color Grade',
    'Applies color grading to media.',
    'processing',
    'WandSparkles',
    false,
  ],
  [
    'effect-captions',
    'Add Captions',
    'Burns captions into one video.',
    'processing',
    'Captions',
    false,
  ],
  [
    'effect-ken-burns',
    'Apply Ken Burns Effect',
    'Applies a zoom and pan effect.',
    'processing',
    'Maximize',
    false,
  ],
  [
    'effect-label-composite',
    'Composite Product Label',
    'Paints label artwork over the marker on a product in a video.',
    'composition',
    'Layers',
    false,
  ],
  [
    'effect-portrait-blur',
    'Apply Portrait Blur',
    'Creates a portrait-blur composition.',
    'processing',
    'Image',
    false,
  ],
  [
    'effect-split-screen',
    'Create Split Screen',
    'Creates a split-screen composition.',
    'composition',
    'Columns2',
    false,
  ],
  [
    'effect-text-overlay',
    'Add Text Overlay',
    'Adds a text overlay to media.',
    'composition',
    'FileText',
    false,
  ],
  [
    'effect-watermark',
    'Add Watermark',
    'Adds a watermark to media.',
    'composition',
    'Image',
    false,
  ],
  [
    'filmGrain',
    'Apply Film Grain',
    'Applies film grain to media.',
    'processing',
    'Film',
    false,
  ],
  [
    'hookGenerator',
    'Generate Hook',
    'Generates one content hook.',
    'ai',
    'Sparkles',
    false,
  ],
  [
    'imageGen',
    'Generate Image',
    'Generates one image from workflow inputs.',
    'ai',
    'Image',
    false,
  ],
  [
    'imageGridSplit',
    'Grid Split',
    'Save the cells of a contact sheet as Library images in reading order.',
    'processing',
    'Grid3X3',
    false,
  ],
  ['input-template', 'Template', 'Saved prompt.', 'input', 'FileText', false],
  [
    'iterativeSeoRefine',
    'Refine SEO Iteratively',
    'Runs bounded SEO refinement.',
    'ai',
    'Brain',
    false,
  ],
  [
    'lensEffects',
    'Apply Lens Effects',
    'Applies selected lens effects.',
    'processing',
    'WandSparkles',
    false,
  ],
  [
    'lipSync',
    'Generate Lip Sync',
    'Generates one lip-synced media output.',
    'ai',
    'Mic',
    false,
  ],
  [
    'llm',
    'Generate Text',
    'Runs one language-model text generation.',
    'ai',
    'Brain',
    false,
  ],
  [
    'motionControl',
    'Transfer Motion',
    'Generates one video that moves like a reference video, from a character image.',
    'ai',
    'Navigation',
    false,
  ],
  [
    'musicSource',
    'Music',
    'Resolves one workflow music source.',
    'input',
    'AudioLines',
    false,
  ],
  [
    'agentEventRun',
    'Run Content Agent',
    'Starts one run of a hired content agent with the trigger event as its brief.',
    'ai',
    'Bot',
    true,
  ],
  [
    'newsletterGen',
    'Generate Newsletter Draft',
    'Generates one newsletter draft.',
    'ai',
    'FileText',
    false,
  ],
  [
    'output-export',
    'Export Workflow Output',
    'Exports a workflow output file.',
    'output',
    'Download',
    false,
  ],
  [
    'output-notify',
    'Notify Workflow Output',
    'Sends a workflow completion notification.',
    'output',
    'MessageSquare',
    true,
  ],
  [
    'output-save',
    'Save Workflow Output',
    'Saves workflow output to the asset library.',
    'output',
    'Download',
    false,
  ],
  [
    'output-webhook',
    'Send Workflow Webhook',
    'Sends workflow output to a webhook.',
    'output',
    'Navigation',
    true,
  ],
  [
    'postGen',
    'Generate Post Draft',
    'Generates and persists one social post draft.',
    'ai',
    'FileText',
    false,
  ],
  [
    'promptConstructor',
    'Prompt',
    'Build a prompt from inputs.',
    'input',
    'Puzzle',
    false,
  ],
  [
    'postReply',
    'Post Social Reply',
    'Posts one social reply.',
    'output',
    'MessageSquare',
    true,
  ],
  [
    'process-compress',
    'Compress Video',
    'Compresses one video.',
    'processing',
    'Video',
    false,
  ],
  [
    'process-extract-audio',
    'Extract Audio',
    'Extracts audio from one video.',
    'processing',
    'AudioLines',
    false,
  ],
  [
    'process-merge-videos',
    'Merge Videos',
    'Merges workflow videos.',
    'processing',
    'Layers',
    false,
  ],
  [
    'process-mirror',
    'Mirror Video',
    'Mirrors one video.',
    'processing',
    'Video',
    false,
  ],
  [
    'process-resize',
    'Resize Media',
    'Resizes workflow media.',
    'processing',
    'Maximize',
    false,
  ],
  [
    'process-reverse',
    'Reverse Video',
    'Reverses one video.',
    'processing',
    'Video',
    false,
  ],
  [
    'process-transform',
    'Transform Media',
    'Transforms workflow media.',
    'processing',
    'WandSparkles',
    false,
  ],
  [
    'process-trim',
    'Trim Video',
    'Trims one video.',
    'processing',
    'Scissors',
    false,
  ],
  [
    'publish',
    'Publish Social Content',
    'Publishes workflow content to social targets.',
    'output',
    'Navigation',
    true,
  ],
  [
    'reframe',
    'Reframe Media',
    'Reframes workflow media.',
    'processing',
    'Crop',
    false,
  ],
  [
    'reportDelivery',
    'Deliver Workflow Report',
    'Delivers one workflow report.',
    'output',
    'FileText',
    true,
  ],
  [
    'sendDm',
    'Send Direct Message',
    'Sends one social direct message.',
    'output',
    'MessageSquare',
    true,
  ],
  [
    'sendEmail',
    'Send Email',
    'Sends one email.',
    'output',
    'MessageSquare',
    true,
  ],
  [
    'seoRewrite',
    'Rewrite for SEO',
    'Rewrites content using SEO guidance.',
    'ai',
    'Pencil',
    false,
  ],
  [
    'seoScore',
    'Score SEO',
    'Scores content for SEO.',
    'processing',
    'Eye',
    false,
  ],
  ['socialRead', 'Social', 'Posts for context.', 'input', 'Search', false],
  [
    'separateDialogue',
    'Separate Dialogue',
    'Extracts background audio from finished media. Review the background stem before mixing replacement speech.',
    'processing',
    'AudioLines',
    false,
  ],
  [
    'soundOverlay',
    'Overlay Sound',
    'Overlays sound on one video.',
    'processing',
    'Volume2',
    false,
  ],
  [
    'sourceCorpus',
    'Corpus',
    'Collects recent tenant source posts.',
    'input',
    'Layers',
    false,
  ],
  [
    'talkingHeadScript',
    'Generate Talking-head Script',
    'Generates a duration-bounded talking-head script.',
    'ai',
    'FileText',
    false,
  ],
  [
    'localizeSpeech',
    'Localize Speech',
    'Transcribes video, translates timed dialogue and generates replacement speech.',
    'ai',
    'AudioLines',
    false,
  ],
  [
    'textToSpeech',
    'Generate Text to Speech',
    'Converts text to speech.',
    'ai',
    'AudioLines',
    false,
  ],
  [
    'trendDigest',
    'Build Trend Digest',
    'Builds one trends digest.',
    'composition',
    'Layers',
    false,
  ],
  [
    'trendHashtagInspiration',
    'Find Hashtag Inspiration',
    'Finds trend hashtag inspiration.',
    'ai',
    'Search',
    false,
  ],
  [
    'trendSoundInspiration',
    'Find Sound Inspiration',
    'Finds trend sound inspiration.',
    'ai',
    'AudioLines',
    false,
  ],
  [
    'trendTrigger',
    'Trend',
    'Resolves one matching trend for workflow execution.',
    'input',
    'Search',
    false,
  ],
  [
    'trendVideoInspiration',
    'Find Video Inspiration',
    'Finds trend video inspiration.',
    'ai',
    'Video',
    false,
  ],
  [
    'upscale',
    'Upscale Media',
    'Upscales one media asset.',
    'processing',
    'Maximize',
    false,
  ],
  [
    'videoFrameExtract',
    'Extract Video Frames',
    'Extracts selected frames from one video.',
    'processing',
    'Film',
    false,
  ],
  [
    'videoGen',
    'Generate Video',
    'Generates one video from workflow inputs.',
    'ai',
    'Video',
    false,
  ],
  [
    'videoQa',
    'Validate Video Quality',
    'Validates one generated video.',
    'processing',
    'CircleCheckBig',
    false,
  ],
  [
    'story.poster-overlay',
    'Story poster',
    'Typeset a title and watermark on a story poster.',
    'processing',
    'Image',
    false,
  ],
  [
    'story.compose-film',
    'Story film',
    'Compose scene art, animation and speech into portrait and landscape films.',
    'processing',
    'Film',
    false,
  ],
  [
    'story.picture-book',
    'Picture book',
    'Lay out illustrated story pages in a PDF.',
    'processing',
    'BookOpen',
    false,
  ],
  [
    'story.radio-mix',
    'Radio mix',
    'Mix a narrated story and its score.',
    'processing',
    'AudioLines',
    false,
  ],
  [
    'story.generate-song',
    'Credits song',
    'Generate a vocal track from approved lyrics.',
    'ai',
    'Music',
    false,
  ],
  [
    'videoStitch',
    'Stitch Videos',
    'Stitches workflow video segments.',
    'processing',
    'Layers',
    false,
  ],
  [
    'voiceChange',
    'Change Voice',
    'Changes the voice in one audio asset.',
    'ai',
    'AudioLines',
    false,
  ],
] as const satisfies readonly WorkflowActionCatalogEntry[];

/** Only steps that charge the balance have a price; every other step is 0. */
const WORKFLOW_ACTION_CREDIT_POLICIES: Readonly<
  Record<string, ActionCreditPolicy>
> = {
  imageGen: { amount: 5, mode: 'fixed' },
  iterativeSeoRefine: { amount: 15, mode: 'fixed' },
  lipSync: { amount: 8, mode: 'fixed' },
  motionControl: { amount: 10, mode: 'fixed' },
  reframe: { amount: 3, mode: 'fixed' },
  talkingHeadScript: { amount: 3, mode: 'fixed' },
  upscale: { amount: 2, mode: 'fixed' },
  videoGen: { amount: 10, mode: 'fixed' },
};

const WORKFLOW_ACTION_DEFINITIONS = WORKFLOW_ACTIONS.map(
  ([id, label, description, workflowCategory, workflowIcon, isOutbound]) =>
    internalAction(id, label, description, {
      isOutbound,
      credits: WORKFLOW_ACTION_CREDIT_POLICIES[id] ?? {
        amount: 0,
        mode: 'fixed',
      },
      visibility: 'workflow',
      workflowCategory,
      workflowIcon,
    }),
);

const AUTOMATION_ACTION_DEFINITIONS = AUTOMATION_ACTION_IDS.map((id) =>
  internalAction(
    id,
    id
      .split(ACTION_ID_SEPARATOR_PATTERN)
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join(' '),
    `Executes the atomic ${id} workflow operation.`,
    INWARD_AUTOMATION_ACTION_IDS.has(id) ? { isOutbound: false } : {},
  ),
);

const SYSTEM_MAINTENANCE_ACTIONS = [
  [
    'engagement.sweep.discover',
    'Discover Engagement Rules',
    'Discovers bounded armed engagement rules for a sweep.',
  ],
  [
    'engagement.sweep.evaluate',
    'Evaluate Engagement Rule',
    'Evaluates one scoped engagement rule and its eligibility.',
  ],
  [
    'engagement.sweep.execute',
    'Execute Engagement Rule',
    'Executes one eligible engagement-rule operation.',
  ],
  [
    'engagement.sweep.expire',
    'Expire Engagement Rules',
    'Expires engagement rules whose configured lifetime elapsed.',
  ],
  [
    'engagement.sweep.finalize-failure',
    'Finalize Failed Engagement Rule',
    'Persists one failed engagement-rule execution.',
  ],
  [
    'engagement.sweep.finalize-success',
    'Finalize Successful Engagement Rule',
    'Persists one successful engagement-rule execution.',
  ],
  [
    'engagement.sweep.mark-ineligible',
    'Mark Engagement Rule Ineligible',
    'Persists one ineligible engagement-rule evaluation.',
  ],
  [
    'engagement.sweep.publish',
    'Publish Engagement Output',
    'Publishes one prepared engagement-rule output.',
  ],
  [
    'review-gate.timeout.discover',
    'Discover Timed-out Review Gates',
    'Discovers bounded workflow review gates whose timeout elapsed.',
  ],
  [
    'review-gate.timeout.resolve',
    'Resolve Timed-out Review Gate',
    'Resolves one timed-out workflow review gate.',
  ],
  [
    'rss.item.claim',
    'Claim RSS Item',
    'Claims one RSS item for idempotent processing.',
  ],
  [
    'rss.item.create-release',
    'Create RSS Release',
    'Creates one release from a claimed RSS item.',
  ],
  [
    'rss.item.finalize',
    'Finalize RSS Item',
    'Finalizes one RSS item processing result.',
  ],
  [
    'rss.item.publish',
    'Publish RSS Release',
    'Publishes one prepared RSS release.',
  ],
  [
    'rss.source.fetch-items',
    'Fetch RSS Items',
    'Fetches bounded items from one enabled RSS source.',
  ],
  [
    'rss.source.finalize',
    'Finalize RSS Source',
    'Finalizes one RSS source processing result.',
  ],
  [
    'rss.sweep.discover-sources',
    'Discover RSS Sources',
    'Discovers bounded enabled RSS sources for a sweep.',
  ],
  [
    'streak.organization.discover-records',
    'Discover Streak Records',
    'Discovers bounded streak records for one organization.',
  ],
  [
    'streak.record.apply-freeze',
    'Apply Streak Freeze',
    'Applies one eligible streak freeze transition.',
  ],
  [
    'streak.record.break',
    'Break Streak',
    'Applies one expired streak transition.',
  ],
  [
    'streak.record.evaluate',
    'Evaluate Streak Record',
    'Evaluates one streak record for freeze or break eligibility.',
  ],
  [
    'streak.sweep.discover-organizations',
    'Discover Streak Organizations',
    'Discovers organizations with streak records due for maintenance.',
  ],
  [
    'tiktok.status.discover',
    'Discover TikTok Status Work',
    'Discovers pending TikTok publications requiring reconciliation.',
  ],
  [
    'tiktok.status.reconcile',
    'Reconcile TikTok Status',
    'Reconciles one pending TikTok publication.',
  ],
  [
    'trends.maintenance.discover-scoped',
    'Discover Scoped Trend Accounts',
    'Discovers connected social accounts eligible for native trend refresh.',
  ],
  [
    'trends.maintenance.expire-hashtags',
    'Expire Trend Hashtags',
    'Expires stale trend hashtag records.',
  ],
  [
    'trends.maintenance.expire-sounds',
    'Expire Trend Sounds',
    'Expires stale trend sound records.',
  ],
  [
    'trends.maintenance.expire-trends',
    'Expire Trends',
    'Expires stale trend records.',
  ],
  [
    'trends.maintenance.expire-videos',
    'Expire Trend Videos',
    'Expires stale trend video records.',
  ],
  [
    'trends.maintenance.fetch-dataset',
    'Fetch Trend Dataset',
    'Fetches one configured trend dataset.',
  ],
  [
    'trends.maintenance.fetch-global',
    'Fetch Global Trends',
    'Fetches current global trend signals.',
  ],
  [
    'trends.maintenance.fetch-sounds',
    'Fetch Trend Sounds',
    'Fetches current trending sound signals.',
  ],
  [
    'trends.maintenance.fetch-scoped',
    'Fetch Scoped Trends',
    'Fetches one tenant-isolated trend dataset through its native integration.',
  ],
  [
    'trends.maintenance.precompute-preview',
    'Precompute Trend Preview',
    'Precomputes the current public trend preview.',
  ],
  [
    'workflow.artifact.cleanup-expired-scope',
    'Clean Up Expired Artifact Scope',
    'Deletes expired artifacts and payloads for one bounded execution scope.',
  ],
  [
    'workflow.artifact.discover-expired',
    'Discover Expired Workflow Artifacts',
    'Discovers bounded workflow artifact scopes due for cleanup.',
  ],
  [
    'youtube.comments.discover-credentials',
    'Discover YouTube Comment Credentials',
    'Discovers connected YouTube credentials requiring comment ingestion.',
  ],
  [
    'youtube.status.discover-posts',
    'Discover YouTube Status Work',
    'Discovers pending YouTube posts requiring reconciliation.',
  ],
  [
    'youtube.status.reconcile',
    'Reconcile YouTube Status',
    'Reconciles one pending YouTube post.',
  ],
] as const;

const SYSTEM_MAINTENANCE_ACTION_DEFINITIONS = SYSTEM_MAINTENANCE_ACTIONS.map(
  ([id, label, description]) => internalAction(id, label, description),
);

const BRAND_REMIX_ACTIONS = [
  [
    'brand-remix.scene-step',
    'Advance Brand Remix Scenes',
    'Reconciles one durable scene pipeline step.',
  ],
  [
    'brand-remix.generate.adopt-orphans',
    'Adopt Brand Remix Orphans',
    'Adopts orphaned remix placeholders onto claimed variants.',
  ],
  [
    'brand-remix.generate.claim',
    'Claim Brand Remix Generation',
    'Claims one remix run for idempotent generation.',
  ],
  [
    'brand-remix.generate.clear-claim',
    'Clear Brand Remix Generation Claim',
    'Settles generation credits and projects the remix run view.',
  ],
  [
    'brand-remix.generate.dispatch-variant',
    'Dispatch Brand Remix Variant',
    'Dispatches one claimed remix variant to copy or media generation.',
  ],
  [
    'brand-remix.generate.reconcile',
    'Reconcile Brand Remix Generation',
    'Reconciles remix variant state after generation.',
  ],
  [
    'brand-remix.generate.reserve-credits',
    'Reserve Brand Remix Credits',
    'Reserves aggregate remix credits and rejects mixed BYOK billing.',
  ],
  [
    'brand-remix.generate.resolve-variant-credits',
    'Resolve Brand Remix Variant Credits',
    'Resolves credit amount and billing mode for one remix variant.',
  ],
  [
    'brand-remix.meta.create-ad',
    'Create Brand Remix Meta Ad',
    'Creates one paused Meta ad from prepared remix creative.',
  ],
  [
    'brand-remix.meta.ensure-ad-set',
    'Ensure Brand Remix Meta Ad Set',
    'Ensures the scoped paused Meta ad set exists.',
  ],
  [
    'brand-remix.meta.ensure-campaign',
    'Ensure Brand Remix Meta Campaign',
    'Ensures the scoped paused Meta campaign exists.',
  ],
  [
    'brand-remix.meta.find-ad',
    'Find Brand Remix Meta Ad',
    'Finds an existing Meta ad for an idempotent remix draft.',
  ],
  [
    'brand-remix.meta.pause-ad',
    'Pause Brand Remix Meta Ad',
    'Confirms the created Meta ad remains paused.',
  ],
  [
    'brand-remix.meta.pause-ad-set',
    'Pause Brand Remix Meta Ad Set',
    'Confirms the remix Meta ad set remains paused.',
  ],
  [
    'brand-remix.meta.pause-campaign',
    'Pause Brand Remix Meta Campaign',
    'Confirms the remix Meta campaign remains paused.',
  ],
  [
    'brand-remix.meta.persist-lineage',
    'Persist Brand Remix Meta Lineage',
    'Persists source lineage for one Meta remix draft.',
  ],
  [
    'brand-remix.meta.persist-mapping',
    'Persist Brand Remix Meta Mapping',
    'Persists provider identifiers for one Meta remix draft.',
  ],
  [
    'brand-remix.meta.prepare-creative',
    'Prepare Brand Remix Meta Creative',
    'Prepares one validated Meta remix creative.',
  ],
  [
    'brand-remix.meta.resolve-account',
    'Resolve Brand Remix Meta Account',
    'Resolves the scoped Meta advertising account.',
  ],
  [
    'brand-remix.meta.validate-source',
    'Validate Brand Remix Meta Source',
    'Validates the source content for a Meta remix draft.',
  ],
  [
    'brand-remix.review.claim',
    'Claim Brand Remix Review',
    'Claims one remix result for idempotent review handoff.',
  ],
  [
    'brand-remix.review.complete',
    'Complete Brand Remix Review',
    'Completes one claimed remix review handoff.',
  ],
  [
    'brand-remix.review.create-handoff',
    'Create Brand Remix Review Handoff',
    'Creates canonical draft posts for one remix review handoff.',
  ],
  [
    'brand-remix.review.prepare',
    'Prepare Brand Remix Review',
    'Loads and validates one remix review request.',
  ],
  [
    'brand-remix.review.project',
    'Project Brand Remix Review',
    'Projects one review handoff into its response contract.',
  ],
  [
    'brand-remix.review.record-lineage',
    'Record Brand Remix Review Lineage',
    'Records source trend lineage for one remix review batch.',
  ],
  [
    'brand-remix.x.ensure-campaign',
    'Ensure Brand Remix X Campaign',
    'Ensures the scoped paused X Ads campaign exists.',
  ],
  [
    'brand-remix.x.ensure-line-item',
    'Ensure Brand Remix X Line Item',
    'Ensures the scoped paused X Ads line item exists.',
  ],
  [
    'brand-remix.x.ensure-promoted-tweet',
    'Ensure Brand Remix Promoted Post',
    'Ensures the scoped promoted X post exists.',
  ],
  [
    'brand-remix.x.persist-lineage',
    'Persist Brand Remix X Lineage',
    'Persists source lineage for one X remix draft.',
  ],
  [
    'brand-remix.x.persist-mapping',
    'Persist Brand Remix X Mapping',
    'Persists provider identifiers for one X remix draft.',
  ],
  [
    'brand-remix.x.resolve-account',
    'Resolve Brand Remix X Account',
    'Resolves the scoped X advertising account.',
  ],
  [
    'brand-remix.x.resolve-funding',
    'Resolve Brand Remix X Funding',
    'Resolves the scoped X Ads funding instrument.',
  ],
  [
    'brand-remix.x.validate-source',
    'Validate Brand Remix X Source',
    'Validates the source content for an X remix draft.',
  ],
  [
    'brand-remix.x.validate-tweet',
    'Validate Brand Remix X Post',
    'Validates the source X post for promotion.',
  ],
] as const;

const BRAND_REMIX_ACTION_DEFINITIONS = BRAND_REMIX_ACTIONS.map(
  ([id, label, description]) => internalAction(id, label, description),
);

const INTERNAL_ACTIONS: readonly GenfeedActionDefinition[] = [
  internalAction(
    'visual-code.execute-internal',
    'Execute Visual Revision',
    'Runs one bound system visual revision.',
  ),
  internalAction(
    'visual-code.fail-internal',
    'Reconcile Failed Visual Revision',
    'Reconciles one failed admitted visual execution without creating provider work.',
  ),
  ...Object.values(VISUAL_CODE_ACTION_ALIASES).map(
    (operation): GenfeedActionDefinition => ({
      ...internalAction(
        `visual-code.${operation}`,
        `Visual Code ${operation}`,
        `Visual code ${operation} through the shared scoped project service.`,
        {
          authorization: 'user',
          visibility: 'workflow',
          workflowCategory: 'composition',
          workflowIcon: 'Clapperboard',
        },
      ),
      approval: ['generate', 'revise', 'export', 'retry'].includes(operation)
        ? 'required'
        : 'none',
    }),
  ),
  internalAction(
    'remotion.composition.catalog',
    'List Remotion Compositions',
    'Lists approved video compositions, pinned versions and structured input schemas.',
    {
      authorization: 'user',
      visibility: 'workflow',
      workflowCategory: 'composition',
      workflowIcon: 'Clapperboard',
    },
  ),
  internalAction(
    'remotion.composition.render',
    'Render Remotion Composition',
    'Submits a branded product story to the video render queue. Use render status to await the completed asset.',
    {
      authorization: 'user',
      visibility: 'workflow',
      workflowCategory: 'composition',
      workflowIcon: 'Clapperboard',
    },
  ),
  internalAction(
    'remotion.composition.status',
    'Get Remotion Render Status',
    'Reads the tracked render state, progress and completed video asset.',
    {
      authorization: 'user',
      visibility: 'workflow',
      workflowCategory: 'composition',
      workflowIcon: 'Clapperboard',
    },
  ),
  internalAction(
    'remotion.composition.cancel',
    'Cancel Remotion Render',
    'Cancels an active composition render without deleting completed assets.',
    {
      authorization: 'user',
      visibility: 'workflow',
      workflowCategory: 'composition',
      workflowIcon: 'Clapperboard',
    },
  ),
  internalAction(
    'remotion.composition.retry',
    'Retry Remotion Render',
    'Retries a failed or cancelled composition render with the original approved inputs.',
    {
      authorization: 'user',
      visibility: 'workflow',
      workflowCategory: 'composition',
      workflowIcon: 'Clapperboard',
    },
  ),

  ...WORKFLOW_ACTION_DEFINITIONS,
  ...AUTOMATION_ACTION_DEFINITIONS,
  ...SYSTEM_MAINTENANCE_ACTION_DEFINITIONS,
  ...BRAND_REMIX_ACTION_DEFINITIONS,
  internalAction(
    'admin.announcement.persist',
    'Persist Announcement',
    'Persists one announcement after its workflow-backed delivery attempts.',
  ),
  internalAction(
    'admin.announcement.publish-discord',
    'Publish Announcement to Discord',
    'Publishes one announcement to its configured Discord channel.',
  ),
  internalAction(
    'admin.announcement.publish-twitter',
    'Publish Announcement to X',
    'Publishes one announcement to its configured X account.',
  ),
  internalAction(
    'agent.turn.prepare',
    'Prepare Agent Turn',
    'Validates and snapshots one durable bearer-free agent turn state.',
  ),
  internalAction(
    'agent.turn.infer',
    'Infer Agent Turn',
    'Produces one final response or a bounded set of workflow-backed tool calls.',
  ),
  internalAction(
    'agent.turn.finalize',
    'Finalize Agent Turn',
    'Persists the final assistant message and durable thread projection.',
  ),
  internalAction(
    'agent.turn.fail',
    'Fail Agent Turn',
    'Records one safe terminal agent-turn failure.',
  ),
  internalAction(
    'agent.thread.ui-action.execute',
    'Execute Agent Thread UI Action',
    'Executes one authorized UI action for an agent thread inside a workflow execution.',
  ),
  internalAction(
    'agent.thread.input-response.execute',
    'Resume Agent Thread Input Request',
    'Applies one validated human input response and resumes the paused agent thread operation.',
  ),
  internalAction(
    'ai-influencer.caption.generate',
    'Generate AI Influencer Caption',
    'Generates one caption for an AI influencer post.',
  ),
  internalAction(
    'ai-influencer.daily.discover',
    'Discover AI Influencer Daily Work',
    'Discovers the bounded personas due for daily post generation.',
  ),
  internalAction(
    'ai-influencer.daily.finalize',
    'Finalize AI Influencer Daily Work',
    'Finalizes one AI influencer daily-post workflow.',
  ),
  internalAction(
    'ai-influencer.daily.mark-run',
    'Mark AI Influencer Daily Run',
    'Records one AI influencer daily-post run for idempotent scheduling.',
  ),
  internalAction(
    'ai-influencer.daily.prepare',
    'Prepare AI Influencer Daily Post',
    'Prepares one discovered persona for daily post generation.',
  ),
  internalAction(
    'ai-influencer.image.generate',
    'Generate AI Influencer Image',
    'Generates one image for an AI influencer post.',
  ),
  internalAction(
    'ai-influencer.image.prepare',
    'Prepare AI Influencer Image',
    'Builds the image-generation input for one AI influencer post.',
  ),
  internalAction(
    'ai-influencer.ingredient.create',
    'Create AI Influencer Ingredient',
    'Persists one generated AI influencer media ingredient.',
  ),
  internalAction(
    'ai-influencer.persona.load',
    'Load AI Influencer Persona',
    'Loads one tenant-scoped AI influencer persona for generation.',
  ),
  internalAction(
    'ai-influencer.platform.publish',
    'Publish AI Influencer Platform Post',
    'Publishes one prepared AI influencer post to one platform.',
  ),
  internalAction(
    'ai-influencer.post.finalize',
    'Finalize AI Influencer Post',
    'Finalizes one generated AI influencer post and its workflow provenance.',
  ),
  internalAction(
    'ai-influencer.publish.plan',
    'Plan AI Influencer Publishing',
    'Builds bounded platform publishing inputs for one AI influencer post.',
  ),
  internalAction(
    'ads.credentials.discover',
    'Discover Ads Credentials',
    'Discovers bounded connected ad credentials for one provider workflow.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.google.performance.fetch',
    'Fetch Google Ads Performance',
    'Fetches scoped Google Ads performance records.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.google.performance.normalize',
    'Normalize Google Ads Performance',
    'Normalizes Google Ads performance into the shared record shape.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.meta.performance.fetch',
    'Fetch Meta Ads Performance',
    'Fetches scoped Meta Ads performance records.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.meta.performance.normalize',
    'Normalize Meta Ads Performance',
    'Normalizes Meta Ads performance into the shared record shape.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.tiktok.performance.fetch',
    'Fetch TikTok Ads Performance',
    'Fetches scoped TikTok Ads performance records.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.tiktok.performance.normalize',
    'Normalize TikTok Ads Performance',
    'Normalizes TikTok Ads performance into the shared record shape.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.performance.persist',
    'Persist Ads Performance',
    'Persists normalized tenant-scoped ad performance records.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.optimization.load-config',
    'Load Ads Optimization Config',
    'Loads the scoped policy for one ads optimization workflow.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.optimization.analyze',
    'Analyze Ads Optimization',
    'Analyzes normalized ad performance against its optimization policy.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.optimization.persist-recommendations',
    'Persist Ads Recommendations',
    'Persists recommendations produced by one ads optimization workflow.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.optimization.finalize',
    'Finalize Ads Optimization',
    'Finalizes one ads optimization workflow and audit record.',
    { isOutbound: false },
  ),
  internalAction(
    'ads.bulk-upload.claim',
    'Claim Ad Bulk Upload',
    'Claims one ad bulk-upload job for workflow execution.',
  ),
  internalAction(
    'ads.bulk-upload.build-media-items',
    'Build Ad Media Items',
    'Builds bounded media upload items for one ad bulk-upload job.',
  ),
  internalAction(
    'ads.bulk-upload.upload-media',
    'Upload Ad Media',
    'Uploads one ad media item through its scoped provider account.',
  ),
  internalAction(
    'ads.bulk-upload.build-permutations',
    'Build Ad Permutations',
    'Builds bounded creative permutations from uploaded ad media.',
  ),
  internalAction(
    'ads.bulk-upload.create-ad',
    'Create Bulk Ad',
    'Creates one ad from a validated bulk-upload permutation.',
  ),
  internalAction(
    'ads.bulk-upload.finalize',
    'Finalize Ad Bulk Upload',
    'Finalizes one completed ad bulk-upload workflow.',
  ),
  internalAction(
    'ads.bulk-upload.fail',
    'Fail Ad Bulk Upload',
    'Projects a terminal workflow failure onto one ad bulk-upload job.',
  ),
  internalAction(
    'content-learning.reconcile',
    'Reconcile Content Learning',
    'Queue missing learning checkpoints and authorized operations.',
    { isOutbound: false },
  ),
  internalAction(
    'content-learning.checkpoint',
    'Collect Learning Checkpoint',
    'Collect one scoped publication observation in its fixed maturity window.',
  ),
  internalAction(
    'content-learning.account-rebuild',
    'Rebuild Account Learning',
    'Replay valid scoped rewards into an immutable account policy.',
  ),
  internalAction(
    'content-learning.dataset-train',
    'Train Content Learning Dataset',
    'Execute one stored authorized immutable training operation.',
  ),
  internalAction(
    'content-learning.evaluate',
    'Evaluate Content Learning',
    'Execute one stored authorized immutable evaluation operation.',
  ),
  internalAction(
    'content-learning.retention',
    'Retain Content Learning Evidence',
    'Invalidate and remove expired scoped learning evidence.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.posts.discover',
    'Discover Analytics Posts',
    'Discovers bounded tenant posts requiring analytics collection.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.facebook.collect',
    'Collect Facebook Analytics',
    'Collects and persists analytics for one Facebook post.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.social.collect',
    'Collect Social Analytics',
    'Collects and persists analytics for one supported social post.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.threads.collect',
    'Collect Threads Analytics',
    'Collects and persists analytics for one Threads post.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.twitter.collect',
    'Collect X Analytics',
    'Collects and persists analytics for one X post.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.youtube.collect',
    'Collect YouTube Analytics',
    'Collects and persists analytics for one YouTube post.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.collection.finalize',
    'Finalize Analytics Collection',
    'Finalizes one bounded provider analytics collection workflow.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.generic.resolve-window',
    'Resolve Analytics Window',
    'Resolves and validates one generic analytics collection window.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.generic.discover',
    'Discover Generic Analytics Items',
    'Discovers bounded generic analytics items for child workflows.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.generic.persist',
    'Persist Generic Analytics',
    'Persists analytics for one discovered generic item.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.generic.sync-memory',
    'Sync Analytics Memory',
    'Synchronizes durable brand memory from collected analytics.',
    { isOutbound: false },
  ),
  internalAction(
    'analytics.generic.detect-alerts',
    'Detect Analytics Alerts',
    'Detects and records alerts from collected analytics.',
    { isOutbound: false },
  ),
  internalAction(
    'content.pipeline.generate-image',
    'Generate Pipeline Image',
    'Generates and persists one image for a content workflow.',
  ),
  internalAction(
    'content.pipeline.generate-music',
    'Generate Pipeline Music',
    'Generates and persists one music asset for a content workflow.',
  ),
  internalAction(
    'content.pipeline.generate-speech',
    'Generate Pipeline Speech',
    'Generates and persists one speech asset for a content workflow.',
  ),
  internalAction(
    'content.pipeline.generate-video',
    'Generate Pipeline Video',
    'Generates and persists one video for a content workflow.',
  ),
  internalAction(
    'content.pipeline.publish',
    'Publish Content Pipeline Output',
    'Publishes the selected generated assets for one persona.',
  ),
  internalAction(
    'content.pipeline.resolve-context',
    'Resolve Content Pipeline Context',
    'Resolves one persona and its immutable brand references.',
  ),
  internalAction(
    'article.review',
    'Review Article',
    'Reviews one tenant article with the configured rubric.',
    { authorization: 'user' },
  ),
  internalAction(
    'article.generation.finalize',
    'Finalize Article Generation',
    'Finalizes one article generation workflow and its selected drafts.',
    { authorization: 'user' },
  ),
  internalAction(
    'article.generation.generate-drafts',
    'Generate Article Drafts',
    'Generates candidate article drafts from prepared tenant context.',
    { authorization: 'user', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'article.header-prompt.generate',
    'Generate Article Header Prompt',
    'Generates one header-image prompt from prepared article context.',
    { authorization: 'user', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'article.header-prompt.load',
    'Load Article Header Prompt Context',
    'Loads tenant-scoped article context for header-prompt generation.',
    { authorization: 'user' },
  ),
  internalAction(
    'article.header-prompt.persist',
    'Persist Article Header Prompt',
    'Persists one generated header-image prompt on its tenant article.',
    { authorization: 'user' },
  ),
  internalAction(
    'article.generation.invalidate-cache',
    'Invalidate Article Cache',
    'Invalidates cached article views after generation completes.',
    { authorization: 'user' },
  ),
  internalAction(
    'article.generation.load-context',
    'Load Article Generation Context',
    'Loads tenant-scoped context for one article generation workflow.',
    { authorization: 'user' },
  ),
  internalAction(
    'article.generation.persist-draft',
    'Persist Article Generation Draft',
    'Persists one reviewed and revised article draft.',
  ),
  internalAction(
    'article.generation.review-draft',
    'Review Article Draft',
    'Reviews one generated article draft against the prepared rubric.',
    { authorization: 'user', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'article.generation.revise-draft',
    'Revise Article Draft',
    'Revises one article draft from its structured review feedback.',
    { authorization: 'user', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'article.review.load-context',
    'Load Article Review Context',
    'Loads the tenant-scoped article and rubric for one review workflow.',
    { authorization: 'user' },
  ),
  internalAction(
    'campaign.reply.discover-targets',
    'Discover Campaign Reply Targets',
    'Discovers the bounded pending targets for one reply campaign run.',
  ),
  internalAction(
    'campaign.reply.claim',
    'Claim Campaign Reply Target',
    'Claims one campaign reply target for workflow execution.',
  ),
  internalAction(
    'campaign.reply.load-context',
    'Load Campaign Reply Context',
    'Loads the scoped context required to generate one campaign reply.',
  ),
  internalAction(
    'campaign.reply.generate',
    'Generate Campaign Reply',
    'Generates one campaign reply from the claimed target context.',
  ),
  internalAction(
    'campaign.reply.reserve',
    'Reserve Campaign Reply Slot',
    'Reserves rate-limit capacity for one campaign reply.',
  ),
  internalAction(
    'campaign.reply.send',
    'Send Campaign Reply',
    'Sends one reserved campaign reply through its connected account.',
  ),
  internalAction(
    'campaign.reply.finalize',
    'Finalize Campaign Reply',
    'Finalizes one campaign reply target and its campaign counters.',
  ),
  internalAction(
    'campaign.dm.discover-targets',
    'Discover Campaign DM Targets',
    'Discovers the bounded pending targets for one direct-message campaign run.',
  ),
  internalAction(
    'campaign.dm.claim',
    'Claim Campaign DM Target',
    'Claims one campaign direct-message target for workflow execution.',
  ),
  internalAction(
    'campaign.dm.resolve-context',
    'Resolve Campaign DM Context',
    'Resolves the scoped account and recipient context for one campaign direct message.',
  ),
  internalAction(
    'campaign.dm.generate',
    'Generate Campaign DM',
    'Generates one campaign direct message from the claimed target context.',
  ),
  internalAction(
    'campaign.dm.reserve',
    'Reserve Campaign DM Slot',
    'Reserves rate-limit capacity for one campaign direct message.',
  ),
  internalAction(
    'campaign.dm.send',
    'Send Campaign DM',
    'Sends one reserved campaign direct message through its connected account.',
  ),
  internalAction(
    'campaign.dm.finalize',
    'Finalize Campaign DM',
    'Finalizes one campaign direct-message target and its campaign counters.',
  ),
  internalAction(
    'campaign.dispatch.discover',
    'Discover Active Campaigns',
    'Discovers the bounded active campaigns for one tenant dispatch run.',
  ),
  internalAction(
    'campaign.dispatch.finalize',
    'Finalize Campaign Dispatch',
    'Finalizes one tenant campaign dispatch after all child workflows settle.',
  ),
  internalAction(
    'campaign.reply.preview.validate',
    'Validate Campaign Reply Preview',
    'Validates one campaign reply preview request and its tenant context.',
  ),
  internalAction(
    'campaign.reply.preview.generate',
    'Generate Campaign Reply Preview',
    'Generates one campaign reply preview from validated context.',
  ),
  internalAction(
    'clipper.analysis.detect-highlights',
    'Detect Clip Highlights',
    'Detects and scores clip highlights in one transcript.',
  ),
  internalAction(
    'clipper.analysis.extract-reference-frames',
    'Extract Clip Reference Frames',
    'Extracts bounded reference frames for clip highlights.',
  ),
  internalAction(
    'clipper.analysis.fail',
    'Fail Clip Analysis',
    'Persists one failed clip analysis.',
  ),
  internalAction(
    'clipper.generation.generate-one',
    'Generate One Clip',
    'Creates and dispatches exactly one clip result.',
  ),
  internalAction(
    'clipper.generation.plan',
    'Plan Clip Generation',
    'Validates detected highlights and plans immutable child clipper-generation inputs.',
  ),
  internalAction(
    'clipper.factory.fail',
    'Fail Clip Factory',
    'Projects a terminal clipper-factory workflow failure onto its source project.',
  ),
  internalAction(
    'clipper.generation.finalize-child',
    'Finalize Clip Factory Child',
    'Reconciles project progress after one clipper-generation child succeeds or fails.',
  ),
  internalAction(
    'clipper.handoff.create-editor',
    'Create Clip Editor Handoff',
    'Creates one editor project from a ready clip.',
  ),
  internalAction(
    'clipper.handoff.link-library',
    'Link Clip to Library',
    'Links one completed clip to its canonical Library asset.',
  ),
  internalAction(
    'clipper.handoff.prepare-publish',
    'Prepare Clip Publish Handoff',
    'Builds one user-confirmed publish handoff for a ready clip.',
  ),
  internalAction(
    'clipper.continuity.begin',
    'Begin Clip Continuity QA',
    'Claims one queued clip project continuity run.',
  ),
  internalAction(
    'clipper.continuity.fail',
    'Fail Clip Continuity QA',
    'Projects a failed queued continuity workflow onto its clip project.',
  ),
  internalAction(
    'clipper.continuity.persist-report',
    'Persist Clip Continuity Report',
    'Persists one aggregate continuity report and its workflow provenance.',
  ),
  internalAction(
    'clipper.analysis.persist',
    'Persist Clip Analysis',
    'Persists one completed clip analysis.',
  ),
  internalAction(
    'clipper.analysis.prepare-source',
    'Prepare Clip Analysis Source',
    'Prepares one clipper-analysis source for transcription.',
  ),
  internalAction(
    'clipper.analysis.transcribe',
    'Transcribe Clip Analysis Source',
    'Transcribes one prepared clipper-analysis source.',
  ),
  internalAction(
    'content.turbo.plan',
    'Plan Content Batch',
    'Builds the bounded child inputs for one content batch.',
  ),
  internalAction(
    'content.turbo.item.prepare',
    'Prepare Content Batch Item',
    'Projects one batch item into the exact input of a fixed skill workflow.',
  ),
  internalAction(
    'content.turbo.rank',
    'Rank Content Batch',
    'Ranks the completed items in one content batch.',
  ),
  internalAction(
    'content.optimization.summary.load',
    'Load Optimization Summary',
    'Loads the tenant-scoped summary for one optimization run.',
  ),
  internalAction(
    'content.optimization.cycle.run',
    'Run Optimization Cycle',
    'Runs one bounded content optimization cycle.',
  ),
  internalAction(
    'content.optimization.analysis.derive',
    'Derive Optimization Analysis',
    'Derives optimization analysis from scoped performance data.',
  ),
  internalAction(
    'content.optimization.prompt.load-context',
    'Load Optimization Prompt Context',
    'Loads the scoped content context required for prompt optimization.',
  ),
  internalAction(
    'content.optimization.prompt.optimize',
    'Optimize Content Prompt',
    'Produces one optimized content prompt from approved context.',
  ),
  internalAction(
    'content.optimization.recommendations.derive',
    'Derive Optimization Recommendations',
    'Derives recommendations from one content optimization analysis.',
  ),
  internalAction(
    'content.optimization.suggestions.generate',
    'Generate Optimization Suggestions',
    'Generates bounded suggestions for one content optimization run.',
  ),
  internalAction(
    'content.optimization.suggestion.apply',
    'Apply Optimization Suggestion',
    'Applies one approved content optimization suggestion.',
  ),
  internalAction(
    'content.optimization.winner.requeue',
    'Requeue Optimization Winner',
    'Requeues the winning content variant for its next workflow.',
  ),
  internalAction(
    'content.optimization.ab-test.execution.plan',
    'Plan Optimization A/B Test',
    'Plans the bounded arms for one optimization A/B test.',
  ),
  internalAction(
    'content.optimization.ab-test.arm.create',
    'Create Optimization A/B Arm',
    'Creates one arm for an optimization A/B test.',
  ),
  internalAction(
    'content.optimization.ab-test.execution.finalize',
    'Finalize Optimization A/B Test',
    'Finalizes the creation of one optimization A/B test.',
  ),
  internalAction(
    'content.optimization.ab-test.resolution.plan',
    'Plan A/B Test Resolution',
    'Plans outcome collection for one optimization A/B test.',
  ),
  internalAction(
    'content.optimization.ab-test.outcome.persist',
    'Persist A/B Test Outcome',
    'Persists one outcome for an optimization A/B test.',
  ),
  internalAction(
    'content.optimization.ab-test.resolution.finalize',
    'Finalize A/B Test Resolution',
    'Finalizes the resolved outcome of one optimization A/B test.',
  ),
  internalAction(
    'content.optimization.ab-test.validated.load',
    'Load Validated A/B Test',
    'Loads one validated optimization A/B test for resolution.',
  ),
  internalAction(
    'patterns.extraction.load',
    'Load Pattern Extraction Context',
    'Loads one organization-scoped pattern extraction context.',
  ),
  internalAction(
    'patterns.extraction.scan-ads',
    'Scan Ad Patterns',
    'Scans tenant-scoped ads for anonymous pattern signals.',
  ),
  internalAction(
    'patterns.extraction.scan-content',
    'Scan Content Patterns',
    'Scans tenant-scoped content for anonymous pattern signals.',
  ),
  internalAction(
    'patterns.extraction.build',
    'Build Pattern Candidates',
    'Builds anonymous pattern candidates from one tenant scan.',
  ),
  internalAction(
    'patterns.extraction.persist-candidate',
    'Persist Pattern Candidate',
    'Persists one anonymous candidate and promotes cross-tenant patterns at the privacy threshold.',
  ),
  internalAction(
    'patterns.extraction.save-checkpoints',
    'Save Pattern Extraction Checkpoints',
    'Saves tenant-scoped checkpoints after pattern extraction.',
  ),
  internalAction(
    'content-intelligence.generate',
    'Generate Content Intelligence Item',
    'Generates one platform-aware content item from prepared context.',
    { authorization: 'user', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'content-intelligence.generate-freeform',
    'Generate Freeform Content Intelligence',
    'Generates one freeform content result from prepared tenant context.',
    { authorization: 'user', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'content-intelligence.generate-linkedin-pattern',
    'Generate LinkedIn Content Pattern',
    'Generates one LinkedIn content variation from a selected intelligence pattern.',
  ),
  internalAction(
    'content-intelligence.load-context',
    'Load Content Intelligence Context',
    'Loads the tenant-scoped context for one content generation workflow.',
    { authorization: 'user' },
  ),
  internalAction(
    'content-intelligence.load-patterns',
    'Load Content Intelligence Patterns',
    'Loads relevant reusable content patterns for one generation workflow.',
    { authorization: 'user' },
  ),
  internalAction(
    'content-intelligence.plan',
    'Plan Content Intelligence Generation',
    'Builds bounded platform generation items from prepared context.',
    { authorization: 'user' },
  ),
  internalAction(
    'content-intelligence.track-pattern',
    'Track Content Intelligence Pattern',
    'Records anonymous pattern usage for one generated content item.',
    { authorization: 'user' },
  ),
  internalAction(
    'content-intelligence.finalize',
    'Finalize Content Intelligence Generation',
    'Finalizes one content intelligence workflow and its generated outputs.',
    { authorization: 'user' },
  ),
  internalAction(
    'evergreen-release-expansion',
    'Evergreen Release Expansion',
    'Materializes the next bounded evergreen release.',
  ),
  internalAction(
    'long-form.persist-output',
    'Persist Long-form Output',
    'Persists exactly one selected long-form output.',
    { authorization: 'public', visibility: 'public' },
  ),
  internalAction(
    'long-form.transform-text',
    'Transform Long-form Text',
    'Transforms a transcript into one validated long-form document.',
    {
      authorization: 'public',
      credits: { mode: 'dynamic' },
      visibility: 'public',
    },
  ),
  internalAction(
    'newsletter.generate-draft',
    'Generate Newsletter Draft',
    'Generates and persists one tenant newsletter draft.',
    { authorization: 'user', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'newsletter.generate-topics',
    'Generate Newsletter Topics',
    'Generates tenant-scoped newsletter topic proposals.',
    { authorization: 'user', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'newsletter.load-draft-context',
    'Load Newsletter Draft Context',
    'Loads the tenant-scoped context required to generate one newsletter draft.',
    { authorization: 'user' },
  ),
  internalAction(
    'newsletter.load-topic-context',
    'Load Newsletter Topic Context',
    'Loads the tenant-scoped context required to generate newsletter topics.',
    { authorization: 'user' },
  ),
  internalAction(
    'newsletter.persist-draft',
    'Persist Newsletter Draft',
    'Persists one generated newsletter draft with workflow provenance.',
    { authorization: 'user' },
  ),
  internalAction(
    'reply-bot.organization.discover-bots',
    'Discover Organization Reply Bots',
    'Discovers enabled reply bots for one organization workflow.',
  ),
  internalAction(
    'reply-bot.organization.finalize',
    'Finalize Organization Reply Bots',
    'Finalizes one organization-level reply-bot workflow.',
  ),
  internalAction(
    'reply-bot.bot.fetch-candidates',
    'Fetch Reply Bot Candidates',
    'Fetches bounded candidate content for one reply bot.',
  ),
  internalAction(
    'reply-bot.bot.finalize',
    'Finalize Reply Bot',
    'Finalizes one bot-level candidate processing workflow.',
  ),
  internalAction(
    'reply-bot.content.claim',
    'Claim Reply Bot Content',
    'Claims one candidate content item for reply-bot processing.',
  ),
  internalAction(
    'reply-bot.content.generate-reply',
    'Generate Reply Bot Reply',
    'Generates one reply for a claimed content item.',
  ),
  internalAction(
    'reply-bot.content.generate-dm',
    'Generate Reply Bot DM',
    'Generates an optional direct message for a claimed content item.',
  ),
  internalAction(
    'reply-bot.content.send-reply',
    'Send Reply Bot Reply',
    'Sends one generated reply through its scoped connected account.',
  ),
  internalAction(
    'reply-bot.content.finalize',
    'Finalize Reply Bot Content',
    'Finalizes one processed reply-bot content item.',
  ),
  internalAction(
    'reply-bot.dm.send',
    'Send Reply Bot DM',
    'Sends one scheduled reply-bot direct message.',
  ),
  internalAction(
    'reply-bot.dm.finalize',
    'Finalize Reply Bot DM',
    'Finalizes one reply-bot direct-message workflow.',
  ),
  internalAction(
    'reply-bot.test.load',
    'Load Reply Bot Test',
    'Loads scoped configuration for one reply-bot generation test.',
  ),
  internalAction(
    'reply-bot.test.finalize',
    'Finalize Reply Bot Test',
    'Returns the validated output of one reply-bot generation test.',
  ),
  internalAction(
    'author-reply.resolve-intent',
    'Resolve Author Reply Intent',
    'Resolves and validates the requested author-reply operation.',
  ),
  internalAction(
    'author-reply.resolve-credential',
    'Resolve Author Reply Credential',
    'Resolves the scoped connected account for an author reply.',
  ),
  internalAction(
    'author-reply.generate-draft',
    'Generate Author Reply Draft',
    'Generates one author reply from the resolved intent and context.',
  ),
  internalAction(
    'author-reply.finalize-draft',
    'Finalize Author Reply Draft',
    'Returns the validated typed result for an author-reply draft.',
  ),
  internalAction(
    'author-reply.send',
    'Send Author Reply',
    'Sends one author reply through its connected account.',
  ),
  internalAction(
    'author-reply.finalize-send',
    'Finalize Author Reply Send',
    'Records the closed loop for one sent author reply.',
  ),
  internalAction(
    'reply.inbound.prepare',
    'Prepare Inbound Reply',
    'Validates and prepares one inbound reply event for child processing.',
  ),
  internalAction(
    'reply.inbound.finalize',
    'Finalize Inbound Reply',
    'Finalizes one inbound reply workflow after its child action settles.',
  ),
  internalAction(
    'reply.post-watch.fetch',
    'Fetch Watched Post Replies',
    'Fetches bounded inbound replies for one watched social post.',
  ),
  internalAction(
    'reply.post-watch.finalize',
    'Finalize Watched Post Run',
    'Finalizes one watched-post workflow after its inbound children settle.',
  ),
  internalAction(
    'social.timeline.native-action.execute',
    'Execute Following Native Action',
    'Reserves and confirms one tenant-scoped native Following action.',
    { authorization: 'user' },
  ),
  internalAction(
    'social.inbox.outbound.reserve',
    'Reserve Social Inbox Outbound',
    'Validates and reserves one social inbox outbound operation.',
  ),
  internalAction(
    'social.inbox.outbound.provider',
    'Send Social Inbox Outbound',
    'Sends one reserved social inbox reply or direct message.',
  ),
  internalAction(
    'social.inbox.outbound.finalize',
    'Finalize Social Inbox Outbound',
    'Finalizes conversation state after one social inbox outbound operation.',
  ),
  internalAction(
    'social.inbox.sync.validate',
    'Validate Social Inbox Sync',
    'Validates one tenant-scoped social inbox synchronization request.',
  ),
  internalAction(
    'social.inbox.sync.youtube-comments',
    'Sync YouTube Comments',
    'Ingests tenant-scoped YouTube comments into the social inbox.',
  ),
  internalAction(
    'social.inbox.sync.facebook-inbox',
    'Sync Facebook Inbox',
    'Ingests tenant-scoped Facebook Page comments and Messenger messages into the social inbox.',
  ),
  internalAction(
    'social.inbox.sync.instagram-comments',
    'Sync Instagram Comments',
    'Ingests tenant-scoped Instagram comments into the social inbox.',
  ),
  internalAction(
    'social.inbox.sync.instagram-dms',
    'Sync Instagram DMs',
    'Ingests tenant-scoped Instagram direct messages into the social inbox.',
  ),
  internalAction(
    'social.inbox.sync.x-comments',
    'Sync X Comments',
    'Ingests tenant-scoped X replies into the social inbox.',
  ),
  internalAction(
    'social.inbox.sync.x-dms',
    'Sync X DMs',
    'Ingests tenant-scoped X direct messages into the social inbox.',
  ),
  internalAction(
    'social.inbox.sync.linkedin-comments',
    'Sync LinkedIn Comments',
    'Ingests tenant-scoped LinkedIn comments into the social inbox.',
  ),
  internalAction(
    'social.inbox.sync.linkedin-dms',
    'Sync LinkedIn DMs',
    'Ingests tenant-scoped LinkedIn direct messages into the social inbox.',
  ),
  internalAction(
    'social.inbox.sync.threads-replies',
    'Sync Threads Replies',
    'Ingests tenant-scoped Threads replies into the social inbox.',
  ),
  internalAction(
    'scheduled-post.claim',
    'Claim Scheduled Post',
    'Claims the immutable approval and validates the scheduled post scope.',
  ),
  internalAction(
    'scheduled-post.deliver',
    'Deliver Scheduled Post',
    'Publishes one claimed post through its connected brand account.',
  ),
  internalAction(
    'scheduled-post.fail',
    'Fail Scheduled Post',
    'Projects a terminal pre-delivery workflow failure onto one post.',
  ),
  internalAction(
    'scheduled-post.finalize',
    'Finalize Scheduled Post',
    'Finalizes approval, activity, and recurrence state after delivery.',
  ),
  internalAction(
    'social.reply-campaign.load',
    'Load Social Reply Campaign',
    'Loads and validates one social reply campaign tick.',
  ),
  internalAction(
    'social.reply-campaign.reclaim',
    'Reclaim Social Reply Campaign Recipient',
    'Reclaims stale in-progress recipients for one social reply campaign.',
  ),
  internalAction(
    'social.reply-campaign.throttle',
    'Throttle Social Reply Campaign',
    'Evaluates the durable pacing window for one social reply campaign.',
  ),
  internalAction(
    'social.reply-campaign.claim',
    'Claim Social Reply Campaign Recipient',
    'Claims one pending recipient for a social reply campaign tick.',
  ),
  internalAction(
    'social.reply-campaign.prepare',
    'Prepare Social Reply Campaign Message',
    'Prepares one claimed social reply campaign message for delivery.',
  ),
  internalAction(
    'social.reply-campaign.finalize',
    'Finalize Social Reply Campaign Tick',
    'Finalizes one social reply campaign recipient and campaign state.',
  ),
  internalAction(
    'twitter.pipeline.search-recent',
    'Search Recent X Posts',
    'Searches recent X posts through a scoped connected account.',
  ),
  internalAction(
    'twitter.pipeline.draft.build-prompt',
    'Build X Draft Prompt',
    'Builds the strategy prompt for X opportunity drafts.',
  ),
  internalAction(
    'twitter.pipeline.draft.generate',
    'Generate X Drafts',
    'Generates candidate X opportunity drafts.',
  ),
  internalAction(
    'twitter.pipeline.draft.parse',
    'Parse X Drafts',
    'Parses and validates generated X opportunity drafts.',
  ),
  internalAction(
    'twitter.pipeline.publish.resolve-credential',
    'Resolve X Publish Credential',
    'Resolves the scoped connected account for X publication.',
  ),
  internalAction(
    'twitter.pipeline.publish.send',
    'Send X Publication',
    'Publishes one validated X post through its connected account.',
  ),
  internalAction(
    'skill.content-geo-optimizer.execute',
    'Execute Content GEO Optimizer Skill',
    'Executes one workflow-backed content GEO optimization skill operation.',
    { authorization: 'user' },
  ),
  internalAction(
    'skill.content-writing.execute',
    'Execute Content Writing Skill',
    'Executes one workflow-backed content writing skill operation.',
    { authorization: 'user' },
  ),
  internalAction(
    'skill.image-generation.execute',
    'Execute Image Generation Skill',
    'Executes one workflow-backed image generation skill operation.',
    { authorization: 'user' },
  ),
  internalAction(
    'skill.trend-discovery.execute',
    'Execute Trend Discovery Skill',
    'Executes one workflow-backed trend discovery skill operation.',
    { authorization: 'user' },
  ),
  internalAction(
    'skill.trend-remix.execute',
    'Execute Trend Remix Skill',
    'Executes one workflow-backed trend remix skill operation.',
    { authorization: 'user' },
  ),
  internalAction(
    'voice.generate.execute',
    'Generate Voice',
    'Generates and persists one text-to-speech audio ingredient.',
  ),
  internalAction(
    'youtube.clipper.create-session',
    'Create Public Clip Session',
    'Creates or reuses one idempotent public YouTube clip session.',
    { authorization: 'public', visibility: 'public' },
  ),
  internalAction(
    'youtube.clipper.dispatch-preview',
    'Dispatch Public Clip Preview',
    'Dispatches one reserved clip preview render.',
    { authorization: 'public', visibility: 'public' },
  ),
  internalAction(
    'youtube.clipper.read-session',
    'Read Public Clip Session',
    'Reads one public clip session and reconciles its preview state.',
    { authorization: 'public', idempotency: 'none', visibility: 'public' },
  ),
  internalAction(
    'youtube.clipper.release-session',
    'Release Public Clip Session',
    'Compensates a newly created public clip session after downstream workflow failure.',
    { authorization: 'public' },
  ),
  internalAction(
    'youtube.clipper.reserve-preview',
    'Reserve Public Clip Preview',
    'Reserves one clip recommendation for preview rendering.',
    { authorization: 'public', visibility: 'public' },
  ),
  internalAction(
    'youtube.create-source-library-asset',
    'Save YouTube Source to Library',
    'Promotes one trusted temporary YouTube source into a durable Library asset.',
    { authorization: 'user' },
  ),
  internalAction(
    'youtube.extract-audio',
    'Extract YouTube Audio',
    'Downloads one resolved YouTube source and extracts its temporary audio.',
    { authorization: 'public' },
  ),
  internalAction(
    'youtube.plan-source-library-asset',
    'Plan YouTube Source Library Asset',
    'Validates one retained YouTube source and derives its deterministic Library identity.',
    { authorization: 'user' },
  ),
  internalAction(
    'youtube.transcribe-audio',
    'Transcribe YouTube Audio',
    'Transcribes one temporary YouTube audio artifact.',
    { authorization: 'public', credits: { mode: 'dynamic' } },
  ),
  internalAction(
    'youtube.resolve-source',
    'Resolve YouTube Source',
    'Validates and resolves one public YouTube source.',
    { authorization: 'public', visibility: 'public' },
  ),
  internalAction(
    'email-digest.prepare',
    'Prepare Email Digest',
    'Loads and summarizes the scoped content for one email digest.',
  ),
  internalAction(
    'email-digest.discover-recipients',
    'Discover Email Digest Recipients',
    'Discovers the bounded recipients for one prepared email digest.',
  ),
  internalAction(
    'email-digest.render',
    'Render Email Digest',
    'Renders one prepared email digest for delivery.',
  ),
  internalAction(
    'email-digest.deliver-recipient',
    'Deliver Email Digest Recipient',
    'Delivers one rendered digest to one recipient.',
  ),
  internalAction(
    'email-digest.finalize',
    'Finalize Email Digest',
    'Finalizes one email digest after all recipient workflows settle.',
  ),
  internalAction(
    'agent-campaign.memory.load-winners',
    'Load Agent Campaign Winners',
    'Loads bounded winning campaign evidence for memory extraction.',
  ),
  internalAction(
    'agent-campaign.memory.persist',
    'Persist Agent Campaign Memory',
    'Persists extracted campaign memory for one tenant campaign.',
  ),
  internalAction(
    'agent-campaign.orchestration.discover-due',
    'Discover Due Agent Campaigns',
    'Discovers bounded campaign orchestrations due for execution.',
  ),
  internalAction(
    'agent-campaign.orchestration.load-context',
    'Load Agent Campaign Context',
    'Loads tenant-scoped context for one campaign orchestration.',
  ),
  internalAction(
    'agent-campaign.orchestration.plan',
    'Plan Agent Campaign Runs',
    'Builds bounded run dispatches for one campaign orchestration.',
  ),
  internalAction(
    'agent-campaign.orchestration.dispatch-run',
    'Dispatch Agent Campaign Run',
    'Dispatches one planned campaign agent run.',
  ),
  internalAction(
    'agent-campaign.orchestration.summarize',
    'Summarize Agent Campaign Runs',
    'Summarizes completed run outcomes for one campaign orchestration.',
  ),
  internalAction(
    'agent-campaign.orchestration.capture-memory',
    'Capture Agent Campaign Memory',
    'Builds memory extraction inputs from one campaign orchestration.',
  ),
  internalAction(
    'agent-campaign.orchestration.annotate-run',
    'Annotate Agent Campaign Run',
    'Annotates one campaign run with orchestration provenance.',
  ),
  internalAction(
    'agent-campaign.orchestration.finalize',
    'Finalize Agent Campaign Orchestration',
    'Finalizes one campaign orchestration cycle.',
  ),
  internalAction(
    'agent-campaign.triggers.discover-due',
    'Discover Due Agent Campaign Triggers',
    'Discovers bounded campaign triggers due for evaluation.',
  ),
  internalAction(
    'agent-campaign.triggers.load-context',
    'Load Agent Campaign Trigger Context',
    'Loads tenant-scoped context for one campaign trigger evaluation.',
  ),
  internalAction(
    'agent-campaign.triggers.plan-recommendations',
    'Plan Agent Campaign Recommendations',
    'Builds bounded recommendations from one trigger evaluation.',
  ),
  internalAction(
    'agent-campaign.triggers.persist-recommendation',
    'Persist Agent Campaign Recommendation',
    'Persists one campaign trigger recommendation.',
  ),
  internalAction(
    'agent-campaign.triggers.plan-groups',
    'Plan Agent Campaign Trigger Groups',
    'Builds bounded trigger dispatch groups.',
  ),
  internalAction(
    'agent-campaign.triggers.plan-dispatches',
    'Plan Agent Campaign Trigger Dispatches',
    'Builds bounded run dispatches for one trigger group.',
  ),
  internalAction(
    'agent-campaign.triggers.dispatch-run',
    'Dispatch Agent Campaign Trigger Run',
    'Dispatches one planned trigger agent run.',
  ),
  internalAction(
    'agent-campaign.triggers.annotate-run',
    'Annotate Agent Campaign Trigger Run',
    'Annotates one trigger run with workflow provenance.',
  ),
  internalAction(
    'agent-campaign.triggers.finalize-group',
    'Finalize Agent Campaign Trigger Group',
    'Finalizes one trigger dispatch group.',
  ),
  internalAction(
    'agent-campaign.triggers.finalize',
    'Finalize Agent Campaign Trigger Evaluation',
    'Finalizes one campaign trigger evaluation.',
  ),
  internalAction(
    'turbo.run.mark-queued',
    'Mark Batch Generation Queued',
    'Claims one batch generation request for workflow execution.',
  ),
  internalAction(
    'turbo.run.process',
    'Process Batch Generation',
    'Generates one claimed batch through the shared generation service.',
  ),
  internalAction(
    'turbo.run.settle',
    'Settle Batch Generation',
    'Finalizes credits and durable state for one batch generation run.',
  ),
  internalAction(
    'turbo-project.idea.dispatch-item',
    'Dispatch Batch Project Idea',
    'Reserves one accepted quote line and starts generation of one batch idea.',
  ),
  internalAction(
    'turbo-project.idea.fail-item',
    'Fail Batch Project Idea',
    'Fails one batch idea whose generation could not start and releases its hold.',
  ),
  internalAction(
    'insight.load-generation-context',
    'Load Insight Generation Context',
    'Loads the tenant context required to generate insights.',
  ),
  internalAction(
    'insight.generate-drafts',
    'Generate Insight Drafts',
    'Generates structured insight drafts from loaded tenant context.',
  ),
  internalAction(
    'insight.persist-generated',
    'Persist Generated Insights',
    'Persists one bounded set of generated tenant insights.',
  ),
  ...SOCIAL_COLLECTION_ACTIONS.map(([id, label, description]) =>
    internalAction(id, label, description),
  ),
  internalAction(
    'knowledge.source.discover-backfill',
    'Discover Knowledge Source Backfill',
    'Discovers bounded knowledge sources that require ingestion.',
  ),
  internalAction(
    'knowledge.source.load',
    'Load Knowledge Source',
    'Loads one tenant-scoped knowledge source for ingestion.',
  ),
  internalAction(
    'knowledge.source.mark-processing',
    'Mark Knowledge Source Processing',
    'Claims one knowledge source for ingestion.',
  ),
  internalAction(
    'knowledge.source.extract',
    'Extract Knowledge Source',
    'Extracts canonical text from one claimed knowledge source.',
  ),
  internalAction(
    'knowledge.source.chunk',
    'Chunk Knowledge Source',
    'Creates bounded searchable chunks from extracted source text.',
  ),
  internalAction(
    'knowledge.source.replace-chunks',
    'Replace Knowledge Source Chunks',
    'Atomically replaces stored chunks for one knowledge source.',
  ),
  internalAction(
    'knowledge.source.finalize',
    'Finalize Knowledge Source',
    'Finalizes one knowledge-source ingestion workflow.',
  ),
  internalAction(
    'breakout.response.execute',
    'Execute Breakout Response',
    'Runs one detected own-account breakout response through pricing, reservation and generation under its pinned initiating actor.',
  ),
  internalAction(
    'email-product-signals.generations',
    'Queue long generation updates',
    'Queue long generation updates through a hidden system workflow.',
  ),
  internalAction(
    'email-product-signals.conversions',
    'Attribute confirmed email outcomes',
    'Attribute confirmed email outcomes through a hidden system workflow.',
  ),
  internalAction(
    'email-product-signals.receipts',
    'Queue credit purchase receipts',
    'Queue credit purchase receipts through a hidden system workflow.',
  ),
  internalAction(
    'lifecycle-email.sweep.discover',
    'Discover lifecycle email work',
    'Discover lifecycle email work through a hidden system workflow.',
  ),
  internalAction(
    'lifecycle-email.organization.recover',
    'Recover lifecycle email scheduling',
    'Recover lifecycle email scheduling through a hidden system workflow.',
  ),
  internalAction(
    'lifecycle-email.organization.recap',
    'Queue eligible content recaps',
    'Queue eligible content recaps through a hidden system workflow.',
  ),
  internalAction(
    'lifecycle-email.organization.credits',
    'Queue credit balance alerts',
    'Queue credit balance alerts through a hidden system workflow.',
  ),
  internalAction(
    'lifecycle-email.load-delivery',
    'Load Lifecycle Email Delivery',
    'Loads one scheduled lifecycle-email delivery and its tenant context.',
  ),
  internalAction(
    'lifecycle-email.check-eligibility',
    'Check Lifecycle Email Eligibility',
    'Evaluates whether one lifecycle-email delivery remains eligible.',
  ),
  internalAction(
    'lifecycle-email.render',
    'Render Lifecycle Email',
    'Renders one eligible lifecycle email.',
  ),
  internalAction(
    'lifecycle-email.deliver',
    'Deliver Lifecycle Email',
    'Delivers one rendered lifecycle email.',
  ),
  internalAction(
    'lifecycle-email.finalize',
    'Finalize Lifecycle Email',
    'Finalizes one lifecycle-email delivery workflow.',
  ),
  internalAction(
    'lifecycle-email.scheduling.plan',
    'Plan Lifecycle Email Scheduling',
    'Plans the bounded delivery transitions for one lifecycle event.',
  ),
  internalAction(
    'lifecycle-email.scheduling.persist-delivery',
    'Persist Lifecycle Email Delivery',
    'Persists one planned lifecycle-email delivery idempotently.',
  ),
  internalAction(
    'lifecycle-email.scheduling.enqueue-delivery',
    'Enqueue Lifecycle Email Delivery',
    'Enqueues one persisted lifecycle-email delivery workflow.',
  ),
  internalAction(
    'lifecycle-email.scheduling.cancel-checkout',
    'Cancel Lifecycle Checkout Emails',
    'Cancels pending checkout lifecycle emails after conversion.',
  ),
  internalAction(
    'lifecycle-email.scheduling.finalize',
    'Finalize Lifecycle Email Scheduling',
    'Finalizes one lifecycle-email scheduling workflow.',
  ),
  internalAction(
    'signup.prefill.prepare',
    'Prepare Signup Prefill',
    'Loads and validates one signup-prefill request.',
  ),
  internalAction(
    'signup.prefill.scrape',
    'Scrape Signup Prefill Source',
    'Scrapes bounded public context for one signup prefill.',
  ),
  internalAction(
    'signup.prefill.analyze',
    'Analyze Signup Prefill',
    'Analyzes scraped signup context into structured defaults.',
  ),
  internalAction(
    'signup.prefill.apply-defaults',
    'Apply Signup Prefill Defaults',
    'Applies deterministic defaults to one analyzed signup prefill.',
  ),
  internalAction(
    'signup.prefill.apply-prompt',
    'Apply Signup Prefill Prompt',
    'Persists the generated onboarding prompt for one signup prefill.',
  ),
  internalAction(
    'signup.prefill.seed-harness',
    'Seed Signup Prefill Harness',
    'Seeds the evaluation harness for one signup prefill.',
  ),
  internalAction(
    'signup.prefill.finalize',
    'Finalize Signup Prefill',
    'Finalizes one successfully generated signup prefill.',
  ),
  internalAction(
    'signup.prefill.fail',
    'Fail Signup Prefill',
    'Projects one terminal signup-prefill workflow failure.',
  ),
  internalAction(
    'telegram.distribution.claim',
    'Claim Telegram Distribution',
    'Claims one Telegram distribution request for workflow execution.',
  ),
  internalAction(
    'telegram.distribution.resolve-credential',
    'Resolve Telegram Credential',
    'Resolves the scoped credential for one Telegram distribution.',
  ),
  internalAction(
    'telegram.distribution.send',
    'Send Telegram Distribution',
    'Sends one claimed Telegram distribution through its resolved credential.',
  ),
  internalAction(
    'telegram.distribution.finalize',
    'Finalize Telegram Distribution',
    'Finalizes one Telegram distribution workflow.',
  ),
  internalAction(
    'workspace.task.route',
    'Route Workspace Task',
    'Routes one workspace task to its explicit execution child workflow.',
  ),
  internalAction(
    'workspace.task.finalize',
    'Finalize Workspace Task',
    'Finalizes one workspace task after its child workflow settles.',
  ),
  internalAction(
    'workspace.task.agent.decompose',
    'Decompose Workspace Agent Task',
    'Decomposes one workspace task into bounded agent subtasks.',
  ),
  internalAction(
    'workspace.task.agent.plan-executions',
    'Plan Workspace Agent Executions',
    'Plans one bounded set of child agent workflow executions for a workspace task.',
  ),
  internalAction(
    'workspace.task.agent.enqueue-execution',
    'Enqueue Workspace Agent Execution',
    'Enqueues one agent-turn workflow execution for a workspace task subtask.',
  ),
  internalAction(
    'workspace.task.agent.link-executions',
    'Link Workspace Agent Executions',
    'Links settled child workflow executions to one workspace task.',
  ),
  internalAction(
    'workspace.task.facecam.prepare',
    'Prepare Workspace Facecam Task',
    'Builds one validated facecam request for a workspace task.',
  ),
  internalAction(
    'workspace.task.facecam.record-start',
    'Record Workspace Facecam Start',
    'Records the start of one workspace facecam generation.',
  ),
  internalAction(
    'workspace.task.facecam.generate',
    'Generate Workspace Facecam',
    'Dispatches one workspace facecam generation request.',
  ),
  internalAction(
    'workspace.task.facecam.finalize',
    'Finalize Workspace Facecam',
    'Attaches a continued provider result and records facecam completion atomically.',
  ),
  internalAction(
    'workspace.task.facecam.finalize-failure',
    'Finalize Failed Workspace Facecam',
    'Records one terminal workspace facecam provider failure.',
  ),
  internalAction(
    'workflow.artifact.cleanup',
    'Clean Up Workflow Artifacts',
    'Deletes temporary storage objects owned by one workflow execution.',
  ),
  internalAction(
    'workflow.artifact.promote',
    'Promote Workflow Artifact',
    'Marks one temporary workflow artifact as retained by a durable Library record.',
    { authorization: 'user' },
  ),
  internalAction(
    'workflow.artifact.register',
    'Register Workflow Artifact',
    'Registers one temporary workflow storage object for terminal and TTL cleanup.',
    { authorization: 'public' },
  ),
  internalAction(
    'workflow.for-each',
    'Run Workflow for Each Item',
    'Runs or durably schedules one registered child workflow for each item in a bounded collection.',
  ),
  internalAction(
    'workflow.for-each-dynamic',
    'Run Dynamically Selected Workflows',
    'Runs action-selected, immutable-version child workflows with deterministic parent linkage.',
  ),
  internalAction(
    'workflow.for-each-tenant',
    'Run Workflow for Each Tenant',
    'Runs a registered child workflow in each validated tenant context discovered by a hidden system workflow.',
  ),
  internalAction(
    'workflow.run-child',
    'Run Child Workflow',
    'Runs one registered child workflow with mapped inputs in the current tenant context.',
  ),
  internalAction(
    'workflow.collect-output',
    'Collect Workflow Output',
    'Collects terminal workflow inputs into one structured result.',
    {
      isOutbound: false,
      authorization: 'user',
    },
  ),
];

const definitions = [...ALL_TOOLS.map(toolAction), ...INTERNAL_ACTIONS];
const duplicateIds = definitions
  .map((definition) => definition.id)
  .filter((id, index, ids) => ids.indexOf(id) !== index);

if (duplicateIds.length > 0) {
  throw new Error(
    `Duplicate Genfeed action definitions: ${[...new Set(duplicateIds)].join(', ')}`,
  );
}

const workflowActionsMissingPresentation = definitions.filter(
  (definition) =>
    definition.visibility === 'workflow' &&
    (!definition.workflowCategory || !definition.workflowIcon),
);

if (workflowActionsMissingPresentation.length > 0) {
  throw new Error(
    `Workflow actions missing presentation metadata: ${workflowActionsMissingPresentation
      .map((definition) => definition.id)
      .join(', ')}`,
  );
}

export const ALL_ACTIONS: readonly GenfeedActionDefinition[] = definitions;

const ACTIONS_BY_ID = new Map(
  ALL_ACTIONS.map((definition) => [definition.id, definition]),
);

/** The id of every action the running app can execute. */
export const KNOWN_ACTION_IDS: ReadonlySet<string> = new Set(
  ACTIONS_BY_ID.keys(),
);

export function getActionDefinition(
  actionId: string,
): GenfeedActionDefinition | undefined {
  return ACTIONS_BY_ID.get(actionId);
}

export function createGenfeedActionNode(
  input: CreateGenfeedActionNodeInput,
): GenfeedActionNodeDefinition {
  const action = getActionDefinition(input.actionId);
  if (!action) {
    throw new Error(`Unknown Genfeed action: ${input.actionId}`);
  }
  return {
    data: {
      config: { actionId: action.id, parameters: input.parameters ?? {} },
      inputVariableKeys: input.inputVariableKeys ?? [],
      label: input.label ?? action.label,
    },
    id: input.id,
    position: input.position ?? { x: 0, y: 120 },
    type: 'genfeedAction',
  };
}
