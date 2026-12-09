import { isRecord } from '@genfeedai/utils/data/extract.util';
import { EnvironmentService } from '@services/core/environment.service';
import { cache } from 'react';

/**
 * The bench lives in its own public repository so a stranger can clone it,
 * re-run the ladder, and check our arithmetic. This page is a reader of that
 * data and never a second source of it — nothing here is maintained by hand,
 * and there is no fallback ladder to show when the fetch fails.
 *
 * https://github.com/genfeedai/benchmark
 */

export const BENCHMARK_REPO_URL = 'https://github.com/genfeedai/benchmark';

const BENCHMARK_RAW_BASE =
  'https://raw.githubusercontent.com/genfeedai/benchmark/master';

/** Season data changes when a season is published, not on a page view. */
const REVALIDATE_SECONDS = 3600;
const ARENA_REVALIDATE_SECONDS = 30;
const FETCH_TIMEOUT_MS = 8000;

export type BenchmarkMedium = 'image' | 'video';
export type SeasonState = 'announced' | 'open' | 'closed';
export type BenchmarkVerdict = 'a' | 'b' | 'void';
export type BenchmarkMatchState =
  | 'queued'
  | 'generated'
  | 'judging'
  | 'recorded'
  | 'void';

export interface BenchmarkTaskVariant {
  id: string;
  prompt: string;
}

export interface BenchmarkTask {
  id: string;
  version: number;
  medium: BenchmarkMedium;
  isDraft: boolean;
  title: string;
  rationale: string;
  prompt: string;
  variants?: BenchmarkTaskVariant[];
  referenceRoles: string[];
  outputSpec: {
    aspectRatio: string;
    count: number;
    durationSeconds?: number;
  };
  rubric: string[];
}

export interface BenchmarkContestant {
  id: string;
  label: string;
  provider: string;
  modelId: string;
  isCompiled: boolean;
  mediums: BenchmarkMedium[];
  addedAt: string;
  retiredAt: string | null;
}

export interface BenchmarkLadderEntry {
  rank: number;
  contestantId: string;
  rating: number;
  matches: number;
  wins: number;
  losses: number;
  voids: number;
}

export interface BenchmarkMatchAnswer {
  contestantId: string;
  artifactUrl: string;
  seed: number | null;
}

export interface BenchmarkMatchVote {
  judgeModelId: string;
  choice: BenchmarkVerdict;
  rationale: string;
}

export interface BenchmarkMatch {
  id: string;
  seasonId: string;
  taskId: string;
  taskVersion: number;
  state: BenchmarkMatchState;
  a: BenchmarkMatchAnswer;
  b: BenchmarkMatchAnswer;
  votes: BenchmarkMatchVote[];
  verdict: BenchmarkVerdict | null;
  recordedAt: string | null;
}

export interface BenchmarkSeason {
  id: string;
  title: string;
  medium: BenchmarkMedium;
  state: SeasonState;
  announcedAt: string;
  openedAt: string | null;
  closedAt: string | null;
  taskIds: string[];
  contestantIds: string[];
  matchCount: number;
  ladder: BenchmarkLadderEntry[];
  updatedAt: string;
}

export interface BenchmarkData {
  season: BenchmarkSeason;
  contestants: BenchmarkContestant[];
  tasks: BenchmarkTask[];
  matches?: BenchmarkMatch[];
}

export interface BenchmarkArenaLadderEntry {
  rank: number;
  contestantId: string;
  rating: number;
  votes: number;
  wins: number;
  losses: number;
  ties: number;
}

export interface BenchmarkArenaMatchTally {
  a: number;
  b: number;
  tie: number;
  total: number;
}

export interface BenchmarkArenaData {
  seasonId: string;
  totalVotes: number;
  matchCount: number;
  ladder: BenchmarkArenaLadderEntry[];
  matchTallies: Record<string, BenchmarkArenaMatchTally>;
}

const SEASON_STATES: SeasonState[] = ['announced', 'open', 'closed'];
const MEDIUMS: BenchmarkMedium[] = ['image', 'video'];
const MATCH_STATES: BenchmarkMatchState[] = [
  'queued',
  'generated',
  'judging',
  'recorded',
  'void',
];
const VERDICTS: BenchmarkVerdict[] = ['a', 'b', 'void'];

async function fetchJson(path: string): Promise<unknown> {
  const response = await fetch(`${BENCHMARK_RAW_BASE}/${path}`, {
    headers: { Accept: 'application/json' },
    next: { revalidate: REVALIDATE_SECONDS },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`benchmark ${path} responded ${response.status}`);
  }

  return await response.json();
}

async function fetchOptionalText(path: string): Promise<string> {
  try {
    const response = await fetch(`${BENCHMARK_RAW_BASE}/${path}`, {
      headers: { Accept: 'text/plain' },
      next: { revalidate: REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok || typeof response.text !== 'function') {
      return '';
    }
    return await response.text();
  } catch {
    return '';
  }
}

const asString = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const asNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [];

const asMedium = (value: unknown): BenchmarkMedium =>
  MEDIUMS.find((one) => one === value) ?? 'image';

/**
 * The repository is the schema authority — it validates on every push. This
 * side re-checks only the shapes the page indexes into, so a malformed payload
 * degrades to the unavailable state instead of throwing inside a render.
 */
function parseSeason(value: unknown): BenchmarkSeason | null {
  if (!isRecord(value)) {
    return null;
  }

  const state = SEASON_STATES.find((one) => one === value.state);
  if (!state || typeof value.id !== 'string') {
    return null;
  }

  const ladder = Array.isArray(value.ladder)
    ? value.ladder.filter(isRecord).map((entry) => ({
        contestantId: asString(entry.contestantId),
        losses: asNumber(entry.losses),
        matches: asNumber(entry.matches),
        rank: asNumber(entry.rank),
        rating: asNumber(entry.rating),
        voids: asNumber(entry.voids),
        wins: asNumber(entry.wins),
      }))
    : [];

  return {
    announcedAt: asString(value.announcedAt),
    closedAt: typeof value.closedAt === 'string' ? value.closedAt : null,
    contestantIds: asStringArray(value.contestantIds),
    id: value.id,
    ladder,
    matchCount: asNumber(value.matchCount),
    medium: asMedium(value.medium),
    openedAt: typeof value.openedAt === 'string' ? value.openedAt : null,
    state,
    taskIds: asStringArray(value.taskIds),
    title: asString(value.title) || value.id,
    updatedAt: asString(value.updatedAt),
  };
}

function parseContestants(value: unknown): BenchmarkContestant[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isRecord).flatMap((entry) => {
    if (typeof entry.id !== 'string') {
      return [];
    }

    return [
      {
        addedAt: asString(entry.addedAt),
        id: entry.id,
        isCompiled: entry.isCompiled === true,
        label: asString(entry.label) || entry.id,
        mediums: asStringArray(entry.mediums).map(asMedium),
        modelId: asString(entry.modelId),
        provider: asString(entry.provider),
        retiredAt: typeof entry.retiredAt === 'string' ? entry.retiredAt : null,
      },
    ];
  });
}

function parseTasks(value: unknown): BenchmarkTask[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isRecord).flatMap((entry) => {
    if (typeof entry.id !== 'string') {
      return [];
    }

    const outputSpec = isRecord(entry.outputSpec) ? entry.outputSpec : {};
    const durationSeconds = asNumber(outputSpec.durationSeconds);
    const variants = Array.isArray(entry.variants)
      ? entry.variants.filter(isRecord).flatMap((variant) => {
          const variantId = asString(variant.id);
          const variantPrompt = asString(variant.prompt);
          return variantId && variantPrompt
            ? [{ id: variantId, prompt: variantPrompt }]
            : [];
        })
      : [];

    return [
      {
        id: entry.id,
        isDraft: entry.isDraft === true,
        medium: asMedium(entry.medium),
        outputSpec: {
          aspectRatio: asString(outputSpec.aspectRatio),
          count: asNumber(outputSpec.count),
          ...(durationSeconds > 0 && { durationSeconds }),
        },
        prompt: asString(entry.prompt),
        rationale: asString(entry.rationale),
        referenceRoles: asStringArray(entry.referenceRoles),
        rubric: asStringArray(entry.rubric),
        title: asString(entry.title) || entry.id,
        ...(variants.length > 0 && { variants }),
        version: asNumber(entry.version),
      },
    ];
  });
}

function parseMatchAnswer(value: unknown): BenchmarkMatchAnswer | null {
  if (!isRecord(value)) {
    return null;
  }
  const contestantId = asString(value.contestantId);
  const artifactUrl = asString(value.artifactUrl);
  if (!contestantId || !artifactUrl.startsWith('https://')) {
    return null;
  }
  return {
    artifactUrl,
    contestantId,
    seed: typeof value.seed === 'number' ? value.seed : null,
  };
}

export function parseBenchmarkMatchesJsonl(raw: string): BenchmarkMatch[] {
  const matches: BenchmarkMatch[] = [];

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }

    if (!isRecord(parsed) || typeof parsed.id !== 'string') continue;
    const state = MATCH_STATES.find((one) => one === parsed.state);
    const a = parseMatchAnswer(parsed.a);
    const b = parseMatchAnswer(parsed.b);
    if (!state || !a || !b) continue;

    const verdict = VERDICTS.find((one) => one === parsed.verdict) ?? null;

    const votes = Array.isArray(parsed.votes)
      ? parsed.votes.filter(isRecord).flatMap((vote) => {
          const choice = VERDICTS.find((one) => one === vote.choice);
          const judgeModelId = asString(vote.judgeModelId);
          const rationale = asString(vote.rationale);
          if (!choice || !judgeModelId || !rationale) {
            return [];
          }
          return [{ choice, judgeModelId, rationale }];
        })
      : [];

    matches.push({
      a,
      b,
      id: parsed.id,
      recordedAt:
        typeof parsed.recordedAt === 'string' ? parsed.recordedAt : null,
      seasonId: asString(parsed.seasonId),
      state,
      taskId: asString(parsed.taskId),
      taskVersion: asNumber(parsed.taskVersion) || 1,
      verdict,
      votes,
    });
  }

  return matches;
}

export function parseArenaData(value: unknown): BenchmarkArenaData | null {
  if (!isRecord(value) || typeof value.seasonId !== 'string') {
    return null;
  }

  const ladder = Array.isArray(value.ladder)
    ? value.ladder.filter(isRecord).map((entry) => ({
        contestantId: asString(entry.contestantId),
        losses: asNumber(entry.losses),
        rank: asNumber(entry.rank),
        rating: asNumber(entry.rating),
        ties: asNumber(entry.ties),
        votes: asNumber(entry.votes),
        wins: asNumber(entry.wins),
      }))
    : [];

  const matchTallies: Record<string, BenchmarkArenaMatchTally> = {};
  if (isRecord(value.matchTallies)) {
    for (const [matchId, rawTally] of Object.entries(value.matchTallies)) {
      if (!isRecord(rawTally)) continue;
      matchTallies[matchId] = {
        a: asNumber(rawTally.a),
        b: asNumber(rawTally.b),
        tie: asNumber(rawTally.tie),
        total: asNumber(rawTally.total),
      };
    }
  }

  return {
    ladder,
    matchCount: asNumber(value.matchCount),
    matchTallies,
    seasonId: value.seasonId,
    totalVotes: asNumber(value.totalVotes),
  };
}

/**
 * Returns null when the bench cannot be read. The page says so rather than
 * rendering a stale or invented ladder — the one thing a benchmark cannot do
 * is show numbers it did not derive.
 */
export const getBenchmarkData = cache(
  async (seasonId = 's1-image'): Promise<BenchmarkData | null> => {
    try {
      const [season, contestants, tasks, rawJournal] = await Promise.all([
        fetchJson(`data/seasons/${seasonId}.json`).then(parseSeason),
        fetchJson('data/contestants.json').then(parseContestants),
        fetchJson('data/tasks.json').then(parseTasks),
        fetchOptionalText(`data/matches/${seasonId}.jsonl`),
      ]);

      if (!season) {
        return null;
      }

      const matches = parseBenchmarkMatchesJsonl(rawJournal);

      return { contestants, matches, season, tasks };
    } catch {
      return null;
    }
  },
);

/**
 * Reads the live Human Arena standings from the public API. Degrades cleanly
 * to null when the API is unavailable so the static bench page never breaks.
 */
export const getBenchmarkArenaData = cache(
  async (seasonId = 's1-image'): Promise<BenchmarkArenaData | null> => {
    try {
      const response = await fetch(
        `${EnvironmentService.apiEndpoint}/public/benchmark/seasons/${encodeURIComponent(seasonId)}/arena`,
        {
          headers: { Accept: 'application/json' },
          next: { revalidate: ARENA_REVALIDATE_SECONDS },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        return null;
      }
      const body = (await response.json()) as { data?: unknown };
      return parseArenaData(body?.data);
    } catch {
      return null;
    }
  },
);
