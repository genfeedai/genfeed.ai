import { beforeAll, describe, expect, it } from 'vitest';
import type { ContentEvalReport } from '../contracts';
import { createStubDispatcher } from '../dispatchers/stub';
import { runContentEval } from '../runner';
import { calibrateMedia } from './calibration';
import { meanAdherence } from './judge';
import {
  buildPairRatingSheet,
  type PairRating,
  scoreJudgeHumanAgreement,
} from './rating-sheet';
import { mediaReportSchema } from './report';

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Missing test fixture');
  return value;
}
let source: ContentEvalReport;
beforeAll(async () => {
  source = (
    await runContentEval({
      argv: ['--task-set=bench'],
      createDispatcher: async () => createStubDispatcher(),
      dispatcherKind: 'stub',
      fixturePath: 'scripts/content-eval/media/tasks/bench-45dfc2b',
      judgeRegistryKeys: [
        'anthropic/claude-sonnet-5',
        'x-ai/grok-4.6',
        'qwen/qwen3-vl-235b',
        'mistralai/pixtral-large',
      ],
      maxCredits: 500,
      models: ['openai/gpt-image-2', 'google/nano-banana-2'],
      now: new Date('2026-09-26T12:00:00Z'),
      runId: 'offline-fixture',
      seed: 3,
      suite: 'media-ladder',
      tieBand: 0.05,
    })
  ).report;
});

// Synthetic unit-test evidence only; never saved as calibration data.
function evidence() {
  const section = mediaReportSchema.parse(source.media).ladder;
  const template = section.matches[0];
  if (!template) throw new Error('Fixture needs a match');
  const ratings: PairRating[] = [];
  const makeReport = (swapped: boolean): ContentEvalReport => {
    const runId = swapped ? 'reverse' : 'forward';
    const matches = Array.from({ length: 50 }, (_, index) => {
      const forward = index % 3 === 0 ? 'tie' : index % 3 === 1 ? 'a' : 'b';
      const choice =
        swapped && forward !== 'tie' ? (forward === 'a' ? 'b' : 'a') : forward;
      const a = {
        ...template.match.a,
        artifactUrl: `https://fixture.invalid/${index}/${swapped ? 'b' : 'a'}`,
      };
      const b = {
        ...template.match.b,
        artifactUrl: `https://fixture.invalid/${index}/${swapped ? 'a' : 'b'}`,
      };
      const votes = section.judges.map((judge) => ({
        ...required(template.votes[0]),
        error: null,
        modelVersion: `${judge.modelId}-pinned`,
        rawChoice: choice,
        vote: {
          judgeModelId: judge.modelId,
          choice: choice === 'tie' ? ('void' as const) : choice,
          rationale: 'Synthetic unit fixture',
        },
        dimensions: {
          a: {
            adherence: [
              { line: 0, yesProbability: choice === 'b' ? 0.1 : 0.9 },
            ],
            brandFit: null,
            craft: 0.9,
          },
          b: {
            adherence: [
              { line: 0, yesProbability: choice === 'a' ? 0.1 : 0.9 },
            ],
            brandFit: null,
            craft: 0.9,
          },
        },
      }));
      const record = {
        ...template,
        votes,
        match: {
          ...template.match,
          id: `match-${index}`,
          taskId: `task-${index}`,
          a,
          b,
          verdict: choice === 'tie' ? ('void' as const) : choice,
          votes: votes.map((vote) => vote.vote),
        },
      };
      ratings.push({
        matchId: record.match.id,
        runId,
        taskId: record.match.taskId,
        medium: 'image',
        cohort: null,
        aArtifact: a.artifactUrl,
        bArtifact: b.artifactUrl,
        humanChoice: choice,
        split: 'holdout',
        independentRatings: [
          { reviewerId: 'one', choice },
          { reviewerId: 'two', choice },
        ],
        severeDefects: { a: choice === 'b', b: choice === 'a' },
        note: null,
      });
      return record;
    });
    return {
      ...source,
      runId,
      dispatcher: 'live',
      modelQualityAssessed: true,
      aborted: null,
      media: {
        ...mediaReportSchema.parse(source.media),
        ladder: { ...section, matches, isAborted: false },
      },
    };
  };
  const reports = [makeReport(false), makeReport(true)];
  return { reports, ratings };
}

describe('offline media calibration', () => {
  it('requires human holdout, versions, severe-defect checks and actual reversed pairs', () => {
    const { reports, ratings } = evidence();
    const result = calibrateMedia(reports, ratings);
    expect(result).toMatchObject({ isDecisionGrade: true, reasons: [] });
    expect(result.metrics[0]).toMatchObject({
      comparable: 50,
      kappa: 1,
      reversedPairs: 50,
      positionFlipRate: 0,
      severeFalseApprovalRate: 0,
    });
    expect(JSON.stringify(result)).not.toContain('fixture.invalid');
  });
  it('does not certify stub evidence even with agreeing humans', () => {
    const section = mediaReportSchema.parse(source.media).ladder;
    const ratings = buildPairRatingSheet(section, undefined, source.runId).map(
      (rating) => ({
        ...rating,
        humanChoice: 'a' as const,
        split: 'holdout' as const,
      }),
    );
    expect(calibrateMedia([source], ratings).isDecisionGrade).toBe(false);
  });
  it('does not confuse provider failure with a human tie', () => {
    const section = mediaReportSchema.parse(source.media).ladder;
    const first = required(section.matches[0]);
    first.match.verdict = 'void';
    first.votes.forEach((vote) => {
      vote.error = 'provider unavailable';
      vote.rawChoice = null;
    });
    const ratings = buildPairRatingSheet(section)
      .filter((rating) => rating.matchId === first.match.id)
      .map((rating) => ({ ...rating, humanChoice: 'tie' as const }));
    expect(scoreJudgeHumanAgreement(section, ratings)).toMatchObject({
      comparable: 0,
      agreement: null,
      rated: 1,
    });
  });
  it('rejects duplicate labels, mismatched artifacts and holdout leakage', () => {
    const { reports, ratings } = evidence();
    expect(() =>
      calibrateMedia(reports, [...ratings, required(ratings[0])]),
    ).toThrow('Duplicate');
    expect(() =>
      calibrateMedia(reports, [
        { ...required(ratings[0]), aArtifact: 'https://other.invalid' },
      ]),
    ).toThrow('exactly one');
    expect(() =>
      calibrateMedia(
        reports,
        ratings.map((rating, index) =>
          index === 0 ? { ...rating, split: 'calibration' } : rating,
        ),
      ),
    ).toThrow('both');
  });
  it('marks absent reverse-order evidence and stale preprocessing insufficient', () => {
    const { reports, ratings } = evidence();
    const report = required(reports[0]);
    const section = mediaReportSchema.parse(report.media);
    section.ladder.preprocessingVersion = 'old';
    report.media = section;
    const result = calibrateMedia(
      [report],
      ratings.filter((rating) => rating.runId === report.runId),
    );
    expect(result.isDecisionGrade).toBe(false);
    expect(result.reasons.join(' ')).toContain('preprocessing');
    expect(result.metrics[0]?.positionFlipRate).toBeNull();
  });
  it('rejects a judge that approves human-labelled severe defects', () => {
    const { reports, ratings } = evidence();
    for (const report of reports) {
      const section = mediaReportSchema.parse(report.media);
      section.ladder.matches.forEach((record) => {
        record.votes.forEach((vote) => {
          if (vote.dimensions)
            for (const side of ['a', 'b'] as const)
              vote.dimensions[side].adherence.forEach((line) => {
                line.yesProbability = 0.9;
              });
        });
      });
      report.media = section;
    }
    const result = calibrateMedia(reports, ratings);
    expect(result.isDecisionGrade).toBe(false);
    expect(result.metrics[0]?.severeFalseApprovalRate).toBe(1);
  });
  it('keeps missing required rubric evidence unassessed', () => {
    const dims = {
      adherence: [{ line: 0, yesProbability: null }],
      brandFit: null,
      craft: 1,
    };
    expect(
      meanAdherence(
        { a: dims, b: dims, choice: 'a', rationale: 'Unknown' },
        'a',
      ),
    ).toBeNull();
  });
});
