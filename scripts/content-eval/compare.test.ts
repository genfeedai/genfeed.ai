import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { compareContentReports } from './compare';
import type { ContentEvalReport } from './contracts';
import { createStubDispatcher } from './dispatchers/stub';
import { runContentEval } from './runner';

let source: ContentEvalReport;
beforeAll(async () => {
  source = (
    await runContentEval({
      createDispatcher: async () => createStubDispatcher(),
      dispatcherKind: 'stub',
      fixturePath: fileURLToPath(
        new URL(
          '../../apps/server/api/test/fixtures/content-evals/ladder/social-post.synthetic.jsonl',
          import.meta.url,
        ),
      ),
      judgeRegistryKeys: ['anthropic/claude-haiku-5-5'],
      // Judge calls reserve 4,096 output tokens each, so 50 credits ran out.
      maxCredits: 200,
      models: ['google/gemini-3.5-flash-lite', 'openai/gpt-6.1-terra'],
      now: new Date('2026-09-26T12:00:00Z'),
      runId: 'comparison-fixture',
      seed: 7,
      suite: 'ladder',
      tieBand: 0.05,
    })
  ).report;
});
// Synthetic reports below exercise offline comparison; no quality evidence is published.
function report(score = 0.8): ContentEvalReport {
  const result = structuredClone(source);
  result.dispatcher = 'live';
  result.modelQualityAssessed = true;
  result.aborted = null;
  for (const row of result.outcome.rows) {
    row.voidReason = null;
    row.isAccepted = true;
    for (const vote of row.votes) vote.score = score;
  }
  return result;
}

describe('baseline report comparison', () => {
  it('requires an explicit tolerance and keeps stub comparisons inconclusive', () => {
    expect(() => compareContentReports(source, source, Number.NaN)).toThrow(
      'Tolerance',
    );
    expect(compareContentReports(source, source, 0.01).status).toBe(
      'inconclusive',
    );
  });
  it('establishes non-inferiority only with a matched interval above the margin', () => {
    const result = compareContentReports(report(), report(), 0.01);
    expect(result.status).toBe('non-inferior');
    expect(result.pairedDifference).toMatchObject({ n: 3, mean: 0 });
    expect(result.slices.length).toBe(3);
  });
  it('reports a matched score regression and rejection counts separately', () => {
    const result = compareContentReports(report(0.9), report(0.5), 0.02);
    expect(result.status).toBe('regression');
    expect(result.pairedDifference.mean).toBeCloseTo(-0.4);
    const rejected = report();
    const first = rejected.outcome.rows[0];
    if (!first) throw new Error('Missing fixture');
    first.isAccepted = false;
    expect(compareContentReports(report(), rejected, 0.01)).toMatchObject({
      status: 'regression',
      hasFailureRegression: true,
    });
  });
  it('does not drop missing cases or turn unavailable judgments into zero', () => {
    const candidate = report();
    candidate.outcome.rows.pop();
    expect(compareContentReports(report(), candidate, 0.01).status).toBe(
      'inconclusive',
    );
    const unavailable = report();
    const row = unavailable.outcome.rows[0];
    if (!row) throw new Error('Missing fixture');
    row.voidReason = 'provider unavailable';
    row.votes.forEach((vote) => {
      vote.score = null;
    });
    const result = compareContentReports(report(), unavailable, 0.01);
    expect(result.status).toBe('inconclusive');
    expect(result.failures.candidate.unavailable).toBe(1);
    expect(result.hasFailureRegression).toBe(true);
  });
  it('rejects changed fixture, rubric and judge settings, plus duplicate rows', () => {
    const candidate = report();
    candidate.fixture.digest = `sha256:${'a'.repeat(64)}`;
    expect(compareContentReports(report(), candidate, 0.01).status).toBe(
      'inconclusive',
    );
    const duplicate = report();
    const first = duplicate.outcome.rows[0];
    if (!first) throw new Error('Missing fixture');
    duplicate.outcome.rows.push(first);
    expect(() => compareContentReports(report(), duplicate, 0.01)).toThrow(
      'Duplicate',
    );
    const changed = report();
    const call = changed.calls.find((entry) => entry.kind === 'judge');
    if (!call) throw new Error('Missing judge call');
    call.modelVersion = 'different';
    expect(compareContentReports(report(), changed, 0.01).status).toBe(
      'inconclusive',
    );
  });
  it('averages repeats and contestants within independent cases', () => {
    const repeated = report();
    repeated.config.repeats = 3;
    const rows = repeated.outcome.rows;
    repeated.outcome.rows = rows.flatMap((row) =>
      [0, 1, 2].map((repeatIndex) => ({
        ...structuredClone(row),
        repeatIndex,
      })),
    );
    const result = compareContentReports(repeated, repeated, 0.01);
    expect(result.status).toBe('non-inferior');
    expect(result.pairedDifference.n).toBe(3);
    expect(result.slices.every((slice) => slice.difference.n === 3)).toBe(true);
  });
  it('does not call an interval overlapping the margin a pass', () => {
    const candidate = report();
    candidate.outcome.rows.forEach((row, index) => {
      row.votes.forEach((vote) => {
        vote.score = index < 2 ? 0.3 : 1;
      });
    });
    const result = compareContentReports(report(), candidate, 0.01);
    expect(result.status).toBe('inconclusive');
  });
});
