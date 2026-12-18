import type { DefaultVoiceRef } from '@api/shared/default-voice-ref/default-voice-ref.schema';
import type { HeyGenAvatarRef } from '@genfeedai/contracts/interfaces';
import type { Brand as PrismaBrand } from '@genfeedai/prisma';

export type { Brand as PrismaBrand } from '@genfeedai/prisma';

export interface BrandAgentVoice {
  approvedHooks?: string[];
  audience?: string[];
  bannedPhrases?: string[];
  canonicalSource?: 'brand' | 'founder' | 'hybrid';
  doNotSoundLike?: string[];
  exemplarTexts?: string[];
  hashtags?: string[];
  messagingPillars?: string[];
  sampleOutput?: string;
  style?: string;
  taglines?: string[];
  tone?: string;
  values?: string[];
  writingRules?: string[];
  [key: string]: unknown;
}

export interface BrandAgentStrategy {
  competitors?: string[];
  contentTypes?: string[];
  frequency?: string;
  goals?: string[];
  offers?: string[];
  platforms?: string[];
  topics?: string[];
  [key: string]: unknown;
}

export interface BrandPromptSeed {
  angle: string;
  audience: string;
  preferredFormats: string[];
  topic: string;
}

export interface BrandConversationStarter {
  id: string;
  intent: 'analyze' | 'create' | 'plan';
  label: string;
  prompt: string;
  topic: string;
}

export interface BrandAgentPrompting {
  conversationStarters: BrandConversationStarter[];
  seeds: BrandPromptSeed[];
}

export interface BrandAgentSchedule {
  activeDays?: string[];
  endTime?: string;
  startTime?: string;
  timezone?: string;
  [key: string]: unknown;
}

export interface BrandAgentAutoPublish {
  enabled?: boolean;
  isApprovalRequired?: boolean;
  [key: string]: unknown;
}

export interface BrandAgentPlatformOverride {
  defaultModel?: string;
  persona?: string;
  strategy?: Partial<BrandAgentStrategy>;
  voice?: Partial<BrandAgentVoice>;
  [key: string]: unknown;
}

export interface BrandAgentConfig {
  /** Scene mutations are patch commands and are never stored. */
  avatarSceneChange?: never;
  avatarScenes?: { presenter: string; ingredientId: string }[];
  autoPublish?: BrandAgentAutoPublish;
  defaultAvatarIngredientId?: string;
  defaultAvatarRef?: HeyGenAvatarRef | null;
  defaultAvatarPhotoUrl?: string;
  defaultModel?: string;
  defaultVoiceId?: string;
  defaultVoiceRef?: DefaultVoiceRef;
  enabledSkills?: string[];
  persona?: string;
  /**
   * Whether the first-party default skill set applies instead of
   * `enabledSkills`. Undefined keeps the legacy rule: defaults while the list
   * is empty.
   */
  useDefaultSkills?: boolean;
  platformOverrides?:
    | Map<string, BrandAgentPlatformOverride>
    | Record<string, BrandAgentPlatformOverride>;
  schedule?: BrandAgentSchedule;
  strategy?: Partial<BrandAgentStrategy>;
  prompting?: BrandAgentPrompting;
  voice?: Partial<BrandAgentVoice>;
  [key: string]: unknown;
}

export interface BrandReferenceImage {
  category: string;
  label?: string;
  url?: string;
  [key: string]: unknown;
}

export interface BrandDocument extends PrismaBrand {
  agentConfig: PrismaBrand['agentConfig'];
  backgroundColor: PrismaBrand['backgroundColor'];
  description: PrismaBrand['description'];
  fontFamily: PrismaBrand['fontFamily'];
  label: PrismaBrand['label'];
  primaryColor: PrismaBrand['primaryColor'];
  referenceImages: PrismaBrand['referenceImages'];
  secondaryColor: PrismaBrand['secondaryColor'];
  text: PrismaBrand['text'];
  [key: string]: unknown;
}

export type Brand = BrandDocument;
