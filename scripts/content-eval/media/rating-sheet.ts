import { z } from 'zod';
import type { MediaLadderSection, MediaMatchRecord } from './contracts';
import { mediumSchema } from './contracts';

/**
 * Human pair ratings for judged media matches. One sheet shape serves the
 * #3470 grid anchors and the media golden set #4924 needs to report the
 * vision panel's agreement with humans (≥ 50 image and ≥ 20 video pairs).
 * Rows carry artifact references, never signed URLs, so a sheet of synthetic
 * tasks can be shared; a sheet from private tasks stays private.
 */

export const pairRatingSchema = z.object({
  matchId: z.string(),
  runId: z.string().optional(),
  split: z.enum(['calibration', 'holdout']).nullable().optional(),
  independentRatings: z
    .array(
      z.object({
        reviewerId: z.string().min(1),
        choice: z.enum(['a', 'b', 'tie']),
      }),
    )
    .optional(),
  isAdjudicated: z.boolean().optional(),
  severeDefects: z
    .object({ a: z.boolean(), b: z.boolean() })
    .nullable()
    .optional(),
  taskId: z.string(),
  medium: mediumSchema,
  /** Grouping the report needs (the #3470 cohort); null otherwise. */
  cohort: z.string().nullable(),
  aArtifact: z.string(),
  bArtifact: z.string(),
  /** Filled by the reviewer, looking at the pair exactly as judges saw it. */
  humanChoice: z.enum(['a', 'b', 'tie']).nullable(),
  note: z.string().nullable().default(null),
});

export type PairRating = z.infer<typeof pairRatingSchema>;

export interface JudgeHumanAgreement {
  rated: number;
  comparable: number;
  agreement: number | null;
}

/** Every match the panel actually judged, as an unrated sheet. */
export function buildPairRatingSheet(
  section: MediaLadderSection,
  cohortOf: (taskId: string) => string | null = () => null,
  runId?: string,
): PairRating[] {
  return section.matches
    .filter((record) => record.votes.length > 0)
    .map((record) =>
      pairRatingSchema.parse({
        runId,
        split: null,
        severeDefects: null,
        aArtifact: record.match.a.artifactUrl,
        bArtifact: record.match.b.artifactUrl,
        cohort: cohortOf(record.match.taskId),
        humanChoice: null,
        matchId: record.match.id,
        medium: record.medium,
        taskId: record.match.taskId,
      }),
    );
}

/** Failed or incomplete panels are not human ties. */
export function comparablePanelChoice(
  record: MediaMatchRecord,
): 'a' | 'b' | 'tie' | null {
  if (
    record.votes.length < 3 ||
    record.votes.some((vote) => vote.error !== null || vote.rawChoice === null)
  )
    return null;
  if (record.match.verdict === 'a' || record.match.verdict === 'b')
    return record.match.verdict;
  return record.votes.filter((vote) => vote.rawChoice === 'tie').length >
    record.votes.length / 2
    ? 'tie'
    : null;
}

export function ratingMatchesRecord(
  rating: PairRating,
  record: MediaMatchRecord,
): boolean {
  return (
    rating.matchId === record.match.id &&
    rating.taskId === record.match.taskId &&
    rating.medium === record.medium &&
    rating.aArtifact === record.match.a.artifactUrl &&
    rating.bArtifact === record.match.b.artifactUrl
  );
}

export function scoreJudgeHumanAgreement(
  section: MediaLadderSection,
  ratings: readonly PairRating[],
): JudgeHumanAgreement {
  const rated = ratings.filter((rating) => rating.humanChoice !== null);
  const comparable = rated.flatMap((rating) => {
    const record = section.matches.find((entry) =>
      ratingMatchesRecord(rating, entry),
    );
    const choice = record && comparablePanelChoice(record);
    return choice ? [{ human: rating.humanChoice, choice }] : [];
  });
  return {
    agreement:
      comparable.length > 0
        ? comparable.filter((pair) => pair.human === pair.choice).length /
          comparable.length
        : null,
    comparable: comparable.length,
    rated: rated.length,
  };
}
