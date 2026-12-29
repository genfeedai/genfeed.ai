import {
  CAPTION_OPENING_MIN_CREATORS,
  type CaptionOpeningGroup,
  type CaptionOpeningType,
  type OutlierNiche,
} from '@genfeedai/contracts/interfaces';
import {
  classifyCaptionOpening,
  postMatchesOutlierNiche,
} from '@genfeedai/helpers';

export interface NicheCandidate {
  id: string;
  captionExcerpt: string | null;
  hashtags: string[];
  creator: { id: string; handle: string; nicheTags: string[] };
  countsReadAt: Date;
  outlierRatio: number;
  url: string;
}

/** Start with the database's capped multiple, views and id order. Stable sort
 * preserves it inside each evidence and freshness band, before pagination. */
export function rankNichePosts(
  rows: readonly NicheCandidate[],
  niches: readonly OutlierNiche[],
  freshSince: Date,
) {
  return rows
    .map((row) => {
      const eligible = niches.filter((niche) =>
        row.creator.nicheTags.includes(niche),
      );
      const evidence = eligible.find((niche) =>
        postMatchesOutlierNiche(niche, row.captionExcerpt, row.hashtags),
      );
      return {
        matchedNiche: evidence ?? eligible[0] ?? null,
        nicheMatch: evidence ? ('post' as const) : ('creator' as const),
        row,
      };
    })
    .sort(
      (a, b) =>
        Number(b.nicheMatch === 'post') - Number(a.nicheMatch === 'post') ||
        Number(b.row.countsReadAt >= freshSince) -
          Number(a.row.countsReadAt >= freshSince),
    );
}

export function medianMultiple(multiples: readonly number[]): number {
  const sorted = [...multiples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** All matching posts contribute to the median. Each creator supplies at most
 * one example and one vote toward the minimum, regardless of posting volume. */
export function summarizeCaptionOpenings(
  ranked: ReturnType<typeof rankNichePosts>,
): CaptionOpeningGroup[] {
  const groups = new Map<
    CaptionOpeningType,
    {
      formula: string;
      creators: Set<string>;
      examples: CaptionOpeningGroup['examples'];
      multiples: number[];
      oldestCountsReadAt: string;
      newestCountsReadAt: string;
    }
  >();
  for (const { nicheMatch, row } of ranked) {
    if (nicheMatch !== 'post' || !row.captionExcerpt) continue;
    const opening = classifyCaptionOpening(row.captionExcerpt);
    if (!opening) continue;
    const date = row.countsReadAt.toISOString();
    let group = groups.get(opening.type);
    if (!group) {
      group = {
        creators: new Set(),
        examples: [],
        formula: opening.formula,
        multiples: [],
        newestCountsReadAt: date,
        oldestCountsReadAt: date,
      };
      groups.set(opening.type, group);
    }
    group.multiples.push(row.outlierRatio);
    if (date < group.oldestCountsReadAt) group.oldestCountsReadAt = date;
    if (date > group.newestCountsReadAt) group.newestCountsReadAt = date;
    if (!group.creators.has(row.creator.id) && group.examples.length < 3) {
      group.examples.push({
        caption: row.captionExcerpt,
        countsReadAt: date,
        creator: row.creator.handle,
        id: row.id,
        multiple: row.outlierRatio,
        url: row.url,
      });
    }
    group.creators.add(row.creator.id);
  }

  const result: CaptionOpeningGroup[] = [];
  for (const [type, { creators, multiples, ...details }] of groups) {
    if (creators.size < CAPTION_OPENING_MIN_CREATORS) continue;
    result.push({
      ...details,
      creatorCount: creators.size,
      medianMultiple: medianMultiple(multiples),
      type,
    });
  }
  return result.sort(
    (a, b) =>
      b.creatorCount - a.creatorCount || b.medianMultiple - a.medianMultiple,
  );
}
