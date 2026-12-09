import { modelSlugFromKey } from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type {
  BenchmarkContestant,
  BenchmarkMedium,
  BenchmarkSeason,
  BenchmarkTask,
} from '@public/benchmark/benchmark-loader';
import { BENCHMARK_REPO_URL } from '@public/benchmark/benchmark-loader';
import { cache } from 'react';

const BENCHMARK_RAW_BASE =
  'https://raw.githubusercontent.com/genfeedai/benchmark/master';
const REVALIDATE_SECONDS = 3600;
const FETCH_TIMEOUT_MS = 5000;

export interface ModelBenchmarkAnswer {
  artifactUrl: string;
  contestantId: string;
  isCompiled: boolean;
  label: string;
  modelId: string;
  modelSlug: string | null;
  provider: string;
  seed: number | null;
  settings: Record<string, boolean | number | string>;
}

export interface ModelBenchmarkComparison {
  id: string;
  medium: BenchmarkMedium;
  opponent: ModelBenchmarkAnswer;
  opponentVotes: number;
  prompt: string;
  recordedAt: string | null;
  seasonId: string;
  subject: ModelBenchmarkAnswer;
  subjectVotes: number;
  taskId: string;
  taskTitle: string;
  variantId: string | null;
  verdict: 'opponent' | 'subject' | 'void' | null;
}

export interface ModelBenchmarkStanding {
  contestantId: string;
  isCompiled: boolean;
  label: string;
  losses: number;
  matches: number;
  rank: number;
  rating: number;
  voids: number;
  wins: number;
}

export interface ModelBenchmarkPromptItem {
  aspectRatio: string;
  durationSeconds?: number;
  id: string;
  isDraft: boolean;
  medium: BenchmarkMedium;
  prompt: string;
  rationale: string;
  rubric: string[];
  title: string;
}

export interface ModelBenchmarkSummary {
  comparisons: ModelBenchmarkComparison[];
  isEntered: boolean;
  medium: BenchmarkMedium;
  prompts: ModelBenchmarkPromptItem[];
  repoUrl: string;
  seasonTitle: string | null;
  standing: ModelBenchmarkStanding | null;
}

interface RawMatchAnswer {
  artifactUrl: string;
  contestantId: string;
  seed: number | null;
  settings: Record<string, boolean | number | string>;
}

interface RawMatchVote {
  choice: 'a' | 'b' | 'void';
}

interface RawBenchmarkMatch {
  a: RawMatchAnswer;
  b: RawMatchAnswer;
  id: string;
  recordedAt: string | null;
  seasonId: string;
  state: string;
  taskId: string;
  variantId: string | null;
  verdict: 'a' | 'b' | 'void' | null;
  votes: RawMatchVote[];
}

interface TaskWithVariants extends BenchmarkTask {
  variants: { id: string; prompt: string }[];
}

const asString = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const asNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [];

function parseSettings(
  value: unknown,
): Record<string, boolean | number | string> {
  if (!isRecord(value)) return {};
  const result: Record<string, boolean | number | string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (
      typeof entry === 'string' ||
      typeof entry === 'number' ||
      typeof entry === 'boolean'
    ) {
      result[key] = entry;
    }
  }
  return result;
}

function parseAnswer(value: unknown): RawMatchAnswer | null {
  if (!isRecord(value)) return null;
  const contestantId = asString(value.contestantId);
  const artifactUrl = asString(value.artifactUrl);
  if (!contestantId || !artifactUrl) return null;
  return {
    artifactUrl,
    contestantId,
    seed: typeof value.seed === 'number' ? value.seed : null,
    settings: parseSettings(value.settings),
  };
}

function parseMatchLine(line: string): RawBenchmarkMatch | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isRecord(parsed)) return null;
    const a = parseAnswer(parsed.a);
    const b = parseAnswer(parsed.b);
    const id = asString(parsed.id);
    const taskId = asString(parsed.taskId);
    const seasonId = asString(parsed.seasonId);
    if (!a || !b || !id || !taskId) return null;
    const verdict =
      parsed.verdict === 'a' ||
      parsed.verdict === 'b' ||
      parsed.verdict === 'void'
        ? parsed.verdict
        : null;
    const votes: RawMatchVote[] = Array.isArray(parsed.votes)
      ? parsed.votes.flatMap((vote) => {
          if (!isRecord(vote)) return [];
          return vote.choice === 'a' ||
            vote.choice === 'b' ||
            vote.choice === 'void'
            ? [{ choice: vote.choice }]
            : [];
        })
      : [];
    return {
      a,
      b,
      id,
      recordedAt:
        typeof parsed.recordedAt === 'string' ? parsed.recordedAt : null,
      seasonId,
      state: asString(parsed.state),
      taskId,
      variantId: typeof parsed.variantId === 'string' ? parsed.variantId : null,
      verdict,
      votes,
    };
  } catch {
    return null;
  }
}

function parseTasksWithVariants(value: unknown): TaskWithVariants[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((entry) => {
    if (typeof entry.id !== 'string') return [];
    const outputSpec = isRecord(entry.outputSpec) ? entry.outputSpec : {};
    const durationSeconds = asNumber(outputSpec.durationSeconds);
    const variants = Array.isArray(entry.variants)
      ? entry.variants.filter(isRecord).flatMap((variant) => {
          const id = asString(variant.id);
          const prompt = asString(variant.prompt);
          return id && prompt ? [{ id, prompt }] : [];
        })
      : [];
    return [
      {
        id: entry.id,
        isDraft: entry.isDraft === true,
        medium: entry.medium === 'video' ? 'video' : 'image',
        outputSpec: {
          aspectRatio: asString(outputSpec.aspectRatio),
          count: asNumber(outputSpec.count),
          ...(durationSeconds > 0 ? { durationSeconds } : {}),
        },
        prompt: asString(entry.prompt),
        rationale: asString(entry.rationale),
        referenceRoles: asStringArray(entry.referenceRoles),
        rubric: asStringArray(entry.rubric),
        title: asString(entry.title) || entry.id,
        variants,
        version: asNumber(entry.version),
      },
    ];
  });
}

function parseContestantsList(value: unknown): BenchmarkContestant[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((entry) => {
    if (typeof entry.id !== 'string') return [];
    return [
      {
        addedAt: asString(entry.addedAt),
        id: entry.id,
        isCompiled: entry.isCompiled === true,
        label: asString(entry.label) || entry.id,
        mediums: asStringArray(entry.mediums).map((medium) =>
          medium === 'video' ? 'video' : 'image',
        ),
        modelId: asString(entry.modelId),
        provider: asString(entry.provider),
        retiredAt: typeof entry.retiredAt === 'string' ? entry.retiredAt : null,
      },
    ];
  });
}

function parseSeasonRecord(value: unknown): BenchmarkSeason | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null;
  const state =
    value.state === 'announced' ||
    value.state === 'open' ||
    value.state === 'closed'
      ? value.state
      : null;
  if (!state) return null;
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
    medium: value.medium === 'video' ? 'video' : 'image',
    openedAt: typeof value.openedAt === 'string' ? value.openedAt : null,
    state,
    taskIds: asStringArray(value.taskIds),
    title: asString(value.title) || value.id,
    updatedAt: asString(value.updatedAt),
  };
}

function normalizeModelId(key: string): string {
  return key.trim().toLowerCase();
}

function resolveBenchmarkMedium(category: string): BenchmarkMedium | null {
  const lower = category.trim().toLowerCase();
  if (lower === 'image') return 'image';
  if (lower === 'video') return 'video';
  return null;
}

function toAnswer(
  raw: RawMatchAnswer,
  contestant: BenchmarkContestant | undefined,
): ModelBenchmarkAnswer {
  const modelId = contestant?.modelId ?? '';
  return {
    artifactUrl: raw.artifactUrl,
    contestantId: raw.contestantId,
    isCompiled: contestant?.isCompiled === true,
    label: contestant?.label ?? raw.contestantId,
    modelId,
    modelSlug: modelId ? modelSlugFromKey(modelId) : null,
    provider: contestant?.provider ?? 'unknown',
    seed: raw.seed,
    settings: raw.settings,
  };
}

/**
 * Pure projection from raw `genfeedai/benchmark` files to one model's
 * same-prompt comparisons, Elo standing, and standardized prompt suite.
 */
export function buildModelBenchmarkSummary(input: {
  category: string;
  contestants: readonly BenchmarkContestant[];
  matchesJsonl: string;
  modelKey: string;
  season: BenchmarkSeason | null;
  tasks: readonly TaskWithVariants[];
}): ModelBenchmarkSummary | null {
  const medium = resolveBenchmarkMedium(input.category);
  if (!medium) return null;

  const targetModelId = normalizeModelId(input.modelKey);
  const contestantsById = new Map(
    input.contestants.map((contestant) => [contestant.id, contestant]),
  );
  const matchingContestants = input.contestants.filter(
    (contestant) =>
      normalizeModelId(contestant.modelId) === targetModelId &&
      contestant.mediums.includes(medium),
  );
  const matchingIds = new Set(
    matchingContestants.map((contestant) => contestant.id),
  );

  // Prefer the raw (non-compiled) contestant standing when both exist.
  const rawMatch = matchingContestants.find((one) => !one.isCompiled);
  const primaryContestant = rawMatch ?? matchingContestants[0];
  const ladderEntry = primaryContestant
    ? input.season?.ladder.find(
        (entry) => entry.contestantId === primaryContestant.id,
      )
    : undefined;
  const standing: ModelBenchmarkStanding | null =
    primaryContestant && ladderEntry
      ? {
          contestantId: primaryContestant.id,
          isCompiled: primaryContestant.isCompiled,
          label: primaryContestant.label,
          losses: ladderEntry.losses,
          matches: ladderEntry.matches,
          rank: ladderEntry.rank,
          rating: ladderEntry.rating,
          voids: ladderEntry.voids,
          wins: ladderEntry.wins,
        }
      : null;

  const tasksById = new Map(input.tasks.map((task) => [task.id, task]));
  const parsedMatches = input.matchesJsonl
    .split('\n')
    .map(parseMatchLine)
    .filter((match): match is RawBenchmarkMatch => match !== null);

  const comparisons: ModelBenchmarkComparison[] = [];
  for (const match of parsedMatches) {
    const aIsSubject = matchingIds.has(match.a.contestantId);
    const bIsSubject = matchingIds.has(match.b.contestantId);
    if (!aIsSubject && !bIsSubject) continue;

    // If both sides belong to the same logical model (e.g. compiled vs raw),
    // keep raw on the left and compiled on the right.
    const subjectOnA =
      aIsSubject && bIsSubject
        ? contestantsById.get(match.a.contestantId)?.isCompiled !== true
        : aIsSubject;

    const subjectRaw = subjectOnA ? match.a : match.b;
    const opponentRaw = subjectOnA ? match.b : match.a;
    const task = tasksById.get(match.taskId);
    const variantPrompt = match.variantId
      ? task?.variants.find((variant) => variant.id === match.variantId)?.prompt
      : undefined;
    const prompt = variantPrompt ?? task?.prompt ?? '';
    if (!prompt) continue;

    const subjectChoice = subjectOnA ? 'a' : 'b';
    const opponentChoice = subjectOnA ? 'b' : 'a';
    const subjectVotes = match.votes.filter(
      (vote) => vote.choice === subjectChoice,
    ).length;
    const opponentVotes = match.votes.filter(
      (vote) => vote.choice === opponentChoice,
    ).length;
    const verdict =
      match.verdict === subjectChoice
        ? 'subject'
        : match.verdict === opponentChoice
          ? 'opponent'
          : match.verdict === 'void'
            ? 'void'
            : null;

    comparisons.push({
      id: match.id,
      medium: task?.medium ?? medium,
      opponent: toAnswer(
        opponentRaw,
        contestantsById.get(opponentRaw.contestantId),
      ),
      opponentVotes,
      prompt,
      recordedAt: match.recordedAt,
      seasonId: match.seasonId,
      subject: toAnswer(
        subjectRaw,
        contestantsById.get(subjectRaw.contestantId),
      ),
      subjectVotes,
      taskId: match.taskId,
      taskTitle: task?.title ?? match.taskId,
      variantId: match.variantId,
      verdict,
    });
  }

  comparisons.sort(
    (left, right) =>
      Date.parse(right.recordedAt ?? '') - Date.parse(left.recordedAt ?? ''),
  );

  const prompts: ModelBenchmarkPromptItem[] = input.tasks
    .filter((task) => task.medium === medium && task.prompt.length > 0)
    .slice(0, 6)
    .map((task) => ({
      aspectRatio: task.outputSpec.aspectRatio,
      ...(task.outputSpec.durationSeconds
        ? { durationSeconds: task.outputSpec.durationSeconds }
        : {}),
      id: task.id,
      isDraft: task.isDraft,
      medium: task.medium,
      prompt: task.prompt,
      rationale: task.rationale,
      rubric: task.rubric,
      title: task.title,
    }));

  return {
    comparisons: comparisons.slice(0, 8),
    isEntered: matchingContestants.length > 0,
    medium,
    prompts,
    repoUrl: BENCHMARK_REPO_URL,
    seasonTitle: input.season?.title ?? null,
    standing,
  };
}

async function fetchTextOrNull(path: string): Promise<string | null> {
  try {
    const response = await fetch(`${BENCHMARK_RAW_BASE}/${path}`, {
      next: { revalidate: REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

async function fetchJsonOrNull(path: string): Promise<unknown> {
  const text = await fetchTextOrNull(path);
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Load benchmark comparisons and standardized same-prompt tasks for one public
 * model directly from `genfeedai/benchmark`. Returns null for non-image/video
 * models or when the benchmark repository cannot be reached.
 */
export const getModelBenchmarkSummary = cache(
  async (
    modelKey: string,
    category: string,
  ): Promise<ModelBenchmarkSummary | null> => {
    const medium = resolveBenchmarkMedium(category);
    if (!medium) return null;

    const seasonId = medium === 'image' ? 's1-image' : 's2-video';
    const [contestantsRaw, tasksRaw, seasonRaw, matchesJsonl] =
      await Promise.all([
        fetchJsonOrNull('data/contestants.json'),
        fetchJsonOrNull('data/tasks.json'),
        fetchJsonOrNull(`data/seasons/${seasonId}.json`),
        fetchTextOrNull(`data/matches/${seasonId}.jsonl`),
      ]);

    const contestants = parseContestantsList(contestantsRaw);
    const tasks = parseTasksWithVariants(tasksRaw);
    if (tasks.length === 0 && contestants.length === 0) {
      return null;
    }

    return buildModelBenchmarkSummary({
      category,
      contestants,
      matchesJsonl: matchesJsonl ?? '',
      modelKey,
      season: parseSeasonRecord(seasonRaw),
      tasks,
    });
  },
);
