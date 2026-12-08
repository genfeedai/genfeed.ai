import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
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
export const DEFAULT_CDN_PREFIX = 'benchmark';
export const BENCH_ARTIFACT_CACHE_CONTROL =
  'public, max-age=31536000, immutable';

const CONTENT_TYPE_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

const SIGNED_QUERY_PARAM_PATTERN =
  /^(x-amz-|signature|sig|expires|token|auth|key|policy|key-pair-id|googleaccessid|sv|se|sp|sr|st|skoid|sktid|skt|ske|sks|skv)$/i;

const PRIVATE_HOST_PATTERN =
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|::1|\[::1\]|.*\.(local|internal|lan))$/i;

const PRIVATE_PATH_SEGMENT_PATTERN =
  /\/(tenants?|orgs?|organizations?|private|users?|eval-org|internal)\//i;

const FORBIDDEN_SETTING_KEY_PATTERN =
  /(brandId|organizationId|orgId|userId|tenantId|apiKey|secret|token|authorization|cookie|password)/i;

const SAFE_SEGMENT_PATTERN = /[^a-zA-Z0-9._-]+/g;
const EDGE_DASHES_PATTERN = /^-+|-+$/g;
const TRAILING_SLASHES_PATTERN = /\/+$/;
const EDGE_SLASHES_PATTERN = /^\/+|\/+$/g;

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : undefined;
}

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

export interface S3UploadTransport {
  exists(bucket: string, key: string): Promise<boolean>;
  put(input: {
    bucket: string;
    key: string;
    body: Uint8Array;
    contentType: string;
    cacheControl: string;
  }): Promise<void>;
}

export interface PublishBenchArtifactsInput {
  ladder: MediaLadderSection;
  seasonId: string;
  bucket: string;
  cdnBaseUrl: string;
  cdnPrefix?: string;
  /**
   * Optional pre-resolved download URLs keyed by `ingredientId` or
   * `${taskId}|${contestantId}`. When omitted for an answer, `resolveSourceUrl`
   * is called (for example via the Genfeed product API).
   */
  sourceUrls?: Readonly<Record<string, string>>;
  resolveSourceUrl?: (answer: {
    taskId: string;
    contestantId: string;
    ingredientId: string | null;
    medium: MediaLadderSection['medium'];
  }) => Promise<string | null>;
  fetchImpl?: typeof fetch;
  transport: S3UploadTransport;
}

export interface PublishBenchArtifactsResult {
  publicArtifactUrls: Record<string, string>;
  uploadedKeys: string[];
  skippedExistingKeys: string[];
}

export function createAwsS3UploadTransport(region?: string): S3UploadTransport {
  const client = new S3Client({
    region: region ?? readEnv('AWS_REGION') ?? 'us-east-1',
  });

  return {
    async exists(bucket: string, key: string): Promise<boolean> {
      try {
        await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (error) {
        const status =
          typeof error === 'object' &&
          error !== null &&
          '$metadata' in error &&
          typeof (error as { $metadata?: { httpStatusCode?: unknown } })
            .$metadata?.httpStatusCode === 'number'
            ? (error as { $metadata: { httpStatusCode: number } }).$metadata
                .httpStatusCode
            : null;
        const name =
          error instanceof Error
            ? error.name
            : typeof error === 'object' && error !== null && 'name' in error
              ? String((error as { name?: unknown }).name)
              : '';
        if (status === 404 || name === 'NotFound' || name === 'NoSuchKey') {
          return false;
        }
        throw error;
      }
    },
    async put({ body, bucket, cacheControl, contentType, key }): Promise<void> {
      await client.send(
        new PutObjectCommand({
          Body: body,
          Bucket: bucket,
          CacheControl: cacheControl,
          ContentType: contentType,
          Key: key,
        }),
      );
    },
  };
}

function sanitizeKeySegment(value: string): string {
  return value
    .replace(SAFE_SEGMENT_PATTERN, '-')
    .replace(EDGE_DASHES_PATTERN, '');
}

function normalizeContentType(rawHeader: string | null): string | null {
  if (!rawHeader) return null;
  return rawHeader.split(';')[0]?.trim().toLowerCase() ?? null;
}

/**
 * Resolves each public answer's binary media from its temporary/internal URL,
 * verifies its MIME type, uploads it content-addressed to S3 under
 * `<prefix>/<seasonId>/<taskId>/<contestantId>-<sha256[:12]>.<ext>`, and
 * returns permanent, non-signed HTTPS CDN URLs ready for `exportPublicBench`.
 */
export async function publishBenchArtifacts(
  input: PublishBenchArtifactsInput,
): Promise<PublishBenchArtifactsResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const normalizedBase = input.cdnBaseUrl.replace(TRAILING_SLASHES_PATTERN, '');
  const prefix = (input.cdnPrefix ?? DEFAULT_CDN_PREFIX).replace(
    EDGE_SLASHES_PATTERN,
    '',
  );
  const publicArtifactUrls: Record<string, string> = {};
  const uploadedKeys: string[] = [];
  const skippedExistingKeys: string[] = [];

  for (const answer of input.ladder.answers) {
    if (answer.voidReason !== null) {
      continue;
    }

    const pairKey = `${answer.taskId}|${answer.contestantId}`;
    let sourceUrl =
      input.sourceUrls?.[pairKey] ??
      (answer.ingredientId
        ? input.sourceUrls?.[answer.ingredientId]
        : undefined) ??
      null;

    if (!sourceUrl && input.resolveSourceUrl) {
      sourceUrl = await input.resolveSourceUrl({
        contestantId: answer.contestantId,
        ingredientId: answer.ingredientId,
        medium: input.ladder.medium,
        taskId: answer.taskId,
      });
    }

    if (!sourceUrl) {
      throw new BenchExportRedactionError([
        `answer ${pairKey}: no downloadable source URL available to publish to CDN`,
      ]);
    }

    const response = await fetchImpl(sourceUrl);
    if (!response.ok) {
      throw new BenchExportRedactionError([
        `answer ${pairKey}: failed to fetch source media (HTTP ${response.status})`,
      ]);
    }

    const contentType = normalizeContentType(
      response.headers.get('content-type'),
    );
    const extension = contentType ? CONTENT_TYPE_EXTENSIONS[contentType] : null;
    if (!contentType || !extension) {
      throw new BenchExportRedactionError([
        `answer ${pairKey}: unsupported media content-type "${contentType ?? 'missing'}"`,
      ]);
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) {
      throw new BenchExportRedactionError([
        `answer ${pairKey}: downloaded media payload was empty`,
      ]);
    }

    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const key = [
      prefix,
      sanitizeKeySegment(input.seasonId),
      sanitizeKeySegment(answer.taskId),
      `${sanitizeKeySegment(answer.contestantId)}-${hash}${extension}`,
    ]
      .filter(Boolean)
      .join('/');

    const publicUrl = assertSafePublicArtifactUrl(
      `${normalizedBase}/${key}`,
      `CDN publish ${pairKey}`,
    );

    const alreadyExists = await input.transport.exists(input.bucket, key);
    if (alreadyExists) {
      skippedExistingKeys.push(key);
    } else {
      await input.transport.put({
        body: bytes,
        bucket: input.bucket,
        cacheControl: BENCH_ARTIFACT_CACHE_CONTROL,
        contentType,
        key,
      });
      uploadedKeys.push(key);
    }

    publicArtifactUrls[pairKey] = publicUrl;
    if (answer.ingredientId) {
      publicArtifactUrls[answer.ingredientId] = publicUrl;
    }
  }

  return {
    publicArtifactUrls,
    skippedExistingKeys,
    uploadedKeys,
  };
}

/**
 * Resolves a temporary download URL for an eval-org ingredient via the Genfeed
 * product API (`GET /images/:id` or `GET /videos/:id`). The returned URL is
 * only used transiently to copy bytes onto the public benchmark CDN prefix.
 */
export function createProductApiSourceUrlResolver(options: {
  apiUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}): NonNullable<PublishBenchArtifactsInput['resolveSourceUrl']> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.apiUrl.replace(TRAILING_SLASHES_PATTERN, '');

  return async ({ ingredientId, medium }) => {
    if (!ingredientId) return null;
    const collection = medium === 'video' ? 'videos' : 'images';
    const response = await fetchImpl(
      `${base}/${collection}/${encodeURIComponent(ingredientId)}`,
      {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${options.apiKey}`,
        },
      },
    );
    if (!response.ok) {
      return null;
    }
    const payload = (await response.json()) as {
      data?: { attributes?: { url?: unknown; cdnUrl?: unknown } };
    };
    const attrs = payload.data?.attributes;
    if (typeof attrs?.url === 'string' && attrs.url.length > 0) {
      return attrs.url;
    }
    if (typeof attrs?.cdnUrl === 'string' && attrs.cdnUrl.length > 0) {
      return attrs.cdnUrl;
    }
    return null;
  };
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

async function runCli(argv: readonly string[]): Promise<void> {
  const reportPath = readArg(argv, 'report');
  const benchDir = readArg(argv, 'bench-dir');
  const artifactMapPath = readArg(argv, 'artifact-map');
  const artifactMapOutPath = readArg(argv, 'artifact-map-out');
  const sourceUrlMapPath = readArg(argv, 'source-url-map');
  const overridesPath = readArg(argv, 'human-overrides');
  const seasonIdArg = readArg(argv, 'season');
  const minMatchesArg = readArg(argv, 'min-matches');
  const publishCdn = hasFlag(argv, 'publish-cdn');
  const s3Bucket = readArg(argv, 's3-bucket') ?? readEnv('AWS_S3_BUCKET');
  const cdnBaseUrl =
    readArg(argv, 'cdn-base-url') ?? readEnv('GENFEEDAI_CDN_URL');
  const cdnPrefix = readArg(argv, 'cdn-prefix') ?? DEFAULT_CDN_PREFIX;
  const genfeedApiUrl =
    readArg(argv, 'genfeed-api-url') ?? readEnv('GENFEEDAI_API_URL');
  const shouldWrite = hasFlag(argv, 'write');

  if (!reportPath || !benchDir || (!artifactMapPath && !publishCdn)) {
    process.stderr.write(
      'Usage: bun run scripts/content-eval/media/export-bench.ts --report=<path> --bench-dir=<path> (--artifact-map=<json> | --publish-cdn [--s3-bucket=<bucket>] [--cdn-base-url=<url>] [--source-url-map=<json>] [--genfeed-api-url=<url>]) [--season=s1-image] [--human-overrides=<json>] [--min-matches=40] [--write]\n',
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

  let publicArtifactUrls: Record<string, string> = artifactMapPath
    ? (JSON.parse(readFileSync(resolve(artifactMapPath), 'utf8')) as Record<
        string,
        string
      >)
    : {};

  if (publishCdn) {
    if (!s3Bucket || !cdnBaseUrl) {
      throw new BenchExportRedactionError([
        '--publish-cdn requires --s3-bucket (or AWS_S3_BUCKET) and --cdn-base-url (or GENFEEDAI_CDN_URL)',
      ]);
    }
    const playableAnswers = ladder.answers.filter(
      (answer) => answer.voidReason === null,
    );
    if (!shouldWrite) {
      process.stdout.write(
        `[dry-run] Would publish ${playableAnswers.length} media artifact(s) to s3://${s3Bucket}/${cdnPrefix}/${seasonId}/... (${cdnBaseUrl}). Pass --write to upload and publish.\n`,
      );
      return;
    }

    const sourceUrls = sourceUrlMapPath
      ? (JSON.parse(readFileSync(resolve(sourceUrlMapPath), 'utf8')) as Record<
          string,
          string
        >)
      : undefined;
    const apiKey = readEnv('CONTENT_EVAL_GENFEED_API_KEY');
    const resolveSourceUrl =
      genfeedApiUrl && apiKey
        ? createProductApiSourceUrlResolver({
            apiKey,
            apiUrl: genfeedApiUrl,
          })
        : undefined;

    const published = await publishBenchArtifacts({
      bucket: s3Bucket,
      cdnBaseUrl,
      cdnPrefix,
      ladder,
      resolveSourceUrl,
      seasonId,
      sourceUrls,
      transport: createAwsS3UploadTransport(),
    });
    publicArtifactUrls = {
      ...publicArtifactUrls,
      ...published.publicArtifactUrls,
    };
    if (artifactMapOutPath) {
      const resolvedOut = resolve(artifactMapOutPath);
      mkdirSync(dirname(resolvedOut), { recursive: true });
      writeFileSync(
        resolvedOut,
        `${JSON.stringify(publicArtifactUrls, null, 2)}\n`,
        'utf8',
      );
    }
    process.stdout.write(
      `Published CDN artifacts: ${published.uploadedKeys.length} uploaded, ${published.skippedExistingKeys.length} already present.\n`,
    );
  }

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
  runCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
