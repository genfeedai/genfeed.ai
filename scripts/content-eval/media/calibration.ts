import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { computeScoringSurface } from '../calibration/scoring-surface';
import { cohensKappa } from '../calibration/statistics';
import { readFlag } from '../cli';
import { type ContentEvalReport, contentEvalReportSchema } from '../contracts';
import { canonicalJson, sha256Digest } from '../provenance';
import {
  MEDIA_PREPROCESSING_VERSION,
  MEDIA_RUBRIC_VERSION,
  type MediaMatchRecord,
} from './contracts';
import { meanAdherence } from './judge';
import {
  comparablePanelChoice,
  type PairRating,
  pairRatingSchema,
  ratingMatchesRecord,
} from './rating-sheet';
import { mediaReportSchema } from './report';
import {
  ACCEPTED_ADHERENCE_THRESHOLD,
  collectAnswerAdherence,
} from './run-media-ladder';

// Project acceptance targets; these are not universal industry standards.
export const MEDIA_CALIBRATION_POLICY = {
  imageHoldoutPairs: 50,
  videoHoldoutPairs: 20,
  minKappa: 0.6,
  minHumanKappa: 0.6,
  minReversedPairs: 20,
  maxPositionFlipRate: 0.05,
  minSevereExamples: 5,
  maxSevereFalseApprovalRate: 0,
} as const;
const metricSchema = z.object({
  subject: z.string(),
  comparable: z.number().int().nonnegative(),
  kappa: z.number().nullable(),
  agreement: z.number().nullable(),
  reversedPairs: z.number().int().nonnegative(),
  positionFlipRate: z.number().nullable(),
  severeExamples: z.number().int().nonnegative(),
  severeFalseApprovalRate: z.number().nullable(),
});
export const mediaCalibrationSummarySchema = z.object({
  kind: z.literal('media-human-calibration'),
  schemaVersion: z.literal(1),
  medium: z.enum(['image', 'video']),
  rubricVersion: z.string(),
  preprocessingVersion: z.string(),
  scoringSurfaceDigest: z.string(),
  judgeIds: z.array(z.string()),
  modelVersions: z.record(z.string(), z.array(z.string())),
  evidenceDigest: z.string(),
  rated: z.number().int().nonnegative(),
  unavailable: z.number().int().nonnegative(),
  metrics: z.array(metricSchema),
  humanAgreementKappa: z.number().nullable(),
  isDecisionGrade: z.boolean(),
  reasons: z.array(z.string()),
});
type Choice = 'a' | 'b' | 'tie';
const category = (choice: Choice) => ({ a: 0, b: 1, tie: 2 })[choice];
interface Observation {
  rating: PairRating;
  record: MediaMatchRecord;
}
const reverse = (choice: Choice): Choice =>
  choice === 'tie' ? 'tie' : choice === 'a' ? 'b' : 'a';

function metric(subject: string, observations: Observation[]) {
  const choiceOf = (record: MediaMatchRecord): Choice | null =>
    subject === 'panel'
      ? comparablePanelChoice(record)
      : (record.votes.find(
          (vote) => vote.vote.judgeModelId === subject && vote.error === null,
        )?.rawChoice ?? null);
  const comparable = observations.flatMap(({ rating, record }) => {
    const choice = choiceOf(record);
    return choice && rating.humanChoice ? [{ rating, record, choice }] : [];
  });
  // Repeated orderings of the same artifacts are one independent held-out pair.
  const pairKey = (record: MediaMatchRecord) =>
    canonicalJson([
      record.match.taskId,
      [record.match.a.artifactUrl, record.match.b.artifactUrl].sort(),
    ]);
  const groups = new Map<string, typeof comparable>();
  for (const observation of comparable) {
    const key = pairKey(observation.record);
    groups.set(key, [...(groups.get(key) ?? []), observation]);
  }
  const independent = [...groups.values()].flatMap((group) =>
    group[0] ? [group[0]] : [],
  );
  let reversedPairs = 0;
  let flips = 0;
  for (const group of groups.values()) {
    const first = group[0];
    if (!first) continue;
    const swapped = group.find(
      (other) =>
        other.record.match.a.artifactUrl === first.record.match.b.artifactUrl &&
        other.record.match.b.artifactUrl === first.record.match.a.artifactUrl,
    );
    if (swapped) {
      reversedPairs++;
      if (swapped.choice !== reverse(first.choice)) flips++;
    }
  }
  let severeExamples = 0;
  let falseApprovals = 0;
  for (const { rating, record } of independent) {
    if (!rating.severeDefects) continue;
    for (const side of ['a', 'b'] as const) {
      if (!rating.severeDefects[side]) continue;
      severeExamples++;
      const votes = record.votes.filter(
        (vote) => subject === 'panel' || vote.vote.judgeModelId === subject,
      );
      const vote = votes[0];
      const measured =
        subject === 'panel'
          ? collectAnswerAdherence([{ ...record, votes }]).get(
              `${record.match.taskId}|${record.match[side].contestantId}`,
            )
          : vote?.dimensions && vote.error === null
            ? (meanAdherence(
                { ...vote.dimensions, choice: 'tie', rationale: '-' },
                side,
              ) ?? undefined)
            : undefined;
      if (measured !== undefined && measured >= ACCEPTED_ADHERENCE_THRESHOLD)
        falseApprovals++;
    }
  }
  return {
    subject,
    comparable: independent.length,
    kappa: cohensKappa(
      independent.map(
        ({ rating, choice }) =>
          [category(rating.humanChoice as Choice), category(choice)] as const,
      ),
      3,
      'unweighted',
    ),
    agreement: independent.length
      ? independent.filter(
          ({ rating, choice }) => rating.humanChoice === choice,
        ).length / independent.length
      : null,
    reversedPairs,
    positionFlipRate: reversedPairs ? flips / reversedPairs : null,
    severeExamples,
    severeFalseApprovalRate: severeExamples
      ? falseApprovals / severeExamples
      : null,
  };
}

/** Offline only: consumes existing reports and human labels, never calls a model. */
export function calibrateMedia(
  reports: readonly ContentEvalReport[],
  ratings: readonly PairRating[],
) {
  if (!reports.length) throw new Error('At least one media report is required');
  const sections = reports.map(
    (report) => mediaReportSchema.parse(report.media).ladder,
  );
  const first = sections[0];
  if (!first) throw new Error('Missing media section');
  const judgeIds = first.judges.map((judge) => judge.modelId).sort();
  const reasons: string[] = [];
  const expectedSurface = computeScoringSurface().vision.digest;
  for (const [index, section] of sections.entries()) {
    const report = reports[index];
    if (
      report?.suite !== 'media-ladder' ||
      report.dispatcher !== 'live' ||
      !report.modelQualityAssessed ||
      report.aborted !== null ||
      section.isAborted
    )
      reasons.push(
        'Source evidence is stubbed, aborted or not a live media ladder.',
      );
    if (
      section.medium !== first.medium ||
      canonicalJson(section.judges.map((judge) => judge.modelId).sort()) !==
        canonicalJson(judgeIds)
    )
      throw new Error(
        'Calibration reports must share the same medium and judge panel',
      );
    if (
      section.rubricVersion !== MEDIA_RUBRIC_VERSION ||
      section.preprocessingVersion !== MEDIA_PREPROCESSING_VERSION ||
      section.scoringSurfaceDigest !== expectedSurface
    )
      reasons.push(
        'Source scoring or preprocessing identity is absent or stale.',
      );
  }
  const modelVersions: Record<string, string[]> = {};
  for (const judge of judgeIds) {
    const votes = sections.flatMap((section) =>
      section.matches.flatMap((record) =>
        record.votes.filter(
          (vote) => vote.vote.judgeModelId === judge && vote.error === null,
        ),
      ),
    );
    modelVersions[judge] = [
      ...new Set(
        votes.flatMap((vote) => (vote.modelVersion ? [vote.modelVersion] : [])),
      ),
    ].sort();
    if (
      !votes.length ||
      votes.some(
        (vote) => !vote.modelVersion || vote.modelVersion === 'unreported',
      )
    )
      reasons.push(`Missing actual model version for ${judge}.`);
    if (modelVersions[judge]?.length !== 1)
      reasons.push(`Mixed or absent model versions for ${judge}.`);
  }
  const observations: Observation[] = [];
  const seen = new Set<string>();
  const taskSplits = new Map<string, string>();
  for (const rating of ratings) {
    if (rating.humanChoice === null) continue;
    const candidates = reports.flatMap((report, index) =>
      rating.runId && report.runId !== rating.runId
        ? []
        : (sections[index]?.matches ?? [])
            .filter((record) => ratingMatchesRecord(rating, record))
            .map((record) => ({ record, report })),
    );
    if (candidates.length !== 1)
      throw new Error(
        'A human rating must identify exactly one source match, including shown artifact order and runId',
      );
    const source = candidates[0];
    if (!source) continue;
    const key = canonicalJson([source.report.runId, rating.matchId]);
    if (seen.has(key)) throw new Error('Duplicate human rating for a match');
    seen.add(key);
    const previousSplit = taskSplits.get(rating.taskId);
    if (previousSplit && previousSplit !== rating.split)
      throw new Error(
        'A task cannot appear in both calibration and holdout splits',
      );
    if (rating.split) taskSplits.set(rating.taskId, rating.split);
    if (rating.split === 'holdout')
      observations.push({ rating, record: source.record });
  }
  // Distinct artifacts from one task are correlated: sample floors count task IDs.
  const humanPairs: Array<readonly [number, number]> = [];
  const humanTasks = new Set<string>();
  let humanRaterPair: string | null = null;
  for (const { rating } of observations) {
    const independent = rating.independentRatings ?? [];
    if (
      new Set(independent.map((entry) => entry.reviewerId)).size !==
      independent.length
    )
      throw new Error('Independent human raters must be distinct');
    const [one, two] = [...independent].sort((a, b) =>
      a.reviewerId.localeCompare(b.reviewerId),
    );
    if (!one || !two) {
      reasons.push(
        'Held-out pairs require at least two independent human ratings.',
      );
      continue;
    }
    if (one.choice !== two.choice && !rating.isAdjudicated)
      reasons.push('Human disagreements require adjudication.');
    if (
      one.choice === two.choice &&
      rating.humanChoice !== one.choice &&
      !rating.isAdjudicated
    )
      reasons.push('Consensus differs from independent human ratings.');
    const raterPair = canonicalJson([one.reviewerId, two.reviewerId]);
    if (humanRaterPair !== null && humanRaterPair !== raterPair)
      reasons.push(
        'Human kappa requires a consistent pair of independent raters.',
      );
    humanRaterPair ??= raterPair;
    if (!humanTasks.has(rating.taskId)) {
      humanPairs.push([category(one.choice), category(two.choice)]);
      humanTasks.add(rating.taskId);
    }
  }
  const humanAgreementKappa = cohensKappa(humanPairs, 3, 'unweighted');
  if (
    humanAgreementKappa === null ||
    humanAgreementKappa < MEDIA_CALIBRATION_POLICY.minHumanKappa
  )
    reasons.push('Human inter-rater agreement is insufficient.');
  const heldoutTasks = new Set(observations.map(({ rating }) => rating.taskId))
    .size;
  const floor =
    first.medium === 'image'
      ? MEDIA_CALIBRATION_POLICY.imageHoldoutPairs
      : MEDIA_CALIBRATION_POLICY.videoHoldoutPairs;
  if (heldoutTasks < floor)
    reasons.push(
      `Need at least ${floor} independent held-out tasks; found ${heldoutTasks}.`,
    );
  if (observations.some(({ rating }) => !rating.severeDefects))
    reasons.push('Held-out severe-defect annotations are incomplete.');
  const metrics = ['panel', ...judgeIds].map((subject) =>
    metric(subject, observations),
  );
  for (const result of metrics) {
    if (
      result.comparable < floor ||
      result.kappa === null ||
      result.kappa < MEDIA_CALIBRATION_POLICY.minKappa
    )
      reasons.push(
        `${result.subject}: insufficient agreement or comparable pairs.`,
      );
    if (
      result.reversedPairs < MEDIA_CALIBRATION_POLICY.minReversedPairs ||
      result.positionFlipRate === null ||
      result.positionFlipRate > MEDIA_CALIBRATION_POLICY.maxPositionFlipRate
    )
      reasons.push(
        `${result.subject}: reversed-order evidence is insufficient or fails.`,
      );
    if (
      result.severeExamples < MEDIA_CALIBRATION_POLICY.minSevereExamples ||
      result.severeFalseApprovalRate === null ||
      result.severeFalseApprovalRate >
        MEDIA_CALIBRATION_POLICY.maxSevereFalseApprovalRate
    )
      reasons.push(
        `${result.subject}: severe-defect evidence is insufficient or fails.`,
      );
  }
  // Frame-only video judgments cannot calibrate audio or temporal approval.
  if (first.medium === 'video')
    reasons.push(
      'Sampled-frame video judging does not establish full audio/temporal coverage.',
    );
  return mediaCalibrationSummarySchema.parse({
    kind: 'media-human-calibration',
    schemaVersion: 1,
    medium: first.medium,
    rubricVersion: MEDIA_RUBRIC_VERSION,
    preprocessingVersion: MEDIA_PREPROCESSING_VERSION,
    scoringSurfaceDigest: expectedSurface,
    judgeIds,
    modelVersions,
    evidenceDigest: `sha256:${sha256Digest(canonicalJson({ reports, ratings }))}`,
    rated: ratings.filter((rating) => rating.humanChoice !== null).length,
    unavailable: observations.filter(
      ({ record }) => comparablePanelChoice(record) === null,
    ).length,
    metrics,
    humanAgreementKappa,
    isDecisionGrade: reasons.length === 0,
    reasons: [...new Set(reasons)],
  });
}

if (import.meta.main) {
  try {
    const reportPaths = readFlag(process.argv, 'reports')?.split(',') ?? [];
    const ratingsPath = readFlag(process.argv, 'ratings');
    const out = readFlag(process.argv, 'out');
    if (!reportPaths.length || !ratingsPath || !out)
      throw new Error(
        'Use --reports=report.json[,swapped.json] --ratings=ratings.json --out=summary.json',
      );
    const reports = reportPaths.map((path) =>
      contentEvalReportSchema.parse(JSON.parse(readFileSync(path, 'utf8'))),
    );
    const ratings = pairRatingSchema
      .array()
      .parse(JSON.parse(readFileSync(ratingsPath, 'utf8')));
    writeFileSync(
      out,
      `${JSON.stringify(calibrateMedia(reports, ratings), null, 2)}\n`,
    );
  } catch (error: unknown) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
