/**
 * Models the platform itself pins to an operation (not a model a user picks).
 *
 * Admin → Automation → Models reads this to show where each model is used by
 * the system, where it is pinned in code and whether it is due an upgrade. The
 * text roles reference `LLM_DEFAULTS` directly so a pin cannot drift from the
 * role it describes. Media pins share keys with their callers. A test checks
 * which identifiers are outside the seeded catalog.
 *
 * `status` and `note` are an audit result, valid on `SYSTEM_MODEL_PINS_CHECKED_ON`
 * and checked against `checkedAgainst`. They do not update themselves: re-check
 * a pin against the provider docs and move the date when you change one.
 */
import { ModelProvider, SystemModelPinStatus } from '../enums/model.enum';
import { LLM_DEFAULTS } from './agent-chat-models.constant';
import { MODEL_KEYS } from './model-keys.constant';

// The transcription ledger identifier is not a selectable catalog entry.
export const TRANSCRIPTION_MODEL_KEY = 'openai/whisper';

export const SYSTEM_MODEL_PINS_CHECKED_ON = '2026-12-04';

/** Lower rank means more urgent, so a model shows its most urgent pin. */
export const SYSTEM_MODEL_PIN_STATUS_RANK: Record<
  SystemModelPinStatus,
  number
> = {
  [SystemModelPinStatus.UPGRADE]: 0,
  [SystemModelPinStatus.REVIEW]: 1,
  [SystemModelPinStatus.UNVERIFIED]: 2,
  [SystemModelPinStatus.CURRENT]: 3,
};

export interface SystemModelPin {
  area: string;
  checkedAgainst: string;
  id: string;
  /** The registry key the operation asks for (version hashes left out). */
  modelKey: string;
  modelLabel: string;
  note: string;
  operation: string;
  /** Source file that holds the pin, without a line number. */
  pinnedIn: string;
  /** Set where the route maps to a registry provider. */
  provider?: ModelProvider;
  /** How the system reaches the model, as the operator reads it. */
  route: string;
  status: SystemModelPinStatus;
  usedBy: string;
}

// The extension sends an unqualified key to the reply image endpoint.
export const EXTENSION_REPLY_IMAGE_MODEL = 'gpt-image-1';

export const SYSTEM_MODEL_PINS: readonly SystemModelPin[] = [
  {
    area: 'Text',
    checkedAgainst: 'DeepSeek API docs, OpenRouter live list',
    id: 'agent-chat',
    modelKey: LLM_DEFAULTS.agentChat,
    modelLabel: 'DeepSeek V4.1 Flash',
    note: 'Newest flash model on the DeepSeek API. The catalog price ($0.15 / $0.60 per 1M) is older than the live one ($0.02 / $0.20), so credits are over-billed against cost.',
    operation: 'Agent chat and volume agents',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.CURRENT,
    usedBy:
      'Default agent turns, volume agent types, thread compression, brand publish judge, BYOK check',
  },
  {
    area: 'Text',
    checkedAgainst: 'Anthropic models overview',
    id: 'background',
    modelKey: LLM_DEFAULTS.background,
    modelLabel: 'Claude Haiku 5.5',
    note: 'Latest Haiku. Anthropic commits to keep it up until at least 7 Oct 2027.',
    operation: 'Background scoring and judging',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.CURRENT,
    usedBy:
      'Quality scorer, pattern analyzer, SEO scorer, scene analysis, conflict judge, task decomposition, reference analysis',
  },
  {
    area: 'Text',
    checkedAgainst: 'Anthropic models overview',
    id: 'creative',
    modelKey: LLM_DEFAULTS.creativeAgent,
    modelLabel: 'Claude Sonnet 5.5',
    note: 'Latest Sonnet. Retirement not before 28 Sep 2027. Opus 5.5 and Fable 5.2 sit above it on price, not as replacements.',
    operation: 'Creative agents and planning',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.CURRENT,
    usedBy:
      'Studio proposals, content planner, insights, brand generation, fact-check, default text model (replies, localization translation)',
  },
  {
    area: 'Text',
    checkedAgainst: 'Google AI Studio models page',
    id: 'writing',
    modelKey: LLM_DEFAULTS.contentWriting,
    modelLabel: 'Gemini 4 Neon',
    note: 'Listed as current by Google. Gemini 4 Carbon is the next tier up at $4 / $20 per 1M against $3 / $15.',
    operation: 'Content writing',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.CURRENT,
    usedBy:
      'Articles, newsletters, post drafts, threads, hooks, captions, scripts, brand remix, AI influencer captions',
  },
  {
    area: 'Text',
    checkedAgainst: 'Google AI Studio models page',
    id: 'storyboard-plan',
    modelKey: LLM_DEFAULTS.productTextFallback,
    modelLabel: 'Gemini 4 Hydrogen',
    note: 'Listed as current by Google. Reasoning is mandatory and counts against max_tokens, so short budgets carry an allowance.',
    operation: 'Storyboard plan drafts and prompt enhancement',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Storyboard plan draft (3 calls), short product text fallback',
  },
  {
    area: 'Text',
    checkedAgainst: 'OpenAI models page',
    id: 'fast-text',
    modelKey: LLM_DEFAULTS.fastText,
    modelLabel: 'GPT-6 Luna',
    note: 'OpenAI still lists Luna as its small flagship. There is no GPT-6.1 or 6.2 Luna.',
    operation: 'Fast text and vision scoring',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.CURRENT,
    usedBy:
      'Workflow LLM nodes, media perception, vision evaluation, newsletters, trend remix, task quality, YouTube long-form',
  },
  {
    area: 'Text',
    checkedAgainst: 'OpenAI models page',
    id: 'highlighted',
    modelKey: LLM_DEFAULTS.highlighted,
    modelLabel: 'GPT-6.1 Terra',
    note: 'Still the current Terra. GPT-6.2 Sol ($2 / $10) is a generation newer but twice the price, so this is a choice, not an overdue upgrade.',
    operation: 'Step-up model',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.REVIEW,
    usedBy: 'Clipper highlight detector, trend remix, picker highlight',
  },
  {
    area: 'Text',
    checkedAgainst: 'xAI docs',
    id: 'grok',
    modelKey: LLM_DEFAULTS.grok,
    modelLabel: 'Grok 4.7',
    note: 'xAI names it its most capable model.',
    operation: 'Trends and X realtime',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'xAI service, trend fetch',
  },
  {
    area: 'Text',
    checkedAgainst: 'xAI docs, OpenRouter live list',
    id: 'grok-fast',
    modelKey: LLM_DEFAULTS.grokFast,
    modelLabel: 'Grok 4.3',
    note: 'Still listed by xAI and the cheapest live Grok ($1.25 / $2.50). Grok 4.1 Fast already lost every OpenRouter endpoint in October, so watch this one.',
    operation: 'High-frequency X drafts',
    pinnedIn: 'packages/contracts/src/constants/agent-chat-models.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.REVIEW,
    usedBy: 'Twitter opportunity pipeline',
  },
  {
    area: 'Embeddings',
    checkedAgainst: 'OpenRouter embeddings list',
    id: 'embeddings',
    modelKey: MODEL_KEYS.OPENROUTER_BAAI_BGE_LARGE_EN_V1_5,
    modelLabel: 'BGE Large EN v1.5',
    note: 'Works and still listed, but an older open model. Newer options exist (Gemini Embedding 2, Cohere Embed 5, Voyage 4). Moving means a new vector size and re-embedding every stored context.',
    operation: 'Context and knowledge embeddings',
    pinnedIn: 'packages/contracts/src/constants/context-embedding.constant.ts',
    provider: ModelProvider.OPENROUTER,
    route: 'OpenRouter',
    status: SystemModelPinStatus.REVIEW,
    usedBy: 'Context search, knowledge base, embedding sweep',
  },
  {
    area: 'Image',
    checkedAgainst: 'Replicate',
    id: 'sketch',
    modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B,
    modelLabel: 'FLUX.2 klein 4B',
    note: 'Current on Replicate and the right size for cheap drafts.',
    operation: 'Storyboard sketch stills',
    pinnedIn: 'packages/contracts/src/constants/draft-generation.constant.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Storyboard draft stills (black-and-white sketches)',
  },
  {
    area: 'Image',
    checkedAgainst: 'Replicate',
    id: 'slides',
    modelKey: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1,
    modelLabel: 'Nano Banana 2.1',
    note: 'Updated two weeks ago on Replicate. No newer version found.',
    operation: 'Slideshow slides',
    pinnedIn: 'packages/contracts/src/constants/draft-generation.constant.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Slideshow generation',
  },
  {
    area: 'Image',
    checkedAgainst: 'Replicate',
    id: 'edit',
    modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT,
    modelLabel: 'FLUX.3 Edit',
    note: 'FLUX.3 is the newest FLUX line on Replicate.',
    operation: 'Instruction image edit',
    pinnedIn: 'packages/contracts/src/constants/image-edit-models.constant.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Edit route default, Auto edit routing',
  },
  {
    area: 'Image',
    checkedAgainst: 'Not checked',
    id: 'edit-mask',
    modelKey: MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
    modelLabel: 'Ideogram 4.5',
    note: 'Not checked against Ideogram or Replicate pages in this audit.',
    operation: 'Mask edit and seeded edit',
    pinnedIn: 'packages/contracts/src/constants/image-edit-models.constant.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UNVERIFIED,
    usedBy: 'Edit route when a mask, seed or fixed size is sent',
  },
  {
    area: 'Image',
    checkedAgainst: 'Genfeed model catalog',
    id: 'skill-schnell',
    modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
    modelLabel: 'FLUX.1 Schnell',
    note: 'Our own catalog marks it legacy. Hard-coded outside the catalog.',
    operation: 'Image skill fallback',
    pinnedIn:
      'apps/server/api/src/services/skill-executor/handlers/image-generation.handler.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UPGRADE,
    usedBy:
      'Image generation skill when the chosen provider is out of capacity',
  },
  {
    area: 'Image',
    checkedAgainst: 'Google AI Studio models page',
    id: 'skill-imagen',
    modelKey: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
    modelLabel: 'Imagen 4',
    note: 'An older generation. Gemini 3.1 Flash Image and Nano Banana 2.1 are the current Google image models.',
    operation: 'Image skill fallback',
    pinnedIn:
      'apps/server/api/src/services/skill-executor/handlers/image-generation.handler.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UPGRADE,
    usedBy:
      'Image generation skill when the chosen provider is out of capacity',
  },
  {
    area: 'Image',
    checkedAgainst: 'Genfeed model catalog',
    id: 'skill-sdxl',
    modelKey: 'stability-ai/sdxl',
    modelLabel: 'SDXL',
    note: 'Two years old, pinned as :latest, and not in the catalog.',
    operation: 'Image skill fallback',
    pinnedIn:
      'apps/server/api/src/services/skill-executor/handlers/image-generation.handler.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UPGRADE,
    usedBy:
      'Image generation skill when the chosen provider is out of capacity',
  },
  {
    area: 'Image',
    checkedAgainst: 'Replicate',
    id: 'flux-pro',
    modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_PRO,
    modelLabel: 'FLUX.2 Pro',
    note: 'Still on Replicate. FLUX.3 Image is the newer line. Hard-coded outside the catalog.',
    operation: 'Workflow and recurring-content image default',
    pinnedIn:
      'apps/server/api/src/services/agent-orchestrator/tools/agent-workflow-tool-create.service.ts and others',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.REVIEW,
    usedBy: 'Agent workflow tool, default recurring content',
  },
  {
    area: 'Image',
    checkedAgainst: 'OpenAI models page',
    id: 'extension',
    modelKey: EXTENSION_REPLY_IMAGE_MODEL,
    modelLabel: 'GPT Image 1',
    note: 'OpenAI now lists GPT-Image-2.5 and 2.6, and our catalog already has GPT Image 2.5 Flare and Sunburst. Hard-coded in the extension, so an old extension keeps asking for it.',
    operation: 'Extension reply image',
    pinnedIn: 'apps/extension/src/background.ts',
    provider: ModelProvider.GENFEED_AI,
    route: 'Genfeed API',
    status: SystemModelPinStatus.UPGRADE,
    usedBy: 'Chrome extension reply with image',
  },
  {
    area: 'Video and avatar',
    checkedAgainst: 'Google AI Studio video docs',
    id: 'veo-direct',
    modelKey: 'veo-3.1-generate-preview',
    modelLabel: 'Veo 3.1 Preview',
    note: 'Google says the Veo 3.1 Preview models were shut down on 22 Oct 2026 and points to Gemini Omni Flash. This pin is likely dead.',
    operation: 'Google direct video',
    pinnedIn:
      'apps/server/api/src/services/integrations/direct-media/google/google-direct.contract.ts',
    provider: ModelProvider.GOOGLE,
    route: 'Google',
    status: SystemModelPinStatus.UPGRADE,
    usedBy: 'Direct Google media route',
  },
  {
    area: 'Video and avatar',
    checkedAgainst: 'Google AI Studio models page',
    id: 'omni-direct',
    modelKey: 'gemini-omni-1.1-flash',
    modelLabel: 'Gemini Omni 1.1 Flash',
    note: 'Gemini Omni 1.2 Flash is listed and also the one Google recommends in the video docs.',
    operation: 'Google direct clip video and edit',
    pinnedIn:
      'apps/server/api/src/services/integrations/direct-media/google/google-direct.contract.ts',
    provider: ModelProvider.GOOGLE,
    route: 'Google',
    status: SystemModelPinStatus.UPGRADE,
    usedBy: 'Direct Google media route',
  },
  {
    area: 'Image',
    checkedAgainst: 'Google AI Studio models page',
    id: 'nano-direct',
    modelKey: 'gemini-3.1-flash-image',
    modelLabel: 'Gemini 3.1 Flash Image',
    note: 'Listed as stable (Nano Banana 2).',
    operation: 'Google direct image',
    pinnedIn:
      'apps/server/api/src/services/integrations/direct-media/google/google-direct.contract.ts',
    provider: ModelProvider.GOOGLE,
    route: 'Google',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Direct Google media route',
  },
  {
    area: 'Image',
    checkedAgainst: 'xAI docs',
    id: 'xai-image',
    modelKey: 'grok-imagine-image-2.0',
    modelLabel: 'Grok Imagine Image 2.0',
    note: 'Newest image model xAI lists.',
    operation: 'xAI direct image',
    pinnedIn:
      'apps/server/api/src/services/integrations/direct-media/xai/xai-direct.contract.ts',
    provider: ModelProvider.XAI,
    route: 'xAI API',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Direct xAI media route',
  },
  {
    area: 'Video and avatar',
    checkedAgainst: 'xAI docs',
    id: 'xai-video',
    modelKey: 'grok-imagine-video-1.5',
    modelLabel: 'Grok Imagine Video 1.5',
    note: 'Current. xAI also lists a cheaper 1.5 Lite.',
    operation: 'xAI direct video',
    pinnedIn:
      'apps/server/api/src/services/integrations/direct-media/xai/xai-direct.contract.ts',
    provider: ModelProvider.XAI,
    route: 'xAI API',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Direct xAI media route',
  },
  {
    area: 'Video and avatar',
    checkedAgainst: 'Google AI Studio video docs',
    id: 'mcp-video',
    modelKey: MODEL_KEYS.REPLICATE_GOOGLE_VEO_2,
    modelLabel: 'Veo 2',
    note: 'Two Veo generations behind and hard-coded. Every MCP video request asks for it.',
    operation: 'MCP create video',
    pinnedIn: 'apps/server/mcp/src/services/client/media.client.ts',
    provider: ModelProvider.GENFEED_AI,
    route: 'Genfeed API',
    status: SystemModelPinStatus.UPGRADE,
    usedBy: 'MCP server video creation',
  },
  {
    area: 'Video and avatar',
    checkedAgainst: 'Web search (third-party)',
    id: 'a-roll',
    modelKey: MODEL_KEYS.HEYGEN_AVATAR_IV,
    modelLabel: 'HeyGen Avatar IV',
    note: 'HeyGen describes Avatar IV as its current avatar model, but only third-party pages say so. Not confirmed on HeyGen docs.',
    operation: 'Storyboard A-roll avatar',
    pinnedIn:
      'packages/contracts/src/api-types/contracts/storyboard-a-roll.contract.ts',
    provider: ModelProvider.HEYGEN,
    route: 'HeyGen',
    status: SystemModelPinStatus.UNVERIFIED,
    usedBy: 'Storyboard talking-head shots',
  },
  {
    area: 'Video and avatar',
    checkedAgainst: 'Not checked',
    id: 'replace',
    modelKey: MODEL_KEYS.HIGGSFIELD_GENJUTSU,
    modelLabel: 'Higgsfield Genjutsu v1.0',
    note: 'Not checked against Higgsfield docs in this audit.',
    operation: 'Storyboard character replace',
    pinnedIn:
      'packages/contracts/src/api-types/contracts/storyboard-character-replace.contract.ts',
    provider: ModelProvider.HIGGSFIELD,
    route: 'Higgsfield',
    status: SystemModelPinStatus.UNVERIFIED,
    usedBy: 'Storyboard motion transfer',
  },
  {
    area: 'Video and avatar',
    checkedAgainst: 'Web search (third-party)',
    id: 'kling',
    modelKey: 'kling-v2',
    modelLabel: 'Kling v2',
    note: 'Kling 3.0 has been out since February per aggregator pages (not confirmed on Kling docs). Operators can override it in Admin, so the live value may differ.',
    operation: 'Kling default',
    pinnedIn:
      'packages/contracts/src/constants/platform-feature-settings.constant.ts',
    route: 'Kling',
    status: SystemModelPinStatus.UPGRADE,
    usedBy: 'Platform setting default for Kling jobs',
  },
  {
    area: 'Audio and vision',
    checkedAgainst: 'Web search (third-party)',
    id: 'mureka',
    modelKey: 'mureka-9',
    modelLabel: 'Mureka V9',
    note: 'Third-party guides call V9 the latest default, with O2 as the higher-end option. Not confirmed on Mureka docs.',
    operation: 'Music generation default',
    pinnedIn:
      'packages/contracts/src/constants/platform-feature-settings.constant.ts',
    provider: ModelProvider.MUREKA,
    route: 'Mureka',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Platform setting default for Mureka jobs',
  },
  {
    area: 'Audio and vision',
    checkedAgainst: 'Replicate speech-to-text collection',
    id: 'whisper',
    modelKey: TRANSCRIPTION_MODEL_KEY,
    modelLabel: 'Whisper',
    note: 'Pinned by a version hash (8099696689d2…). Replicate lists openai/whisper as two years old, and newer options exist (WhisperX, GPT-4o Transcribe). The version hash is not tied to a model name in code, and three ledger rows call it openai/whisper without checking.',
    operation: 'Transcription and captions',
    pinnedIn:
      'apps/server/api/src/services/integrations/replicate/services/replicate.service.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.REVIEW,
    usedBy:
      'Caption generation, media perception, ad dialogue check, localization',
  },
  {
    area: 'Audio and vision',
    checkedAgainst: 'Replicate model page and version schema',
    id: 'whisperx',
    modelKey: 'victor-upmeet/whisperx',
    modelLabel: 'WhisperX',
    note: 'Pinned by a version hash (655845d6190e…). Used because the pinned Whisper version returns no word times. It returns segments without words for a language it cannot align, and the call then fails.',
    operation: 'Word timings for avatar videos',
    pinnedIn:
      'apps/server/api/src/services/integrations/replicate/services/replicate.service.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.CURRENT,
    usedBy: 'Avatar videos without stored speech timings',
  },
  {
    area: 'Audio and vision',
    checkedAgainst: 'Not checked',
    id: 'demucs',
    modelKey: 'cjwbw/demucs',
    modelLabel: 'Demucs',
    note: 'A community model pinned by version hash (25a173108cff…). Not checked.',
    operation: 'Dialogue separation',
    pinnedIn:
      'apps/server/api/src/services/media-localization/media-localization.service.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UNVERIFIED,
    usedBy: 'Media localization',
  },
  {
    area: 'Audio and vision',
    checkedAgainst: 'Not checked',
    id: 'vision-ocr',
    modelKey: 'lucataco/florence-2-large',
    modelLabel: 'Florence-2 Large',
    note: 'Older community model pinned by version. Not checked, and the feature is off by default.',
    operation: 'Brand visual analysis',
    pinnedIn:
      'packages/contracts/src/constants/brand-vision-models.constant.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UNVERIFIED,
    usedBy: 'Brand OCR and object detection',
  },
  {
    area: 'Audio and vision',
    checkedAgainst: 'Not checked',
    id: 'vision-detect',
    modelKey: 'adirik/owlvit-base-patch32',
    modelLabel: 'OWL-ViT base',
    note: 'Older community model pinned by version. Not checked, and the feature is off by default.',
    operation: 'Brand visual analysis',
    pinnedIn:
      'packages/contracts/src/constants/brand-vision-models.constant.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UNVERIFIED,
    usedBy: 'Brand OCR and object detection',
  },
  {
    area: 'Audio and vision',
    checkedAgainst: 'Not checked',
    id: 'trainer',
    modelKey: MODEL_KEYS.REPLICATE_FAST_FLUX_TRAINER,
    modelLabel: 'Fast FLUX trainer',
    note: 'Pinned by version hash (f463fbfc9738…). Trains FLUX.1 LoRAs while the catalog moves to FLUX.2 and FLUX.3. Not checked whether a newer trainer exists.',
    operation: 'LoRA training',
    pinnedIn:
      'packages/contracts/src/constants/platform-feature-settings.constant.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UNVERIFIED,
    usedBy: 'Custom model training',
  },
  {
    area: 'Stale defaults',
    checkedAgainst: 'Genfeed catalog',
    id: 'agent-hosted',
    modelKey: MODEL_KEYS.REPLICATE_META_LLAMA_3_1_405B_INSTRUCT,
    modelLabel: 'Llama 3.1 405B',
    note: 'Same old default as the workflow editor, and the agent is the surface people use most.',
    operation: 'Hosted Replicate agent runtime',
    pinnedIn: 'packages/agent/src/utils/agent-runtime-options.util.ts',
    provider: ModelProvider.REPLICATE,
    route: 'Replicate',
    status: SystemModelPinStatus.UPGRADE,
    usedBy: 'Agent runtime picker',
  },
  {
    area: 'Stale defaults',
    checkedAgainst: 'Google AI Studio video docs',
    id: 'cli-imagen',
    modelKey: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
    modelLabel: 'Imagen 4',
    note: 'Default image model of the CLI.',
    operation: 'CLI defaults',
    pinnedIn: 'packages/cli/src/config/schema.ts',
    provider: ModelProvider.GENFEED_AI,
    route: 'Genfeed API',
    status: SystemModelPinStatus.UPGRADE,
    usedBy: 'genfeed CLI config',
  },
  {
    area: 'Stale defaults',
    checkedAgainst: 'Google AI Studio video docs',
    id: 'cli-veo3',
    modelKey: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
    modelLabel: 'Veo 3',
    note: 'Veo 3 is older than the 3.1 previews Google has already shut down. Default video model of the CLI.',
    operation: 'CLI defaults',
    pinnedIn: 'packages/cli/src/config/schema.ts',
    provider: ModelProvider.GENFEED_AI,
    route: 'Genfeed API',
    status: SystemModelPinStatus.UPGRADE,
    usedBy: 'genfeed CLI config',
  },
];

const PINS_BY_MODEL_KEY: ReadonlyMap<string, SystemModelPin[]> = (() => {
  const byKey = new Map<string, SystemModelPin[]>();
  for (const pin of SYSTEM_MODEL_PINS) {
    byKey.set(pin.modelKey, [...(byKey.get(pin.modelKey) ?? []), pin]);
  }
  return byKey;
})();

/** Every registry key the system pins to an operation. */
export const SYSTEM_PINNED_MODEL_KEYS: readonly string[] = [
  ...PINS_BY_MODEL_KEY.keys(),
];

export function getSystemModelPins(
  modelKey: string,
): readonly SystemModelPin[] {
  return PINS_BY_MODEL_KEY.get(modelKey) ?? [];
}

/** The most urgent status among the pins on a model, or null when none. */
export function getSystemModelStatus(
  modelKey: string,
): SystemModelPinStatus | null {
  const pins = getSystemModelPins(modelKey);
  if (pins.length === 0) return null;
  return pins.reduce<SystemModelPinStatus>(
    (worst, pin) =>
      SYSTEM_MODEL_PIN_STATUS_RANK[pin.status] <
      SYSTEM_MODEL_PIN_STATUS_RANK[worst]
        ? pin.status
        : worst,
    pins[0].status,
  );
}

/** Registry keys whose most urgent pin has one of the given statuses. */
export function getSystemModelKeysByStatus(
  statuses: readonly SystemModelPinStatus[],
): string[] {
  return SYSTEM_PINNED_MODEL_KEYS.filter((key) => {
    const status = getSystemModelStatus(key);
    return status !== null && statuses.includes(status);
  });
}
