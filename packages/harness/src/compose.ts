import type { HarnessPackRegistry } from '@genfeedai/contracts/interfaces/ai/harness-pack-registry.interface';
import {
  contributionRuleLines,
  dropCoveredDefaults,
  RULE_AUTHORITY_DIRECTIVE,
} from './rules';
import type {
  ComposeContentHarnessBriefOptions,
  ContentHarnessBrief,
  ContentHarnessBriefPrivacy,
  ContentHarnessContribution,
  ContentHarnessInput,
  ContentHarnessPack,
  ContentHarnessSurface,
} from './types';

export function isHarnessPackForSurface(
  pack: Pick<ContentHarnessPack, 'surfaces'>,
  surface: ContentHarnessSurface | undefined,
): boolean {
  return !surface || !pack.surfaces || pack.surfaces.includes(surface);
}

function mergeUnique(
  target: string[],
  values: string[] | undefined,
  seen: Set<string>,
): void {
  if (!values) {
    return;
  }

  for (const value of values) {
    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    target.push(normalized);
  }
}

function mergeContribution(
  aggregate: ContentHarnessContribution,
  contribution: ContentHarnessContribution,
): ContentHarnessContribution {
  const systemSeen = new Set(aggregate.systemDirectives ?? []);
  const styleSeen = new Set(aggregate.styleDirectives ?? []);
  const guardrailSeen = new Set(aggregate.guardrails ?? []);
  const criteriaSeen = new Set(aggregate.evaluationCriteria ?? []);
  const hintSeen = new Set(aggregate.providerHints ?? []);
  const sourceIds = new Set(
    (aggregate.sources ?? []).map((source) => source.id),
  );

  const visualSeen = new Set(aggregate.visualDirections ?? []);

  const next: ContentHarnessContribution = {
    evaluationCriteria: [...(aggregate.evaluationCriteria ?? [])],
    guardrails: [...(aggregate.guardrails ?? [])],
    providerHints: [...(aggregate.providerHints ?? [])],
    sources: [...(aggregate.sources ?? [])],
    styleDirectives: [...(aggregate.styleDirectives ?? [])],
    systemDirectives: [...(aggregate.systemDirectives ?? [])],
    visualDirections: [...(aggregate.visualDirections ?? [])],
    palette: [...(aggregate.palette ?? [])],
  };

  mergeUnique(
    next.systemDirectives ?? [],
    contribution.systemDirectives,
    systemSeen,
  );
  mergeUnique(
    next.styleDirectives ?? [],
    contribution.styleDirectives,
    styleSeen,
  );
  mergeUnique(
    next.visualDirections ?? [],
    contribution.visualDirections,
    visualSeen,
  );
  const paletteSeen = new Set(
    (next.palette ?? []).map((color) => color.hex.toUpperCase()),
  );
  for (const color of contribution.palette ?? []) {
    const key = color.hex.toUpperCase();
    if (!paletteSeen.has(key)) {
      paletteSeen.add(key);
      next.palette?.push(color);
    }
  }
  mergeUnique(next.guardrails ?? [], contribution.guardrails, guardrailSeen);
  mergeUnique(
    next.evaluationCriteria ?? [],
    contribution.evaluationCriteria,
    criteriaSeen,
  );
  mergeUnique(next.providerHints ?? [], contribution.providerHints, hintSeen);

  for (const source of contribution.sources ?? []) {
    if (sourceIds.has(source.id)) {
      continue;
    }
    sourceIds.add(source.id);
    next.sources?.push(source);
  }

  return next;
}

function contributionLines(contribution: ContentHarnessContribution): string[] {
  return [
    ...(contribution.systemDirectives ?? []),
    ...(contribution.styleDirectives ?? []),
    ...(contribution.visualDirections ?? []),
    ...(contribution.guardrails ?? []),
    ...(contribution.evaluationCriteria ?? []),
    ...(contribution.providerHints ?? []),
  ]
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Tells which lines and sources only private contributions supplied. */
class PrivacyTracker {
  private readonly privateLines = new Set<string>();
  private readonly publicLines = new Set<string>();
  private readonly privateSources = new Set<string>();
  private readonly publicSources = new Set<string>();
  readonly packs: Array<{ id: string; version: string }> = [];

  add(contribution: ContentHarnessContribution, isPrivate: boolean): void {
    const lines = isPrivate ? this.privateLines : this.publicLines;
    for (const line of contributionLines(contribution)) lines.add(line);
    const sources = isPrivate ? this.privateSources : this.publicSources;
    for (const source of contribution.sources ?? []) sources.add(source.id);
  }

  result(): ContentHarnessBriefPrivacy | undefined {
    const lines = [...this.privateLines].filter(
      (line) => !this.publicLines.has(line),
    );
    const sourceIds = [...this.privateSources].filter(
      (id) => !this.publicSources.has(id),
    );
    if (lines.length === 0 && sourceIds.length === 0 && !this.packs.length) {
      return undefined;
    }
    return { lines, packs: this.packs, sourceIds };
  }
}

function hasContribution(contribution: ContentHarnessContribution): boolean {
  return (
    [
      contribution.systemDirectives,
      contribution.styleDirectives,
      contribution.visualDirections,
      contribution.guardrails,
      contribution.evaluationCriteria,
      contribution.providerHints,
    ].some((values) => values?.some((value) => value.trim().length > 0)) ||
    (contribution.sources?.length ?? 0) > 0 ||
    (contribution.palette?.length ?? 0) > 0
  );
}

export async function composeContentHarnessBrief(
  registry: HarnessPackRegistry<ContentHarnessPack>,
  input: ContentHarnessInput,
  options?: ComposeContentHarnessBriefOptions,
): Promise<ContentHarnessBrief> {
  let aggregate: ContentHarnessContribution = {
    evaluationCriteria: [],
    guardrails: [],
    providerHints: [],
    sources: [],
    styleDirectives: [],
    systemDirectives: [],
  };

  const privacy = new PrivacyTracker();
  if (input.identityContribution) {
    privacy.add(
      input.identityContribution,
      input.identityContribution.isPrivate === true,
    );
    aggregate = mergeContribution(aggregate, input.identityContribution);
  }

  const packs = registry
    .list()
    .filter((pack) => isHarnessPackForSurface(pack, options?.surface));
  const appliedPacks: string[] = [];
  const authorityLines = contributionRuleLines(input.identityContribution);
  for (const pack of packs) {
    if (!pack.contribute) {
      continue;
    }

    const contribution = dropCoveredDefaults(
      await pack.contribute(input),
      authorityLines,
    );
    const isPrivate =
      pack.isPrivate === true || contribution.isPrivate === true;
    privacy.add(contribution, isPrivate);
    if (hasContribution(contribution)) {
      appliedPacks.push(pack.id);
      if (isPrivate) {
        privacy.packs.push({ id: pack.id, version: pack.version });
      }
    }
    aggregate = mergeContribution(aggregate, contribution);
  }

  if (input.learningContribution) {
    privacy.add(
      input.learningContribution,
      input.learningContribution.isPrivate === true,
    );
    aggregate = mergeContribution(aggregate, input.learningContribution);
  }

  const briefPrivacy = privacy.result();
  return {
    ...(briefPrivacy ? { privacy: briefPrivacy } : {}),
    appliedPacks,
    evaluationCriteria: aggregate.evaluationCriteria ?? [],
    ruleAuthority: RULE_AUTHORITY_DIRECTIVE,
    guardrails: aggregate.guardrails ?? [],
    metadata: {
      ...(input.learningDecisionId
        ? { learningDecisionId: input.learningDecisionId }
        : {}),
      brandId: input.brandId,
      brandName: input.brandName,
      contentType: input.intent.contentType,
      objective: input.intent.objective,
      platform: input.intent.platform,
    },
    packs: packs.map((pack) => pack.id),
    receipts: {
      ...(input.brandOsRevisionId
        ? {
            brandOs: 'approved' as const,
            brandOsRevisionId: input.brandOsRevisionId,
          }
        : { brandOs: 'none' as const }),
      ...(input.harnessProfileId
        ? {
            harnessProfileId: input.harnessProfileId,
            ...(input.harnessProfileRevision !== undefined
              ? { harnessProfileRevision: input.harnessProfileRevision }
              : {}),
          }
        : {}),
    },
    providerHints: aggregate.providerHints ?? [],
    sources: aggregate.sources ?? [],
    styleDirectives: aggregate.styleDirectives ?? [],
    systemDirectives: aggregate.systemDirectives ?? [],
    ...(aggregate.visualDirections?.length
      ? { visualDirections: aggregate.visualDirections }
      : {}),
    ...(aggregate.palette?.length ? { palette: aggregate.palette } : {}),
  };
}
