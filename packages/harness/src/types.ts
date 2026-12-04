export type ContentObjective =
  | 'authority'
  | 'awareness'
  | 'conversion'
  | 'engagement'
  | 'retention';

export type ContentKind =
  | 'ad-creative'
  | 'article'
  | 'email'
  | 'image'
  | 'music'
  | 'newsletter'
  | 'post'
  | 'reply'
  | 'script'
  | 'thread'
  | 'ugc'
  | 'video'
  | 'video-script';

export type HarnessRecordKind =
  | 'anti_example'
  | 'audience_signal'
  | 'brand_example'
  | 'brand_voice'
  | 'evaluation_rubric'
  | 'performance_winner'
  | 'persona_signal';

export interface HarnessVoiceProfile {
  tone?: string;
  style?: string;
  audience?: string[];
  values?: string[];
  taglines?: string[];
  hashtags?: string[];
  messagingPillars?: string[];
  doNotSoundLike?: string[];
  sampleOutput?: string;
}

export interface HarnessPersonaProfile {
  label?: string;
  bio?: string;
  voice?: string;
  platforms?: string[];
  topics?: string[];
  formats?: string[];
}

export interface ContentHarnessIntent {
  platform?: string;
  contentType: ContentKind;
  objective: ContentObjective;
  topic?: string;
  offer?: string;
  audienceHint?: string;
  campaignId?: string;
}

export interface HarnessSourceRecord {
  id: string;
  kind: HarnessRecordKind;
  content: string;
  source?: string;
  weight?: number;
  metadata?: Record<string, unknown>;
}

export interface ContentHarnessInput {
  organizationId?: string;
  brandId?: string;
  brandName?: string;
  brandOsRevisionId?: string;
  /** Harness profile whose contribution shaped this brief, for receipts. */
  harnessProfileId?: string;
  /** Revision of that profile at the time, so a receipt names the exact content applied. */
  harnessProfileRevision?: number;
  identityContribution?: ContentHarnessContribution;
  learningContribution?: ContentHarnessContribution;
  learningDecisionId?: string;
  intent: ContentHarnessIntent;
  voiceProfile?: HarnessVoiceProfile;
  personaProfile?: HarnessPersonaProfile;
  profileContribution?: ContentHarnessContribution;
  sources?: HarnessSourceRecord[];
  metadata?: Record<string, unknown>;
}

/** One brand colour for a media prompt, which words it rather than prints it. */
export interface HarnessPaletteColor {
  /** `#RRGGBB`. */
  hex: string;
  /** Where the brand uses it, such as `Primary` or `Background`. */
  usage?: string;
}

/**
 * Every rule is a restriction or a style rule. A restriction (security, legal
 * and the limits a network enforces) is in every brief and no level overrides
 * it. A style rule is a default: a more specific level that covers its subject
 * replaces it. A pack line with no mark is a style rule with no subject, so
 * nothing replaces it.
 */
export type HarnessRuleKind = 'restriction' | 'style';

/** What a style default is about, so a brand rule on the same thing can replace it. */
export type HarnessRuleSubject =
  | 'caption-length'
  | 'emoji'
  | 'hashtags'
  | 'links';

export interface HarnessRuleMark {
  kind: HarnessRuleKind;
  subject?: HarnessRuleSubject;
  /** The exact line, as it appears in the contribution's lists. */
  text: string;
}

export interface ContentHarnessContribution {
  /**
   * The app applies a private contribution, but its text never leaves the
   * server: writing rules, receipts and enhanced prompts returned to a client
   * list its pack id and version only.
   */
  isPrivate?: boolean;
  /** Marks for the lines above that are restrictions or style defaults with a subject. */
  ruleMarks?: HarnessRuleMark[];
  systemDirectives?: string[];
  styleDirectives?: string[];
  /**
   * The owner's art direction for images and video, one sentence per entry.
   * Only media prompts read it; copy prompts never print it.
   */
  visualDirections?: string[];
  /** The typed palette, primary first. Only media prompts read it. */
  palette?: HarnessPaletteColor[];
  guardrails?: string[];
  evaluationCriteria?: string[];
  providerHints?: string[];
  sources?: HarnessSourceRecord[];
}

export type ContentHarnessReceipts = (
  | { brandOs: 'none' }
  | { brandOs: 'approved'; brandOsRevisionId: string }
) & {
  /** Present when a brand harness profile contributed to the brief. */
  harnessProfileId?: string;
  /** The revision of that profile that was applied. */
  harnessProfileRevision?: number;
  /**
   * Set when the brand's own rules could not be read and the brief was
   * composed from Genfeed's default packs alone.
   */
  fallback?: 'default_packs';
};

/**
 * Lifecycle of a configured external pack specifier. Only `loaded` counts as
 * activated; any other state makes the API refuse to start.
 */
export type ContentHarnessPackActivationState =
  | 'invalid'
  | 'load_failed'
  | 'loaded'
  | 'unresolvable';

export interface ContentHarnessPackActivation {
  specifier: string;
  state: ContentHarnessPackActivationState;
  packId?: string;
  packVersion?: string;
  error?: string;
}

export interface ContentHarnessActivationReport {
  builtInPackIds: string[];
  external: ContentHarnessPackActivation[];
  loadedPackIds: string[];
}

/**
 * What in a brief came from private contributions. Server-side generation
 * and the save check read the full brief; `redactPrivateBrief` strips these
 * before it is returned to a client.
 */
export interface ContentHarnessBriefPrivacy {
  /** Exact lines that only private contributions supplied. */
  lines: string[];
  /** Private packs that contributed, by id and version. */
  packs: Array<{ id: string; version: string }>;
  /** Sources that only private contributions supplied. */
  sourceIds: string[];
}

export interface ContentHarnessBrief {
  privacy?: ContentHarnessBriefPrivacy;
  receipts?: ContentHarnessReceipts;
  /** Every registered pack, whether or not it contributed to this brief. */
  packs: string[];
  /** Packs whose contribution added at least one directive or source. */
  appliedPacks: string[];
  /**
   * The order of authority between the levels a rule can come from, stated
   * once. A renderer prints it above the rules.
   */
  ruleAuthority?: string;
  systemDirectives: string[];
  styleDirectives: string[];
  /** The owner's art direction. Read by media prompts only, never by copy. */
  visualDirections?: string[];
  /** The typed palette, primary first. Read by media prompts only. */
  palette?: HarnessPaletteColor[];
  guardrails: string[];
  evaluationCriteria: string[];
  providerHints: string[];
  sources: HarnessSourceRecord[];
  metadata: {
    brandId?: string;
    brandName?: string;
    contentType: ContentKind;
    objective: ContentObjective;
    platform?: string;
  };
}

/**
 * Where a composed brief is consumed. `copy` is text the audience reads (post
 * copy, scripts, hooks); `media` is a prompt sent to an image, video or audio
 * model. Copywriting rules in a media prompt are read as scene content.
 */
export type ContentHarnessSurface = 'copy' | 'media';

export interface ComposeContentHarnessBriefOptions {
  /** Only packs applicable to this surface contribute; absent means all. */
  surface?: ContentHarnessSurface;
}

export interface ContentHarnessPack {
  id: string;
  version: string;
  description?: string;
  /**
   * A private pack is applied on the server and never handed out: only its id
   * and version reach a client. A self-hosted build refuses to load one.
   */
  isPrivate?: boolean;
  capabilities?: string[];
  /** Surfaces this pack contributes to. Absent means every surface. */
  surfaces?: ContentHarnessSurface[];
  contribute?:
    | ((
        input: ContentHarnessInput,
      ) => ContentHarnessContribution | Promise<ContentHarnessContribution>)
    | undefined;
}
