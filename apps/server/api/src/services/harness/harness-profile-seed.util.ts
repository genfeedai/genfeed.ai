import type {
  IHarnessProfile,
  IHarnessProfileRules,
  IHarnessProfileSeedRules,
} from '@genfeedai/contracts/interfaces';

const TODO_PREFIX_PATTERN = /^TODO\b/i;
const WHITESPACE_PATTERN = /\s+/g;

/**
 * Pure mapping from private/OSS harness pack seeds into harness-profile payloads.
 * Used by seed scripts and unit tests — no Nest / Prisma imports.
 */

export type HarnessPackSeed = {
  antiExamples?: string[];
  audienceHint?: string;
  brandIds?: string[];
  brandName: string;
  brandSlugs?: string[];
  doNotSoundLike?: string[];
  evaluationCriteria?: string[];
  examples?: string[];
  guardrails?: string[];
  handles?: string[];
  id: string;
  offer?: string;
  styleDirectives?: string[];
  systemDirectives?: string[];
  topics?: string[];
};

export type BrandSeedMatch = {
  id: string;
  label?: string | null;
  slug?: string | null;
};

export type HarnessProfileSeedPayload = {
  audience: string[];
  brandId: string;
  description: string;
  examples: { avoid: string[]; good: string[] };
  guardrails: string[];
  handles: Record<string, string>;
  isDefault: boolean;
  label: string;
  platforms: string[];
  /** Every style, system and evaluation line of the seed, each in its own list. */
  rules: Required<IHarnessProfileRules>;
  scope: 'brand';
  /** The lines this seed owns, so the next run can change or remove only them. */
  seedRules: Required<IHarnessProfileSeedRules>;
  status: 'active';
  thesis: {
    offers: string[];
  };
  voice: {
    bannedPhrases: string[];
  };
};

/** Identity of a rule line: case and spacing do not make a different rule. */
export function seedRuleKey(value: string): string {
  return value.trim().replace(WHITESPACE_PATTERN, ' ').toLowerCase();
}

/**
 * Applies a seed list to a profile list. Lines the previous seed wrote and the
 * new seed no longer has are removed; lines the new seed adds are appended;
 * every other line, including those saved in the app, stays as it is.
 */
export function reconcileSeedRules(
  current: readonly string[] | undefined,
  previouslySeeded: readonly string[] | undefined,
  nextSeed: readonly string[] | undefined,
): string[] {
  const next = (nextSeed ?? []).map((line) => line.trim()).filter(Boolean);
  const nextKeys = new Set(next.map(seedRuleKey));
  const previousKeys = new Set((previouslySeeded ?? []).map(seedRuleKey));
  const kept = (current ?? []).filter((line) => {
    const key = seedRuleKey(line);
    return !previousKeys.has(key) || nextKeys.has(key);
  });
  const seen = new Set(kept.map(seedRuleKey));
  const added: string[] = [];
  for (const line of next) {
    const key = seedRuleKey(line);
    if (!seen.has(key)) {
      seen.add(key);
      added.push(line);
    }
  }
  return [...kept, ...added];
}

function uniqueLines(values: readonly string[] | undefined): string[] {
  return reconcileSeedRules([], [], values);
}

function isUsableExample(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  // Skip placeholder TODOs so seeds never pollute production profiles.
  if (TODO_PREFIX_PATTERN.test(trimmed)) {
    return false;
  }
  return true;
}

export function packSeedMatchesBrand(
  seed: HarnessPackSeed,
  brand: BrandSeedMatch,
): boolean {
  if (seed.brandIds?.includes(brand.id)) {
    return true;
  }

  const slug = brand.slug?.trim().toLowerCase();
  if (slug && seed.brandSlugs?.some((item) => item.toLowerCase() === slug)) {
    return true;
  }

  const label = brand.label?.trim().toLowerCase();
  if (label && seed.brandName.trim().toLowerCase() === label) {
    return true;
  }

  return false;
}

export function packSeedToProfilePayload(
  seed: HarnessPackSeed,
  brandId: string,
): HarnessProfileSeedPayload {
  const good = (seed.examples ?? []).filter(isUsableExample);
  const avoid = (seed.antiExamples ?? []).filter(isUsableExample);
  const banned = seed.doNotSoundLike ?? [];
  const handles = Object.fromEntries(
    (seed.handles ?? []).map((handle, index) => [
      `handle${index + 1}`,
      handle.startsWith('@') ? handle : `@${handle}`,
    ]),
  );

  const guardrails = uniqueLines([
    ...(seed.guardrails ?? []),
    ...banned.map((value) => `Do not sound like: ${value}.`),
  ]);

  const rules = {
    evaluationCriteria: uniqueLines(seed.evaluationCriteria),
    styleDirectives: uniqueLines(seed.styleDirectives),
    systemDirectives: uniqueLines(seed.systemDirectives),
  };

  return {
    audience: seed.audienceHint ? [seed.audienceHint] : [],
    brandId,
    description: `Seeded from harness pack ${seed.id}`,
    examples: {
      avoid,
      good,
    },
    guardrails,
    handles,
    isDefault: true,
    label: `${seed.brandName} harness`,
    platforms: [],
    rules,
    scope: 'brand',
    seedRules: {
      ...rules,
      bannedPhrases: uniqueLines(banned),
      guardrails: uniqueLines(guardrails),
    },
    status: 'active',
    thesis: {
      offers: seed.offer ? [seed.offer] : [],
    },
    voice: {
      bannedPhrases: banned,
    },
  };
}

/**
 * Merge seed examples into an existing profile without wiping operator edits.
 * New seed examples append when not already present (case-insensitive).
 */
export function mergeSeedIntoExistingExamples(
  existing: { avoid?: string[]; good?: string[] } | undefined,
  seed: HarnessPackSeed,
): { avoid: string[]; good: string[] } {
  const existingGood = existing?.good ?? [];
  const existingAvoid = existing?.avoid ?? [];
  const seedGood = (seed.examples ?? []).filter(isUsableExample);
  const seedAvoid = (seed.antiExamples ?? []).filter(isUsableExample);

  const merge = (base: string[], extra: string[]): string[] => {
    const seen = new Set(base.map((item) => item.toLowerCase()));
    const next = [...base];
    for (const item of extra) {
      const key = item.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      next.push(item);
    }
    return next;
  };

  return {
    avoid: merge(existingAvoid, seedAvoid),
    good: merge(existingGood, seedGood),
  };
}

/**
 * The fields a re-seed writes to an existing profile. Lines the previous seed
 * wrote change or go with the seed; every other line stays.
 *
 * Before the seed kept every directive, it filed the first two style directives
 * as the voice style and tone and the system directives as beliefs. Those exact
 * lines now live in `rules`, so the old copies are dropped.
 */
export function mergeSeedIntoExistingProfile(
  existing: Pick<
    IHarnessProfile,
    | 'audience'
    | 'description'
    | 'examples'
    | 'guardrails'
    | 'handles'
    | 'label'
    | 'rules'
    | 'seedRules'
    | 'thesis'
    | 'voice'
  >,
  seed: HarnessPackSeed,
  payload: Omit<HarnessProfileSeedPayload, 'seedRules'>,
  seedRules: Required<IHarnessProfileSeedRules>,
) {
  const previous = existing.seedRules;
  const legacyStyleKeys = new Set(
    (seed.styleDirectives ?? []).slice(0, 2).map(seedRuleKey),
  );
  const legacyBeliefKeys = new Set(
    (seed.systemDirectives ?? []).map(seedRuleKey),
  );
  const keepVoiceLine = (value: string | undefined): string | undefined =>
    value && legacyStyleKeys.has(seedRuleKey(value)) ? undefined : value;

  return {
    audience:
      payload.audience.length > 0 ? payload.audience : existing.audience,
    description: existing.description ?? payload.description,
    examples: mergeSeedIntoExistingExamples(existing.examples, seed),
    guardrails: reconcileSeedRules(
      existing.guardrails,
      previous?.guardrails,
      seedRules.guardrails,
    ),
    handles: { ...payload.handles, ...existing.handles },
    isDefault: true,
    label: existing.label || payload.label,
    rules: {
      evaluationCriteria: reconcileSeedRules(
        existing.rules?.evaluationCriteria,
        previous?.evaluationCriteria,
        seedRules.evaluationCriteria,
      ),
      styleDirectives: reconcileSeedRules(
        existing.rules?.styleDirectives,
        previous?.styleDirectives,
        seedRules.styleDirectives,
      ),
      systemDirectives: reconcileSeedRules(
        existing.rules?.systemDirectives,
        previous?.systemDirectives,
        seedRules.systemDirectives,
      ),
    },
    thesis: {
      ...existing.thesis,
      beliefs: (existing.thesis?.beliefs ?? []).filter(
        (belief) => !legacyBeliefKeys.has(seedRuleKey(belief)),
      ),
      offers:
        payload.thesis.offers.length > 0
          ? payload.thesis.offers
          : (existing.thesis?.offers ?? []),
    },
    voice: {
      ...existing.voice,
      bannedPhrases: reconcileSeedRules(
        existing.voice?.bannedPhrases,
        previous?.bannedPhrases,
        seedRules.bannedPhrases,
      ),
      style: keepVoiceLine(existing.voice?.style),
      tone: keepVoiceLine(existing.voice?.tone),
    },
  };
}
