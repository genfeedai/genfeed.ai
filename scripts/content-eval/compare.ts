import { readFileSync, writeFileSync } from 'node:fs';
import { readFlag } from './cli';
import { type ContentEvalReport, contentEvalReportSchema } from './contracts';
import { estimate, mean } from './noise/stats';
import { rowScore } from './outliers/analyze';
import { canonicalJson, sha256Digest } from './provenance';
import type { ScoredRow } from './rows';

const identity = (row: ScoredRow) =>
  canonicalJson([
    row.contentKind,
    row.fixtureId,
    row.contestant?.id ?? 'judged-output',
  ]);
const independentCase = (row: ScoredRow) =>
  canonicalJson([row.contentKind, row.fixtureId]);
const instance = (row: ScoredRow) =>
  canonicalJson([identity(row), row.repeatIndex ?? 0]);
const sorted = (values: string[]) => [...values].sort();
function evidenceIdentity(report: ContentEvalReport) {
  return {
    suite: report.suite,
    thresholds: report.thresholds,
    tieBand: report.config.tieBand,
    fixture: report.fixture.digest,
    judges: sorted(report.config.judgeRegistryKeys),
    repeats: report.config.repeats,
    rubrics: report.rubrics
      .map(({ id, version, digest }) => ({ id, version, digest }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    judgeCalls: [
      ...new Set(
        report.calls
          .filter((call) => call.kind === 'judge')
          .map((call) =>
            canonicalJson([
              call.model,
              call.modelVersion,
              call.provider,
              call.settings,
            ]),
          ),
      ),
    ].sort(),
  };
}
function failures(report: ContentEvalReport) {
  return {
    unavailable: report.outcome.rows.filter(
      (row) =>
        row.voidReason !== null ||
        rowScore(row) === null ||
        row.votes.some((vote) => vote.score === null),
    ).length,
    rejected: report.outcome.rows.filter((row) => row.isAccepted === false)
      .length,
    deterministic: report.outcome.rows.reduce(
      (sum, row) =>
        sum + row.deterministicChecks.filter((check) => !check.passed).length,
      0,
    ),
  };
}

/** Compare existing artifacts only. Repeats average within a case before intervals. */
export function compareContentReports(
  baseline: ContentEvalReport,
  candidate: ContentEvalReport,
  tolerance: number,
) {
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 1)
    throw new Error(
      'Tolerance must be explicitly supplied on the 0–1 score scale',
    );
  const reasons: string[] = [];
  for (const report of [baseline, candidate]) {
    if (
      report.dispatcher !== 'live' ||
      !report.modelQualityAssessed ||
      report.aborted !== null
    )
      reasons.push(
        'Stub, aborted or unassessed reports cannot establish non-regression.',
      );
    if (
      !report.calls.some((call) => call.kind === 'judge') ||
      report.calls.some(
        (call) =>
          call.kind === 'judge' &&
          (!call.modelVersion || call.modelVersion === 'unreported'),
      )
    )
      reasons.push('Actual judge provenance is absent.');
  }
  if (
    canonicalJson(evidenceIdentity(baseline)) !==
    canonicalJson(evidenceIdentity(candidate))
  )
    reasons.push(
      'Fixture, rubric, judge model/provider/settings, suite or repeat count changed.',
    );
  const index = (report: ContentEvalReport) => {
    const expectedContestants = report.config.contestants.map(
      (entry) => entry.id,
    );
    const fixtureIds = new Set(report.outcome.rows.map((row) => row.fixtureId));
    if (fixtureIds.size !== report.fixture.rowCount)
      reasons.push(
        'Report coverage does not match the declared fixture row count.',
      );
    for (const contestant of expectedContestants) {
      for (const fixtureId of fixtureIds) {
        const repeats = report.outcome.rows
          .filter(
            (row) =>
              row.contestant?.id === contestant && row.fixtureId === fixtureId,
          )
          .map((row) => row.repeatIndex ?? 0)
          .sort((a, b) => a - b);
        if (
          canonicalJson(repeats) !==
          canonicalJson(
            Array.from({ length: report.config.repeats }, (_, index) => index),
          )
        )
          reasons.push('Declared contestant/case/repeat matrix is incomplete.');
      }
    }
    const rows = new Map<string, ScoredRow>();
    for (const row of report.outcome.rows) {
      const key = instance(row);
      if (rows.has(key))
        throw new Error('Duplicate case/contestant/repeat row');
      rows.set(key, row);
    }
    return rows;
  };
  const before = index(baseline);
  const after = index(candidate);
  const keys = new Set([...before.keys(), ...after.keys()]);
  if (
    keys.size === 0 ||
    before.size !== after.size ||
    [...keys].some((key) => !before.has(key) || !after.has(key))
  )
    reasons.push(
      'Case coverage differs or is empty; unmatched cases are not dropped.',
    );
  const byCase = new Map<string, { before: number[]; after: number[] }>();
  const byKind = new Map<
    string,
    Map<string, { before: number[]; after: number[] }>
  >();
  for (const key of keys) {
    const one = before.get(key);
    const two = after.get(key);
    if (!one || !two) continue;
    if (
      one.rubricVersion !== two.rubricVersion ||
      canonicalJson(
        sorted(one.deterministicChecks.map((check) => check.id)),
      ) !==
        canonicalJson(sorted(two.deterministicChecks.map((check) => check.id)))
    )
      reasons.push(
        'Per-case rubric or deterministic check definitions differ.',
      );
    const a = rowScore(one);
    const b = rowScore(two);
    if (
      a === null ||
      b === null ||
      one.voidReason !== null ||
      two.voidReason !== null ||
      one.votes.some((vote) => vote.score === null) ||
      two.votes.some((vote) => vote.score === null)
    ) {
      reasons.push(
        'Some matched rows have unavailable judgments; score comparisons are incomplete.',
      );
      continue;
    }
    const id = independentCase(one);
    const entry = byCase.get(id) ?? { before: [], after: [] };
    entry.before.push(a);
    entry.after.push(b);
    byCase.set(id, entry);
    for (const sliceKey of [
      `kind:${one.contentKind}`,
      `contestant:${one.contestant?.id ?? 'judged-output'}`,
    ]) {
      const slice = byKind.get(sliceKey) ?? new Map();
      const item = slice.get(id) ?? { before: [], after: [] };
      item.before.push(a);
      item.after.push(b);
      slice.set(id, item);
      byKind.set(sliceKey, slice);
    }
  }
  const difference = (cases: typeof byCase) =>
    estimate(
      [...cases.values()].map(
        (entry) => (mean(entry.after) ?? 0) - (mean(entry.before) ?? 0),
      ),
    );
  const result = difference(byCase);
  const slices = [...byKind].map(([contentKind, cases]) => ({
    contentKind,
    difference: difference(cases),
  }));
  const beforeFailures = failures(baseline);
  const afterFailures = failures(candidate);
  const failureRegression =
    afterFailures.unavailable > beforeFailures.unavailable ||
    afterFailures.rejected > beforeFailures.rejected ||
    afterFailures.deterministic > beforeFailures.deterministic;
  const scoreRegression =
    (result.ci95 !== null && result.ci95.upper < -tolerance) ||
    slices.some(
      (slice) =>
        slice.difference.ci95 !== null &&
        slice.difference.ci95.upper < -tolerance,
    );
  const enough =
    result.ci95 !== null &&
    result.ci95.lower >= -tolerance &&
    slices.every(
      (slice) =>
        slice.difference.ci95 !== null &&
        slice.difference.ci95.lower >= -tolerance,
    );
  const status =
    reasons.length > 0
      ? 'inconclusive'
      : failureRegression || scoreRegression
        ? 'regression'
        : enough
          ? 'non-inferior'
          : 'inconclusive';
  return {
    kind: 'content-eval-baseline-comparison',
    schemaVersion: 1,
    status,
    reasons: [...new Set(reasons)],
    tolerance,
    baselineDigest: `sha256:${sha256Digest(canonicalJson(baseline))}`,
    candidateDigest: `sha256:${sha256Digest(canonicalJson(candidate))}`,
    pairedDifference: result,
    slices,
    hasFailureRegression: failureRegression,
    failures: { baseline: beforeFailures, candidate: afterFailures },
    isProductionGate: false,
  };
}

if (import.meta.main) {
  try {
    const baseline = readFlag(process.argv, 'baseline');
    const candidate = readFlag(process.argv, 'candidate');
    const tolerance = readFlag(process.argv, 'tolerance');
    const out = readFlag(process.argv, 'out');
    if (
      !baseline ||
      !candidate ||
      tolerance === undefined ||
      tolerance.trim() === '' ||
      !out
    )
      throw new Error(
        'Use --baseline=report.json --candidate=report.json --tolerance=<0..1> --out=comparison.json',
      );
    const read = (path: string) =>
      contentEvalReportSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    const result = compareContentReports(
      read(baseline),
      read(candidate),
      Number(tolerance),
    );
    writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
    process.exitCode =
      result.status === 'non-inferior'
        ? 0
        : result.status === 'regression'
          ? 1
          : 2;
  } catch (error: unknown) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 2;
  }
}
