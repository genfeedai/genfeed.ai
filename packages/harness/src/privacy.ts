import type { ContentHarnessBrief } from './types';

/**
 * The brief a client may read. Lines and sources that only private
 * contributions supplied are removed; the ids and versions of the private
 * packs that applied stay in `privacy.packs`. Generation and the save check
 * use the full brief on the server and never call this.
 */
export function redactPrivateBrief(
  brief: ContentHarnessBrief,
): ContentHarnessBrief {
  const privacy = brief.privacy;
  if (!privacy) {
    return brief;
  }

  const hidden = new Set(privacy.lines);
  const hiddenSources = new Set(privacy.sourceIds);
  const keep = (lines: string[]) =>
    lines.filter((line) => !hidden.has(line.trim()));

  return {
    ...brief,
    evaluationCriteria: keep(brief.evaluationCriteria),
    guardrails: keep(brief.guardrails),
    privacy: { lines: [], packs: privacy.packs, sourceIds: [] },
    providerHints: keep(brief.providerHints),
    sources: brief.sources.filter((source) => !hiddenSources.has(source.id)),
    styleDirectives: keep(brief.styleDirectives),
    systemDirectives: keep(brief.systemDirectives),
    ...(brief.visualDirections
      ? { visualDirections: keep(brief.visualDirections) }
      : {}),
  };
}
