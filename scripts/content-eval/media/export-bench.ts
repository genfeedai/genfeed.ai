import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  type LadderEntry,
  type Match,
  matchSchema,
  type Season,
  seasonSchema,
  VERDICT,
} from '../bench/schema';
import {
  type MediaLadderSection,
  MIN_JUDGES_PER_MATCH,
  mediaLadderSectionSchema,
} from './contracts';
import { recomputeElo } from './elo';
import { mediaReportSchema } from './report';
import { KELDER_BRAND_KEY } from './tasks';

/**
 * Reviewed exporter from an internal `media-ladder` run into the public
 * `genfeedai/benchmark` journal (#3848).
 *
 * Every guard here fails closed: private tasks, non-Kelder brand kits, tenant
 * paths, signed URLs, internal `genfeed-ingredient://` refs, leaked tenant
 * settings, and under-judged matches throw `BenchExportRedactionError` before
 * any file is written. Publishing is a deliberate maintainer action (`--write`);
 * dry-run is the default.
 */

export const DEFAULT_MIN_RECORDED_MATCHES = 40;

const SIGNED_QUERY_PARAM_PATTERN =
  /^(x-amz-|signature|sig|expires|token|auth|key|policy|key-pair-id|googleaccessid|sv|se|sp|sr|st|skoid|sktid|skt|ske|sks|skv)$/i;

const PRIVATE_HOST_PATTERN =
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|::1|\[::1\]|.*\.(local|internal|lan))$/i;

const PRIVATE_PATH_SEGMENT_PATTERN =
  /\/(tenants?|orgs?|organizations?|private|users?|eval-org|internal)\//i;

const FORBIDDEN_SETTING_KEY_PATTERN =
  /(brandId|organizationId|orgId|userId|tenantId|apiKey|secret|token|authorization|cookie|password)/i;

const HUMAN_OVERRIDE_SCHEMA = z.object({
  overriddenAt: z.iso.datetime(),
  reason: z.string().min(1),
  reviewer: z.string().regex(/^[a-z0-9._-]+$/i),
  verdict: z.enum(VERDICT),
});

export type BenchHumanOverride = z.infer<typeof HUMAN_OVERRIDE_SCHEMA>;

export class BenchExportRedactionError extends Error {
  constructor(
    readonly violations: readonly string[],
    message?: string,
  ) {
    super(
      message ??
        `Public bench export blocked by ${violations.length} redaction/integrity violation(s):\n- ${violations.join('\n- ')}`,
    );
    this.name = 'BenchExportRedactionError';
  }
}

export interface ExportBenchInput {
  ladder: MediaLadderSection;
  season: Season;
  /**
   * Maps either `ingredientId` or `${taskId}|${contestantId}` to a permanent,
   * public, non-signed HTTPS artifact URL (for example on `cdn.genfeed.ai/benchmark/...`).
   */
  publicArtifactUrls: Readonly<Record<string, string>>;
  /** Optional transparent human overrides keyed by `matchId`. */
  humanOverrides?: Readonly<Record<string, BenchHumanOverride>>;
  /** Minimum recorded matches required to publish (default 40 per #3848). */
  minRecordedMatches?: number;
  now?: Date;
}

export interface ExportBenchResult {
  season: Season;
  matches: Match[];
  jsonl: string;
  recordedCount: number;
  voidCount: number;
  humanOverridesApplied: Array<{
    matchId: string;
    override: BenchHumanOverride;
  }>;
}

/**
 * Verifies a candidate artifact URL is safe for permanent public publication:
 * HTTPS only, no signed query parameters, no loopback/private hosts, and no
 * tenant/private path segments.
 */
export function assertSafePublicArtifactUrl(
  rawUrl: string,
  context: string,
): string {
  const violations: string[] = [];

  if (rawUrl.startsWith('genfeed-ingredient://')) {
    violations.push(
      `${context}: internal ingredient URI "${rawUrl}" must be replaced with a public HTTPS URL`,
    );
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(rawUrl);
  } catch {
    violations.push(`${context}: invalid URL "${rawUrl}"`);
  }

  if (parsed) {
    if (parsed.protocol !== 'https:') {
      violations.push(
        `${context}: artifact URL must use https: (got "${parsed.protocol}")`,
      );
    }
    if (parsed.username || parsed.password) {
      violations.push(`${context}: artifact URL must not embed credentials`);
    }
    if (PRIVATE_HOST_PATTERN.test(parsed.hostname)) {
      violations.push(
        `${context}: artifact URL host "${parsed.hostname}" is private or local`,
      );
    }
    if (PRIVATE_PATH_SEGMENT_PATTERN.test(parsed.pathname)) {
      violations.push(
        `${context}: artifact URL path "${parsed.pathname}" contains a tenant or private segment`,
      );
    }
    for (const key of parsed.searchParams.keys()) {
      if (SIGNED_QUERY_PARAM_PATTERN.test(key)) {
        violations.push(
          `${context}: artifact URL carries signed/auth query parameter "${key}"`,
        );
      }
    }
    if (parsed.search.length > 0 && violations.length === 0) {
      violations.push(
        `${context}: artifact URL must not carry query strings ("${parsed.search}") — publish a clean static CDN URL`,
      );
    }
  }

  if (violations.length > 0) {
    throw new BenchExportRedactionError(violations);
  }

  return rawUrl;
}

function collectSettingsViolations(
  settings: Readonly<Record<string, string | number | boolean>>,
  context: string,
): string[] {
  const violations: string[] = [];
  for (const [key, value] of Object.entries(settings)) {
    if (FORBIDDEN_SETTING_KEY_PATTERN.test(key)) {
      violations.push(`${context}: forbidden setting key "${key}"`);
    }
    if (
      typeof value === 'string' &&
      (value.includes('genfeed-ingredient://') ||
        value.includes('X-Amz-Signature') ||
        PRIVATE_PATH_SEGMENT_PATTERN.test(value))
    ) {
      violations.push(
        `${context}: setting "${key}" contains a private or signed reference`,
      );
    }
  }
  return violations;
}

function resolvePublicArtifactUrl(
  taskId: string,
  contestantId: string,
  ingredientId: string | null,
  fallbackUrl: string,
  map: Readonly<Record<string, string>>,
): string {
  const byPair = map[`${taskId}|${contestantId}`];
  if (byPair) return byPair;
  if (ingredientId && map[ingredientId]) {
    return map[ingredientId];
  }
  return fallbackUrl;
}

/**
 * Converts a reviewed internal `MediaLadderSection` into a validated,
 * redacted `genfeedai/benchmark` match journal and derived season file.
 */
export function exportPublicBench(input: ExportBenchInput): ExportBenchResult {
  const ladder = mediaLadderSectionSchema.parse(input.ladder);
  const baseSeason = seasonSchema.parse(input.season);
  const minRecorded = input.minRecordedMatches ?? DEFAULT_MIN_RECORDED_MATCHES;
  const nowIso = (input.now ?? new Date()).toISOString();

  const violations: string[] = [];

  if (ladder.medium !== baseSeason.medium) {
    violations.push(
      `medium mismatch: ladder is "${ladder.medium}", season "${baseSeason.id}" is "${baseSeason.medium}"`,
    );
  }

  const allowedTaskIds = new Set(baseSeason.taskIds);
  const allowedContestantIds = new Set(baseSeason.contestantIds);

  for (const task of ladder.tasks) {
    if (task.source !== 'bench' || task.visibility !== 'public') {
      violations.push(
        `task "${task.id}" is not public bench (source=${task.source}, visibility=${task.visibility})`,
      );
    }
    if (!allowedTaskIds.has(task.id)) {
      violations.push(
        `task "${task.id}" is not registered in season "${baseSeason.id}"`,
      );
    }
  }

  for (const contestant of ladder.contestants) {
    if (!allowedContestantIds.has(contestant.contestant.id)) {
      violations.push(
        `contestant "${contestant.contestant.id}" is not registered in season "${baseSeason.id}"`,
      );
    }
  }

  // Build quick lookup from (taskId|contestantId) -> ingredientId and verify no non-Kelder private brand leaked in settings.
  const ingredientByAnswer = new Map<string, string | null>();
  for (const answer of ladder.answers) {
    ingredientByAnswer.set(
      `${answer.taskId}|${answer.contestantId}`,
      answer.ingredientId,
    );
    const brandSetting = answer.answer.settings.brandKey;
    if (
      typeof brandSetting === 'string' &&
      brandSetting !== KELDER_BRAND_KEY &&
      brandSetting !== 'neutral'
    ) {
      violations.push(
        `answer ${answer.taskId}|${answer.contestantId}: non-public brandKey "${brandSetting}"`,
      );
    }
  }

  const overrides = input.humanOverrides ?? {};
  const humanOverridesApplied: ExportBenchResult['humanOverridesApplied'] = [];
  const rawMatches: Match[] = [];

  for (const record of ladder.matches) {
    const { match } = record;
    const context = `match "${match.id}"`;

    if (!allowedTaskIds.has(match.taskId)) {
      violations.push(
        `${context}: task "${match.taskId}" not in public season`,
      );
    }
    if (!allowedContestantIds.has(match.a.contestantId)) {
      violations.push(
        `${context}: contestant A "${match.a.contestantId}" not in public season`,
      );
    }
    if (!allowedContestantIds.has(match.b.contestantId)) {
      violations.push(
        `${context}: contestant B "${match.b.contestantId}" not in public season`,
      );
    }

    violations.push(
      ...collectSettingsViolations(match.a.settings, `${context} answer A`),
      ...collectSettingsViolations(match.b.settings, `${context} answer B`),
    );

    const urlA = resolvePublicArtifactUrl(
      match.taskId,
      match.a.contestantId,
      ingredientByAnswer.get(`${match.taskId}|${match.a.contestantId}`) ?? null,
      match.a.artifactUrl,
      input.publicArtifactUrls,
    );
    const urlB = resolvePublicArtifactUrl(
      match.taskId,
      match.b.contestantId,
      ingredientByAnswer.get(`${match.taskId}|${match.b.contestantId}`) ?? null,
      match.b.artifactUrl,
      input.publicArtifactUrls,
    );

    try {
      assertSafePublicArtifactUrl(urlA, `${context} answer A`);
    } catch (error) {
      if (error instanceof BenchExportRedactionError) {
        violations.push(...error.violations);
      } else {
        throw error;
      }
    }

    try {
      assertSafePublicArtifactUrl(urlB, `${context} answer B`);
    } catch (error) {
      if (error instanceof BenchExportRedactionError) {
        violations.push(...error.violations);
      } else {
        throw error;
      }
    }

    const parsedOverride = overrides[match.id]
      ? HUMAN_OVERRIDE_SCHEMA.parse(overrides[match.id])
      : null;

    const votes = [...match.votes];
    let verdict = match.verdict;
    let state = match.state;

    if (parsedOverride) {
      humanOverridesApplied.push({
        matchId: match.id,
        override: parsedOverride,
      });
      votes.push({
        choice: parsedOverride.verdict,
        judgeModelId: `human-override:${parsedOverride.reviewer}`,
        rationale: `Human override (${parsedOverride.overriddenAt}): ${parsedOverride.reason}`,
      });
      verdict = parsedOverride.verdict;
      state = parsedOverride.verdict === 'void' ? 'void' : 'recorded';
    }

    const distinctJudges = new Set(votes.map((vote) => vote.judgeModelId));
    if (state === 'recorded') {
      if (distinctJudges.size < MIN_JUDGES_PER_MATCH) {
        violations.push(
          `${context}: recorded match has only ${distinctJudges.size} distinct judges (need ${MIN_JUDGES_PER_MATCH})`,
        );
      }
      if (verdict !== 'a' && verdict !== 'b') {
        violations.push(
          `${context}: recorded match must have verdict "a" or "b" (got ${String(verdict)})`,
        );
      }
    }

    if (violations.length === 0) {
      rawMatches.push(
        matchSchema.parse({
          ...match,
          a: { ...match.a, artifactUrl: urlA },
          b: { ...match.b, artifactUrl: urlB },
          ratingChange: null,
          recordedAt: match.recordedAt ?? nowIso,
          seasonId: baseSeason.id,
          state,
          verdict,
          votes,
        }),
      );
    }
  }

  if (violations.length > 0) {
    throw new BenchExportRedactionError(violations);
  }

  const elo = recomputeElo(rawMatches, baseSeason.contestantIds);
  const ratingChangeByMatch = new Map(
    elo.outcomes.map((outcome) => [outcome.matchId, outcome.ratingChange]),
  );

  const finalizedMatches = rawMatches.map((match) => {
    const isVoid = match.state === 'void' || match.verdict === 'void';
    const ratingChange = isVoid
      ? null
      : (ratingChangeByMatch.get(match.id) ?? null);
    return matchSchema.parse({
      ...match,
      ratingChange,
    });
  });

  const recordedCount = elo.recorded;
  const voidCount = finalizedMatches.filter(
    (match) => match.state === 'void' || match.verdict === 'void',
  ).length;

  if (recordedCount < minRecorded) {
    throw new BenchExportRedactionError([
      `only ${recordedCount} recorded matches exported; minimum required is ${minRecorded}`,
    ]);
  }

  const derivedLadder: LadderEntry[] =
    recordedCount === 0
      ? []
      : elo.standings.map((entry, index) => ({
          contestantId: entry.contestantId,
          losses: entry.losses,
          matches: entry.matches,
          rank: index + 1,
          rating: entry.rating,
          voids: entry.voids,
          wins: entry.wins,
        }));

  const isUnchanged =
    baseSeason.matchCount === recordedCount &&
    JSON.stringify(baseSeason.ladder) === JSON.stringify(derivedLadder);

  const nextSeason = seasonSchema.parse({
    ...baseSeason,
    ladder: derivedLadder,
    matchCount: recordedCount,
    openedAt: baseSeason.openedAt ?? (recordedCount > 0 ? nowIso : null),
    state:
      recordedCount > 0 && baseSeason.state === 'announced'
        ? 'open'
        : baseSeason.state,
    updatedAt: isUnchanged ? baseSeason.updatedAt : nowIso,
  });

  const jsonl =
    finalizedMatches.length === 0
      ? ''
      : `${finalizedMatches.map((match) => JSON.stringify(match)).join('\n')}\n`;

  return {
    humanOverridesApplied,
    jsonl,
    matches: finalizedMatches,
    recordedCount,
    season: nextSeason,
    voidCount,
  };
}

export function writeBenchExport(
  benchDir: string,
  exported: ExportBenchResult,
): { journalPath: string; seasonPath: string } {
  const root = resolve(benchDir);
  const journalPath = join(
    root,
    'data',
    'matches',
    `${exported.season.id}.jsonl`,
  );
  const seasonPath = join(
    root,
    'data',
    'seasons',
    `${exported.season.id}.json`,
  );

  mkdirSync(dirname(journalPath), { recursive: true });
  mkdirSync(dirname(seasonPath), { recursive: true });
  writeFileSync(journalPath, exported.jsonl, 'utf8');
  writeFileSync(
    seasonPath,
    `${JSON.stringify(exported.season, null, 2)}\n`,
    'utf8',
  );

  return { journalPath, seasonPath };
}

function readArg(argv: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function hasFlag(argv: readonly string[], name: string): boolean {
  return argv.includes(`--${name}`);
}

export function parseReportLadder(raw: unknown): MediaLadderSection {
  if (typeof raw === 'object' && raw !== null && 'media' in raw) {
    const media = (raw as { media?: unknown }).media;
    const parsedReport = mediaReportSchema.safeParse(media);
    if (parsedReport.success) {
      return parsedReport.data.ladder;
    }
  }
  const directReport = mediaReportSchema.safeParse(raw);
  if (directReport.success) {
    return directReport.data.ladder;
  }
  return mediaLadderSectionSchema.parse(raw);
}

function runCli(argv: readonly string[]): void {
  const reportPath = readArg(argv, 'report');
  const benchDir = readArg(argv, 'bench-dir');
  const artifactMapPath = readArg(argv, 'artifact-map');
  const overridesPath = readArg(argv, 'human-overrides');
  const seasonIdArg = readArg(argv, 'season');
  const minMatchesArg = readArg(argv, 'min-matches');
  const shouldWrite = hasFlag(argv, 'write');

  if (!reportPath || !benchDir || !artifactMapPath) {
    process.stderr.write(
      'Usage: bun run scripts/content-eval/media/export-bench.ts --report=<path> --bench-dir=<path> --artifact-map=<json> [--season=s1-image] [--human-overrides=<json>] [--min-matches=40] [--write]\n',
    );
    process.exitCode = 1;
    return;
  }

  const ladder = parseReportLadder(
    JSON.parse(readFileSync(resolve(reportPath), 'utf8')),
  );
  const seasonId = seasonIdArg ?? ladder.seasonId;
  const seasonPath = join(
    resolve(benchDir),
    'data',
    'seasons',
    `${seasonId}.json`,
  );
  const season = seasonSchema.parse(
    JSON.parse(readFileSync(seasonPath, 'utf8')),
  );
  const publicArtifactUrls = JSON.parse(
    readFileSync(resolve(artifactMapPath), 'utf8'),
  ) as Record<string, string>;
  const humanOverrides = overridesPath
    ? (JSON.parse(readFileSync(resolve(overridesPath), 'utf8')) as Record<
        string,
        BenchHumanOverride
      >)
    : undefined;

  const exported = exportPublicBench({
    humanOverrides,
    ladder,
    minRecordedMatches: minMatchesArg
      ? Number.parseInt(minMatchesArg, 10)
      : DEFAULT_MIN_RECORDED_MATCHES,
    publicArtifactUrls,
    season,
  });

  if (shouldWrite) {
    const written = writeBenchExport(benchDir, exported);
    process.stdout.write(
      `Exported ${exported.recordedCount} recorded matches (${exported.voidCount} void) to ${written.journalPath} and ${written.seasonPath}\n`,
    );
  } else {
    process.stdout.write(
      `[dry-run] Validated ${exported.recordedCount} recorded matches (${exported.voidCount} void) for ${exported.season.id}. Pass --write to publish.\n`,
    );
  }
}

const isEntrypoint =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runCli(process.argv.slice(2));
}
