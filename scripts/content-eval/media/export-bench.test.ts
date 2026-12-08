import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchSchema, type Season, seasonSchema } from '../bench/schema';
import {
  MEDIA_LADDER_SCHEMA_VERSION,
  MEDIA_RUBRIC_VERSION,
  type MediaContestant,
  type MediaLadderSection,
  type MediaMatchRecord,
} from './contracts';
import {
  assertSafePublicArtifactUrl,
  BenchExportRedactionError,
  exportPublicBench,
  writeBenchExport,
} from './export-bench';
import { buildJudgeMessages } from './judge';
import { BENCH_TASK_PACK_REVISION } from './tasks';

const CONTESTANT_IDS = [
  'genfeed-compiled.seedream-5-pro',
  'bytedance.seedream-5-pro',
  'google.nano-banana-2',
  'openai.gpt-image-2',
  'black-forest-labs.flux-3-image',
  'ideogram-ai.ideogram-v3-quality',
] as const;

const TASK_IDS = [
  'text-in-image',
  'brand-kit-fidelity',
  'prompt-adherence',
  'unbranded-quality',
] as const;

function buildSeason(): Season {
  return seasonSchema.parse({
    announcedAt: '2026-09-10T00:00:00.000Z',
    closedAt: null,
    contestantIds: [...CONTESTANT_IDS],
    id: 's1-image',
    ladder: [],
    matchCount: 0,
    medium: 'image',
    openedAt: null,
    state: 'announced',
    taskIds: [...TASK_IDS],
    title: 'Season One — Image',
    updatedAt: '2026-09-10T00:00:00.000Z',
  });
}

function buildContestant(id: string): MediaContestant {
  const isCompiled = id.startsWith('genfeed-compiled.');
  return {
    contestant: {
      addedAt: '2026-09-10T00:00:00.000Z',
      id,
      isCompiled,
      label: id,
      mediums: ['image'],
      modelId: id,
      provider: isCompiled ? 'genfeed' : id.split('.')[0],
      retiredAt: null,
    },
    creditsPerOutput: 4,
    family: id.split('.')[0],
    pricing: { cost: 4, costPerUnit: null, minCost: null, pricingType: null },
    registryKey: id,
    route: isCompiled
      ? {
          compilerId: 'genfeed-brief',
          compilerVersion: 1,
          fidelityMode: 'guided',
          kind: 'compiled',
          profileId: 'kelder',
          profileVersion: 1,
        }
      : { kind: 'raw' },
  };
}

function buildFixtureSection(options?: {
  includeVoid?: boolean;
  privateTask?: boolean;
  privateBrandSetting?: boolean;
}): {
  ladder: MediaLadderSection;
  publicArtifactUrls: Record<string, string>;
} {
  const publicArtifactUrls: Record<string, string> = {};
  const answers: MediaLadderSection['answers'] = [];
  const matches: MediaMatchRecord[] = [];

  for (const taskId of TASK_IDS) {
    for (const contestantId of CONTESTANT_IDS) {
      const ingredientId = `ing-${taskId}-${contestantId}`;
      publicArtifactUrls[ingredientId] =
        `https://cdn.genfeed.ai/benchmark/s1-image/${taskId}/${contestantId}.png`;
      answers.push({
        answer: {
          artifactUrl: `genfeed-ingredient://${ingredientId}`,
          contestantId,
          seed: 42,
          settings: {
            aspectRatio: '4:5',
            ...(options?.privateBrandSetting
              ? { brandKey: 'aurora' }
              : { brandKey: 'kelder' }),
          },
        },
        callIds: [],
        contestantId,
        costCredits: 4,
        ingredientId,
        latencyMs: 1200,
        readiness: { diagnostics: [], platform: null, status: 'ready' },
        requestPromptDigest: 'abc123',
        taskId,
        voidDetail: null,
        voidReason: null,
      });
    }

    // Round robin across 6 contestants = 15 pairs per task × 4 tasks = 60 matches (> 40).
    for (let i = 0; i < CONTESTANT_IDS.length; i += 1) {
      for (let j = i + 1; j < CONTESTANT_IDS.length; j += 1) {
        const first = CONTESTANT_IDS[i];
        const second = CONTESTANT_IDS[j];
        const isVoidMatch =
          options?.includeVoid === true &&
          taskId === TASK_IDS[0] &&
          i === 0 &&
          j === 1;
        const matchId = `s1-image:${taskId}:${first}~${second}`;
        const votes = isVoidMatch
          ? [
              {
                choice: 'a' as const,
                judgeModelId: 'anthropic/claude-sonnet-4.6',
                rationale: 'A has cleaner typography.',
              },
              {
                choice: 'b' as const,
                judgeModelId: 'openai/gpt-5.4',
                rationale: 'B has stronger framing.',
              },
              {
                choice: 'void' as const,
                judgeModelId: 'google/gemini-3.1-pro',
                rationale: 'Too close to call.',
              },
            ]
          : [
              {
                choice: 'a' as const,
                judgeModelId: 'anthropic/claude-sonnet-4.6',
                rationale: 'A follows every rubric line.',
              },
              {
                choice: 'a' as const,
                judgeModelId: 'openai/gpt-5.4',
                rationale: 'A keeps brand lettering crisp.',
              },
              {
                choice: 'b' as const,
                judgeModelId: 'google/gemini-3.1-pro',
                rationale: 'B has better natural light.',
              },
            ];

        matches.push({
          match: {
            a: {
              artifactUrl: `genfeed-ingredient://ing-${taskId}-${first}`,
              contestantId: first,
              seed: 42,
              settings: { aspectRatio: '4:5' },
            },
            b: {
              artifactUrl: `genfeed-ingredient://ing-${taskId}-${second}`,
              contestantId: second,
              seed: 42,
              settings: { aspectRatio: '4:5' },
            },
            id: matchId,
            ratingChange: null,
            recordedAt: '2026-12-08T10:00:00.000Z',
            seasonId: 's1-image',
            state: isVoidMatch ? 'void' : 'recorded',
            taskId,
            taskVersion: 1,
            verdict: isVoidMatch ? 'void' : 'a',
            votes,
          },
          medium: 'image',
          voidDetail: isVoidMatch ? 'panel tie' : null,
          voidReason: isVoidMatch ? 'panel-tie' : null,
          votes: votes.map((vote) => ({
            callId: null,
            costUsd: 0.01,
            dimensions: null,
            error: null,
            judgeFamily: vote.judgeModelId.split('/')[0],
            latencyMs: 500,
            rawChoice: vote.choice === 'void' ? 'tie' : vote.choice,
            vote,
          })),
        });
      }
    }
  }

  return {
    ladder: {
      answers,
      benchRevision: BENCH_TASK_PACK_REVISION,
      calibration: {
        isDecisionGrade: true,
        reason: 'fixture',
        reportRef: null,
      },
      contestants: CONTESTANT_IDS.map(buildContestant),
      isAborted: false,
      isPublicLadderEligible: false,
      judges: [
        { family: 'anthropic', modelId: 'anthropic/claude-sonnet-4.6' },
        { family: 'openai', modelId: 'openai/gpt-5.4' },
        { family: 'google', modelId: 'google/gemini-3.1-pro' },
      ],
      ladder: [],
      matches,
      medium: 'image',
      rubricVersion: MEDIA_RUBRIC_VERSION,
      schemaVersion: MEDIA_LADDER_SCHEMA_VERSION,
      seasonId: 's1-image',
      seed: 1,
      taskWinRates: [],
      tasks: TASK_IDS.map((id, index) => ({
        id,
        skippedReason: null,
        source:
          options?.privateTask && index === 0 ? 'private-harness' : 'bench',
        version: 1,
        visibility: options?.privateTask && index === 0 ? 'private' : 'public',
      })),
      technicalDims: { reason: 'image', source: 'absent' },
    },
    publicArtifactUrls,
  };
}

describe('exportPublicBench (#3848)', () => {
  it('exports >= 40 valid matches with Elo changes, voids unchanged, and writes valid files', () => {
    const { ladder, publicArtifactUrls } = buildFixtureSection({
      includeVoid: true,
    });

    const exported = exportPublicBench({
      ladder,
      now: new Date('2026-12-08T12:00:00.000Z'),
      publicArtifactUrls,
      season: buildSeason(),
    });

    expect(exported.recordedCount).toBe(59);
    expect(exported.voidCount).toBe(1);
    expect(exported.season.state).toBe('open');
    expect(exported.season.matchCount).toBe(59);
    expect(exported.season.ladder).toHaveLength(CONTESTANT_IDS.length);

    const voidMatch = exported.matches.find((m) => m.state === 'void');
    expect(voidMatch?.verdict).toBe('void');
    expect(voidMatch?.ratingChange).toBeNull();

    for (const line of exported.jsonl.trim().split('\n')) {
      const parsed = matchSchema.parse(JSON.parse(line));
      expect(parsed.a.artifactUrl).toMatch(/^https:\/\/cdn\.genfeed\.ai\//);
      expect(parsed.b.artifactUrl).toMatch(/^https:\/\/cdn\.genfeed\.ai\//);
      if (parsed.state === 'recorded') {
        expect(parsed.votes.length).toBeGreaterThanOrEqual(3);
        expect(parsed.ratingChange).not.toBeNull();
      }
    }

    const tempDir = mkdtempSync(join(tmpdir(), 'bench-export-test-'));
    try {
      const { journalPath, seasonPath } = writeBenchExport(tempDir, exported);
      expect(readFileSync(journalPath, 'utf8')).toBe(exported.jsonl);
      expect(
        seasonSchema.parse(JSON.parse(readFileSync(seasonPath, 'utf8'))).ladder,
      ).toEqual(exported.season.ladder);
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it('records transparent human overrides visibly in the match votes and receipt', () => {
    const { ladder, publicArtifactUrls } = buildFixtureSection();
    const targetId = ladder.matches[0].match.id;

    const exported = exportPublicBench({
      humanOverrides: {
        [targetId]: {
          overriddenAt: '2026-12-08T12:00:00.000Z',
          reason: 'Output A misspelled the street sign by one letter',
          reviewer: 'vincent',
          verdict: 'b',
        },
      },
      ladder,
      publicArtifactUrls,
      season: buildSeason(),
    });

    const overridden = exported.matches.find((m) => m.id === targetId);
    expect(overridden?.verdict).toBe('b');
    expect(
      overridden?.votes.some(
        (v) => v.judgeModelId === 'human-override:vincent',
      ),
    ).toBe(true);
    expect(exported.humanOverridesApplied).toHaveLength(1);
  });

  it('fails closed on signed URLs, internal ingredient URIs, private tasks, and non-Kelder brands', () => {
    expect(() =>
      assertSafePublicArtifactUrl(
        'https://cdn.genfeed.ai/benchmark/a.png?X-Amz-Signature=deadbeef',
        'test',
      ),
    ).toThrow(BenchExportRedactionError);

    expect(() =>
      assertSafePublicArtifactUrl('genfeed-ingredient://ing-123', 'test'),
    ).toThrow(BenchExportRedactionError);

    expect(() =>
      assertSafePublicArtifactUrl(
        'https://cdn.genfeed.ai/tenants/org-1/output.png',
        'test',
      ),
    ).toThrow(BenchExportRedactionError);

    const privateTaskFixture = buildFixtureSection({ privateTask: true });
    expect(() =>
      exportPublicBench({
        ladder: privateTaskFixture.ladder,
        publicArtifactUrls: privateTaskFixture.publicArtifactUrls,
        season: buildSeason(),
      }),
    ).toThrow(BenchExportRedactionError);

    const privateBrandFixture = buildFixtureSection({
      privateBrandSetting: true,
    });
    expect(() =>
      exportPublicBench({
        ladder: privateBrandFixture.ladder,
        publicArtifactUrls: privateBrandFixture.publicArtifactUrls,
        season: buildSeason(),
      }),
    ).toThrow(BenchExportRedactionError);
  });

  it('proves the fixture judge prompt never reveals contestant or model names', () => {
    const messages = buildJudgeMessages({
      a: { frames: ['https://cdn.genfeed.ai/benchmark/s1-image/a.png'] },
      b: { frames: ['https://cdn.genfeed.ai/benchmark/s1-image/b.png'] },
      kit: null,
      task: {
        brandKey: null,
        compiledFidelity: null,
        evaluationCriteria: [],
        fixedSeed: null,
        source: 'bench',
        style: null,
        task: {
          id: 'text-in-image',
          isDraft: false,
          medium: 'image',
          outputSpec: { aspectRatio: '4:5', count: 1 },
          prompt: 'A sandwich board that reads CLOSED MONDAYS',
          rationale: 'Legible text.',
          referenceRoles: ['none'],
          rubric: ['Is every character correct?'],
          title: 'Legible text',
          version: 1,
        },
        visibility: 'public',
      },
    });

    const serialized = JSON.stringify(messages);
    for (const contestantId of CONTESTANT_IDS) {
      expect(serialized).not.toContain(contestantId);
    }
    expect(serialized).not.toContain('Seedream');
    expect(serialized).not.toContain('Nano Banana');
    expect(serialized).not.toContain('Genfeed');
  });
});
