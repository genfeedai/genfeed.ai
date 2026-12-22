import type {
  Brand,
  BrandAgentConfig,
  BrandAgentPlatformOverride,
} from '@api/collections/brands/schemas/brand.schema';
import { resolveEffectiveBrandAgentConfig } from '@api/collections/brands/utils/brand-agent-config-resolution.util';
import { readApprovedBrandOsVoice } from '@api/services/harness/brand-os-voice.util';
import type { PromptBuilderParams } from '@api/services/prompt-builder/interfaces/prompt-builder-params.interface';
import { readBrandPalette } from '@genfeedai/contracts/api-types/contracts/brand-kit-style.contract';
import { parseBrandPublishPolicy } from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import type {
  BrandKitFieldKey,
  IBrandOsRevision,
} from '@genfeedai/contracts/interfaces';
import type {
  ContentHarnessBrief,
  ContentHarnessContribution,
  ContentHarnessInput,
  ContentHarnessIntent,
  HarnessPaletteColor,
  HarnessPersonaProfile,
  HarnessSourceRecord,
  HarnessVoiceProfile,
} from '@genfeedai/harness';

const WHITESPACE_RUNS_PATTERN = /\s+/g;
const LINE_BREAK_PATTERN = /\r?\n/;
const SENTENCE_BOUNDARY_PATTERN = /(?<=[.!?])\s+/;

type BrandSource = Pick<
  Brand,
  | 'id'
  | 'agentConfig'
  | 'description'
  | 'label'
  | 'primaryColor'
  | 'secondaryColor'
  | 'text'
>;

export type PersonaSource = Pick<
  {
    bio?: string | null;
    contentStrategy?: {
      formats?: string[];
      platforms?: string[];
      topics?: string[];
    } | null;
    fleetSources?: Array<{ platform?: string | null }> | null;
    handle?: string | null;
    label: string;
  },
  'bio' | 'contentStrategy' | 'fleetSources' | 'handle' | 'label'
>;

const MAX_BRIEF_SOURCE_LENGTH = 240;
const MAX_PROMPT_SOURCES = 5;

const trimLine = (
  value: string,
  maxLength = MAX_BRIEF_SOURCE_LENGTH,
): string => {
  const normalized = value.replace(WHITESPACE_RUNS_PATTERN, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
};

const toOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const toStringArray = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const items = value.filter(
    (item): item is string => typeof item === 'string' && item.length > 0,
  );

  return items.length > 0 ? items : undefined;
};

const getFleetPlatforms = (
  sources: PersonaSource['fleetSources'],
): string[] | undefined => {
  if (!Array.isArray(sources)) {
    return undefined;
  }

  const platforms = sources
    .map((source) => toOptionalString(source?.platform))
    .filter((platform): platform is string => Boolean(platform));

  return platforms.length > 0 ? platforms : undefined;
};

const resolvePlatformOverride = (
  brand: BrandSource,
  platform?: string,
): Pick<
  BrandAgentPlatformOverride,
  'defaultModel' | 'persona' | 'strategy' | 'voice'
> | null => {
  if (!platform) {
    return null;
  }

  const agentConfig =
    brand.agentConfig &&
    typeof brand.agentConfig === 'object' &&
    !Array.isArray(brand.agentConfig)
      ? (brand.agentConfig as BrandAgentConfig)
      : undefined;
  const overrides = agentConfig?.platformOverrides;
  if (!overrides) {
    return null;
  }

  if (overrides instanceof Map) {
    return overrides.get(platform) ?? null;
  }

  if (typeof overrides === 'object') {
    return (
      (
        overrides as Record<
          string,
          Pick<
            BrandAgentPlatformOverride,
            'defaultModel' | 'persona' | 'strategy' | 'voice'
          >
        >
      )[platform] ?? null
    );
  }

  return null;
};

const buildHarnessVoiceProfile = (
  brand: BrandSource,
  platform?: string,
): HarnessVoiceProfile | undefined => {
  const effectiveConfig = resolveEffectiveBrandAgentConfig({
    brand,
    platform,
  });
  const voice = effectiveConfig.voice;

  if (!voice) {
    return undefined;
  }

  return {
    audience: voice.audience,
    doNotSoundLike: voice.doNotSoundLike,
    hashtags: voice.hashtags,
    messagingPillars: voice.messagingPillars,
    sampleOutput: voice.sampleOutput,
    style: voice.style,
    taglines: voice.taglines,
    tone: voice.tone,
    values: voice.values,
  };
};

const buildHarnessPersonaProfile = (
  persona?: PersonaSource | null,
): HarnessPersonaProfile | undefined => {
  if (!persona) {
    return undefined;
  }

  const contentStrategy = persona.contentStrategy;

  return {
    bio: toOptionalString(persona.bio),
    formats: toStringArray(contentStrategy?.formats),
    label: persona.label,
    platforms:
      toStringArray(contentStrategy?.platforms) ??
      getFleetPlatforms(persona.fleetSources),
    topics: toStringArray(contentStrategy?.topics),
    voice: toOptionalString(persona.handle),
  };
};

function readBrandOsValue(
  revision: IBrandOsRevision,
  key: BrandKitFieldKey,
): unknown {
  const field = revision.content.fields[key];
  return field?.currentValue;
}

function readBrandOsString(
  revision: IBrandOsRevision,
  key: BrandKitFieldKey,
): string | undefined {
  return toOptionalString(readBrandOsValue(revision, key));
}

const MAX_VISUAL_DIRECTION_SENTENCES = 12;
const MAX_VISUAL_DIRECTION_SENTENCE_LENGTH = 240;

/**
 * The owner's art direction as one entry per sentence, so a media prompt keeps
 * or drops a sentence on its own and one stray word never removes the rest.
 */
function splitVisualDirection(text: string | undefined): string[] {
  if (!text) return [];
  return text
    .split(LINE_BREAK_PATTERN)
    .flatMap((line) => line.split(SENTENCE_BOUNDARY_PATTERN))
    .map((sentence) => trimLine(sentence, MAX_VISUAL_DIRECTION_SENTENCE_LENGTH))
    .filter(Boolean)
    .slice(0, MAX_VISUAL_DIRECTION_SENTENCES);
}

function buildApprovedBrandOsVoice(
  revision: IBrandOsRevision,
): HarnessVoiceProfile {
  // Banned phrases reach the brief as the policy's own guardrails below.
  const { bannedPhrases: _bannedPhrases, ...voice } =
    readApprovedBrandOsVoice(revision);
  return voice;
}

function buildApprovedBrandOsIdentity(
  revision: IBrandOsRevision,
  contentType: ContentHarnessIntent['contentType'],
): ContentHarnessContribution {
  const music = contentType === 'music';
  const systemDirectives = music
    ? []
    : ['Use this approved Brand OS as the authoritative brand identity.'];
  const styleDirectives: string[] = [];
  for (const key of music
    ? (['promptGuidelines'] as const)
    : ([
        'description',
        'promptGuidelines',
        'strategyGoals',
        'strategyContentTypes',
      ] as const)) {
    const value = readBrandOsValue(revision, key);
    const text =
      typeof value === 'string' ? value : toStringArray(value)?.join(', ');
    if (text?.trim())
      systemDirectives.push(
        `${revision.content.fields[key]?.label ?? key}: ${text.trim()}`,
      );
  }
  for (const key of music
    ? []
    : ([
        'primaryColor',
        'secondaryColor',
        'backgroundColor',
        'fontFamily',
      ] as const)) {
    const value = readBrandOsString(revision, key);
    if (value?.trim())
      styleDirectives.push(
        `${revision.content.fields[key]?.label ?? key}: ${value.trim()}`,
      );
  }
  // The approved Policy (#7339) shapes the draft, and the publish gate checks
  // the same lists again before anything goes out unattended.
  const policy = parseBrandPublishPolicy(revision.content.policy);
  const guardrails = policy
    ? [
        ...policy.bannedTopics.map((topic) => `Do not discuss: ${topic}`),
        ...policy.bannedClaims.map((claim) => `Never claim: ${claim}`),
        ...policy.bannedPhrases.map((phrase) => `Never write: ${phrase}`),
      ]
    : [];
  const visualDirections = music
    ? []
    : splitVisualDirection(readBrandOsString(revision, 'visualDirection'));
  const palette = music ? [] : readApprovedPalette(revision);
  return {
    systemDirectives,
    styleDirectives,
    ...(visualDirections.length > 0 ? { visualDirections } : {}),
    ...(palette.length > 0 ? { palette } : {}),
    ...(guardrails.length > 0 ? { guardrails } : {}),
  };
}

const PALETTE_HEX = /^#[0-9A-F]{6}$/i;

/** Primary, secondary and background first, then the named colours. */
function readApprovedPalette(
  revision: IBrandOsRevision,
): HarnessPaletteColor[] {
  const colors: HarnessPaletteColor[] = [];
  for (const [key, usage] of [
    ['primaryColor', 'Primary'],
    ['secondaryColor', 'Secondary'],
    ['backgroundColor', 'Background'],
  ] as const) {
    const hex = readBrandOsString(revision, key)?.trim();
    if (hex && PALETTE_HEX.test(hex)) colors.push({ hex, usage });
  }
  for (const color of readBrandPalette(
    readBrandOsValue(revision, 'colorPalette'),
  )) {
    colors.push({ hex: color.hex, usage: color.usage ?? color.name });
  }
  return colors;
}

export const buildHarnessInput = (params: {
  additionalSources?: HarnessSourceRecord[];
  brand?: BrandSource | null;
  brandOsRevision?: IBrandOsRevision | null;
  harnessProfileId?: string;
  harnessProfileRevision?: number;
  intent: ContentHarnessIntent;
  organizationId: string;
  persona?: PersonaSource | null;
  profileContribution?: ContentHarnessContribution;
}): ContentHarnessInput => {
  const voiceProfile = params.brandOsRevision
    ? buildApprovedBrandOsVoice(params.brandOsRevision)
    : params.brand
      ? buildHarnessVoiceProfile(params.brand, params.intent.platform)
      : undefined;
  const personaProfile = buildHarnessPersonaProfile(params.persona);

  return {
    brandId: params.brand?.id?.toString?.(),
    brandName: params.brandOsRevision
      ? readBrandOsString(params.brandOsRevision, 'label')
      : toOptionalString(params.brand?.label),
    brandOsRevisionId: params.brandOsRevision?.id,
    harnessProfileId: params.harnessProfileId,
    harnessProfileRevision: params.harnessProfileRevision,
    identityContribution: params.brandOsRevision
      ? buildApprovedBrandOsIdentity(
          params.brandOsRevision,
          params.intent.contentType,
        )
      : params.intent.contentType === 'music' && params.brand?.text?.trim()
        ? { systemDirectives: [params.brand.text.trim()] }
        : undefined,
    intent: params.intent,
    organizationId: params.organizationId,
    personaProfile,
    profileContribution: params.profileContribution,
    sources: params.additionalSources,
    voiceProfile,
  };
};

export const buildPromptBuilderBrandContext = (params: {
  brand?: BrandSource | null;
  intent?: Pick<ContentHarnessIntent, 'platform'>;
  persona?: PersonaSource | null;
}): Pick<
  PromptBuilderParams,
  'brand' | 'branding' | 'brandingMode' | 'isBrandingEnabled'
> => {
  const brand = params.brand;
  if (!brand) {
    return {};
  }

  const voiceProfile = buildHarnessVoiceProfile(brand, params.intent?.platform);
  const personaProfile = buildHarnessPersonaProfile(params.persona);
  const platformOverride = resolvePlatformOverride(
    brand,
    params.intent?.platform,
  );
  const personaVoice = [
    personaProfile?.label,
    platformOverride?.persona,
    personaProfile?.voice,
    personaProfile?.bio,
  ]
    .filter((value): value is string => Boolean(value))
    .join(' | ');

  return {
    brand: {
      description: toOptionalString(brand.description),
      label: brand.label ?? '',
      primaryColor: toOptionalString(brand.primaryColor),
      secondaryColor: toOptionalString(brand.secondaryColor),
      text: toOptionalString(brand.text),
    },
    branding: {
      audience: voiceProfile?.audience?.join(', '),
      doNotSoundLike: voiceProfile?.doNotSoundLike,
      hashtags: voiceProfile?.hashtags,
      messagingPillars: voiceProfile?.messagingPillars,
      sampleOutput: voiceProfile?.sampleOutput,
      taglines: voiceProfile?.taglines,
      tone: voiceProfile?.tone,
      values: voiceProfile?.values,
      voice: personaVoice || voiceProfile?.style,
    },
    brandingMode: 'brand',
    isBrandingEnabled: true,
  };
};

const MAX_PROMPT_KNOWLEDGE_SOURCES = 8;
/**
 * Anti-examples get their own budget. They share a source list with the brand
 * examples and every other uncited signal, so under the shared cap a brand
 * with five good examples never showed the model a single rejected draft.
 */
const MAX_PROMPT_AVOID_SOURCES = 8;

type GroupedBriefSources = {
  avoid: HarnessSourceRecord[];
  brandTruth: HarnessSourceRecord[];
  inspiration: HarnessSourceRecord[];
  research: HarnessSourceRecord[];
  signals: HarnessSourceRecord[];
};

function readCitationPurpose(source: HarnessSourceRecord): string | undefined {
  const citation = source.metadata?.citation;
  if (typeof citation !== 'object' || citation === null) {
    return undefined;
  }
  const purpose = (citation as { purpose?: unknown }).purpose;
  return typeof purpose === 'string' ? purpose : undefined;
}

/**
 * Cited Knowledge passages are separated by purpose so the model treats Brand
 * Truth as constraints and Inspiration as style, instead of one flat list of
 * equally weighted signals. Uncited memory keeps the legacy section.
 */
function groupBriefSources(
  sources: readonly HarnessSourceRecord[],
): GroupedBriefSources {
  const grouped: GroupedBriefSources = {
    avoid: [],
    brandTruth: [],
    inspiration: [],
    research: [],
    signals: [],
  };
  for (const source of sources) {
    switch (readCitationPurpose(source)) {
      case 'BRAND_TRUTH':
        grouped.brandTruth.push(source);
        break;
      case 'INSPIRATION':
        grouped.inspiration.push(source);
        break;
      case 'RESEARCH':
        grouped.research.push(source);
        break;
      default:
        if (source.kind === 'anti_example') {
          grouped.avoid.push(source);
        } else {
          grouped.signals.push(source);
        }
    }
  }
  return {
    // Review feedback is appended oldest first, so the newest rejections win.
    avoid: grouped.avoid.slice(-MAX_PROMPT_AVOID_SOURCES),
    brandTruth: grouped.brandTruth.slice(0, MAX_PROMPT_KNOWLEDGE_SOURCES),
    inspiration: grouped.inspiration.slice(0, MAX_PROMPT_KNOWLEDGE_SOURCES),
    research: grouped.research.slice(0, MAX_PROMPT_KNOWLEDGE_SOURCES),
    signals: grouped.signals.slice(0, MAX_PROMPT_SOURCES),
  };
}

function formatSourceLines(sources: readonly HarnessSourceRecord[]): string {
  return sources
    .map(
      (source) =>
        `- [${source.kind}] ${trimLine(source.content)}${source.source ? ` (source: ${source.source})` : ''}`,
    )
    .join('\n');
}

/**
 * What a member reads on a draft written from the default packs because the
 * brand's own rules could not be read. Shown wherever the draft is.
 */
const BRIEF_FALLBACK_NOTICE =
  "Written with Genfeed's default style because this brand's rules could not be read. Check it against your brand before you publish.";

/** The notice for a brief built from the default packs alone, else nothing. */
export const briefFallbackNotice = (
  brief: ContentHarnessBrief | null | undefined,
): string | undefined =>
  brief?.receipts?.fallback === 'default_packs'
    ? BRIEF_FALLBACK_NOTICE
    : undefined;

/** A formatted section of the brief, and whether trimming for budget may drop it. */
interface BriefSection {
  /** Reference material that is dropped, lowest priority first, to fit a budget. */
  droppable: boolean;
  text: string;
}

const buildHarnessBriefSections = (
  brief: ContentHarnessBrief,
): BriefSection[] => {
  const sections: BriefSection[] = [];
  const keep = (text: string) => sections.push({ droppable: false, text });
  const reference = (text: string) => sections.push({ droppable: true, text });

  if (
    brief.ruleAuthority &&
    (brief.systemDirectives.length > 0 ||
      brief.styleDirectives.length > 0 ||
      brief.guardrails.length > 0)
  ) {
    keep(`ORDER OF AUTHORITY:\n${brief.ruleAuthority}`);
  }

  if (brief.systemDirectives.length > 0) {
    keep(
      `SYSTEM DIRECTIVES:\n${brief.systemDirectives.map((line) => `- ${line}`).join('\n')}`,
    );
  }

  if (brief.styleDirectives.length > 0) {
    keep(
      `STYLE DIRECTIVES:\n${brief.styleDirectives.map((line) => `- ${line}`).join('\n')}`,
    );
  }

  if (brief.guardrails.length > 0) {
    keep(
      `GUARDRAILS:\n${brief.guardrails.map((line) => `- ${line}`).join('\n')}`,
    );
  }

  if (brief.evaluationCriteria.length > 0) {
    keep(
      `EVALUATION CRITERIA:\n${brief.evaluationCriteria.map((line) => `- ${line}`).join('\n')}`,
    );
  }

  const grouped = groupBriefSources(brief.sources);
  if (grouped.brandTruth.length > 0) {
    keep(
      `BRAND FACTS (from saved Brand Truth sources; treat as authoritative and never contradict):\n${formatSourceLines(grouped.brandTruth)}`,
    );
  }
  if (grouped.inspiration.length > 0) {
    reference(
      `STYLE REFERENCES (saved Inspiration; borrow tone and structure, never present as fact):\n${formatSourceLines(grouped.inspiration)}`,
    );
  }
  if (grouped.research.length > 0) {
    reference(
      `RESEARCH NOTES (saved Research; use for context, attribute claims to the source):\n${formatSourceLines(grouped.research)}`,
    );
  }
  if (grouped.avoid.length > 0) {
    reference(
      `AVOID (drafts reviewers rejected; do not repeat these patterns):\n${formatSourceLines(grouped.avoid)}`,
    );
  }
  if (grouped.signals.length > 0) {
    reference(`REFERENCE SIGNALS:\n${formatSourceLines(grouped.signals)}`);
  }

  return sections;
};

const joinBriefSections = (sections: readonly BriefSection[]): string =>
  sections.map((section) => section.text).join('\n\n');

/** The brief without the example lines the brand's writing profile added. */
export const withoutProfileExamples = (
  brief: ContentHarnessBrief,
): ContentHarnessBrief => {
  const profileId = brief.receipts?.harnessProfileId;
  if (!profileId) return brief;
  return {
    ...brief,
    sources: brief.sources.filter(
      (source) => !source.id.startsWith(`harness-${profileId}-`),
    ),
  };
};

export const formatHarnessBrief = (
  brief: ContentHarnessBrief | null | undefined,
): string => {
  if (!brief) {
    return '';
  }
  return joinBriefSections(buildHarnessBriefSections(brief));
};

/**
 * The brief formatted to fit `maxCharacters`. When it is too long, reference
 * sections (inspiration, research, avoid examples, signals) are dropped from
 * the end, last first, until it fits. The directives, guardrails, criteria and
 * Brand Truth facts are never dropped: if they alone are over the limit the
 * full text is returned, so the caller can still refuse it.
 */
export const formatHarnessBriefWithinBudget = (
  brief: ContentHarnessBrief | null | undefined,
  maxCharacters: number,
): string => {
  if (!brief) {
    return '';
  }
  const sections = buildHarnessBriefSections(brief);
  const full = joinBriefSections(sections);
  if (full.trim().length <= maxCharacters) {
    return full;
  }
  const kept = [...sections];
  for (let index = kept.length - 1; index >= 0; index -= 1) {
    if (!kept[index].droppable) {
      continue;
    }
    kept.splice(index, 1);
    const text = joinBriefSections(kept);
    if (text.trim().length <= maxCharacters) {
      return text;
    }
  }
  return full;
};

export const appendHarnessBriefToPrompt = (
  prompt: string,
  brief: ContentHarnessBrief | null | undefined,
): string => {
  const formattedBrief = formatHarnessBrief(brief);
  if (!formattedBrief) {
    return prompt;
  }

  return `${prompt}\n\nCONTENT HARNESS:\n${formattedBrief}`;
};
