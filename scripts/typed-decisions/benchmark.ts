import { DEFAULT_PLATFORM_FEATURE_SETTINGS } from '../../packages/contracts/src/constants/platform-feature-settings.constant';
/**
 * Offline typed-decision benchmark (#4864).
 *
 * Runs a labelled JSONL fixture against a provider adapter — built by the same
 * `createTypedDecisionProvider` the API resolves per call — and prints
 * accuracy, a confusion matrix, per-confidence-bin accuracy (calibration) and
 * p50/p95 latency. No decision point in epic #4863 goes live on a number this
 * script has not printed.
 *
 * Usage (from the repo root, with the API env in place):
 *   bun run bench:typed-decisions -- \
 *     --fixture=apps/server/api/test/fixtures/typed-decisions/reply-bot-intent.example.jsonl \
 *     --min-accuracy=0.8
 *
 * Fixture rows are JSONL: `{ state, expected, source }`, plus `question` and
 * (for a choice) `options` — on the row, or once on the command line with
 * `--question` / `--options`. The kind is read off `expected`: a string is a
 * choice, a number a score, a boolean a decision.
 *
 * Flags:
 *   --fixture=<path>        required, JSONL fixture
 *   --provider=<name>       adapter to benchmark (default jev). Which provider
 *                           a deployment actually runs is an operator setting
 *                           in /admin (#4908), which this script has no
 *                           database to read, so it is named here.
 *   --state-filter=<k>=<v>  keep only rows whose `state.<k>` is one of the
 *                           comma-separated values. A fixture may deliberately
 *                           cover more ground than the decision point meets in
 *                           production — #4869's model-discovery set carries
 *                           hand-seeded providers no watcher can discover — and
 *                           a rollout gate has to read the reachable subset,
 *                           not the whole file
 *   --min-accuracy=<0..1>   exit non-zero below this accuracy
 *   --question=<text>       default question for rows that omit one
 *   --options=a,b,c         default choice options
 *   --descriptions=<path>   JSON object of one-line option descriptions, sent
 *                           with a choice the way a call site sends them
 *   --score-tolerance=<n>   |answer - expected| that still counts (default 0.1)
 *   --timeout-ms=<n>        per-call budget (default platform typed decision timeout)
 *
 * `--mode=media` runs the media-gate benchmark instead (#4883): readiness
 * against the seeded spec table, moderation against the labelled set, and
 * the media-text decisions. Its flags are documented in `media-benchmark.ts`.
 *
 * The npm script passes `--tsconfig-override` so Bun applies the repo's path
 * aliases to the API sources this file pulls in. Bun prints a cosmetic
 * "Internal error: directory mismatch" notice for that flag; ignore it.
 */

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { createTypedDecisionProvider } from '@api/services/typed-decisions/typed-decision-provider.factory';
import {
  JEV_TYPED_DECISION_PROVIDER_NAME,
  TYPED_DECISION_DEFAULT_TIMEOUT_MS,
} from '@api/services/typed-decisions/typed-decisions.constants';
import {
  parseTypedDecisionProvider,
  TYPED_DECISION_PROVIDER_NAMES,
} from '@genfeedai/contracts/constants';
import type {
  TypedDecisionAnswer,
  TypedDecisionDeterministicAnswer,
  TypedDecisionProvider,
  TypedDecisionProviderName,
} from '@genfeedai/contracts/interfaces';
import { readRecordOrUndefined } from '@genfeedai/utils/data/extract.util';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { createLogger, format, transports } from 'winston';
import { runMediaBenchmark } from './media-benchmark';
import {
  type BenchmarkOutcome,
  formatAccuracy,
  isCorrectAnswer,
  percentile,
  renderCalibration,
  renderConfusionMatrix,
} from './report';

const DEFAULT_SCORE_TOLERANCE = 0.1;

interface BenchmarkStateFilter {
  key: string;
  values: string[];
}

interface BenchmarkFixtureRow {
  expected: TypedDecisionDeterministicAnswer;
  options?: string[];
  question?: string;
  source: string;
  state: Record<string, unknown>;
}

interface BenchmarkDefaults {
  descriptions?: Record<string, string>;
  options: string[];
  question: string;
}

function readFlag(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv
    .find((argument) => argument.startsWith(prefix))
    ?.slice(prefix.length);
}

function readNumberFlag(name: string): number | undefined {
  const raw = readFlag(name);
  if (raw === undefined) {
    return undefined;
  }

  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`--${name} must be a number, got "${raw}"`);
  }

  return parsed;
}

function parseRow(line: string, index: number): BenchmarkFixtureRow {
  const row = readRecordOrUndefined(JSON.parse(line));
  const state = readRecordOrUndefined(row?.state);
  const expected = row?.expected;

  if (!row || !state) {
    throw new Error(`Fixture row ${index + 1} has no object \`state\``);
  }
  if (
    typeof expected !== 'string' &&
    typeof expected !== 'number' &&
    typeof expected !== 'boolean'
  ) {
    throw new Error(
      `Fixture row ${index + 1} has no string/number/boolean \`expected\``,
    );
  }

  const options = row.options;
  const question = row.question;

  return {
    expected,
    ...(Array.isArray(options)
      ? { options: options.map((option) => String(option)) }
      : {}),
    ...(typeof question === 'string' ? { question } : {}),
    source: typeof row.source === 'string' ? row.source : 'unknown',
    state,
  };
}

function readStateFilter(): BenchmarkStateFilter | undefined {
  const raw = readFlag('state-filter');
  if (raw === undefined) {
    return undefined;
  }

  const separatorIndex = raw.indexOf('=');
  const key = separatorIndex > 0 ? raw.slice(0, separatorIndex).trim() : '';
  const values = raw
    .slice(separatorIndex + 1)
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  if (key.length === 0 || values.length === 0) {
    throw new Error(
      `--state-filter must be <key>=<value[,value]>, got "${raw}"`,
    );
  }

  return { key, values };
}

function applyStateFilter(
  rows: BenchmarkFixtureRow[],
  filter: BenchmarkStateFilter | undefined,
): BenchmarkFixtureRow[] {
  if (!filter) {
    return rows;
  }

  const selected = rows.filter((row) =>
    filter.values.includes(String(row.state[filter.key] ?? '')),
  );

  if (selected.length === 0) {
    throw new Error(
      `--state-filter ${filter.key}=${filter.values.join(',')} selected no rows`,
    );
  }

  return selected;
}

function loadFixture(path: string): BenchmarkFixtureRow[] {
  const rows = readFileSync(path, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('//'))
    .map(parseRow);

  if (rows.length === 0) {
    throw new Error(`Fixture ${path} has no rows`);
  }

  return rows;
}

async function answerRow(
  provider: TypedDecisionProvider,
  row: BenchmarkFixtureRow,
  defaults: BenchmarkDefaults,
  timeoutMs: number,
): Promise<TypedDecisionAnswer<TypedDecisionDeterministicAnswer> | null> {
  const question = row.question ?? defaults.question;
  const options = row.options ?? defaults.options;
  const signal = AbortSignal.timeout(timeoutMs);

  if (typeof row.expected === 'boolean') {
    return provider.decide({ question, state: row.state }, { signal });
  }
  if (typeof row.expected === 'number') {
    return provider.score({ question, state: row.state }, { signal });
  }
  if (options.length === 0) {
    throw new Error(
      'A choice fixture needs --options=a,b,c or an `options` field per row',
    );
  }

  return provider.choose(
    {
      ...(defaults.descriptions ? { descriptions: defaults.descriptions } : {}),
      options,
      question,
      state: row.state,
    },
    { signal },
  );
}

function buildLogger(): LoggerService {
  return new LoggerService(
    createLogger({
      format: format.simple(),
      level: 'warn',
      // Keep the report on stdout clean; provider warnings go to stderr.
      transports: [new transports.Console({ stderrLevels: ['error', 'warn'] })],
    }),
  );
}

/** Named on the command line, since there is no settings row to read here. */
function resolveProviderName(): TypedDecisionProviderName {
  const raw = readFlag('provider');
  if (raw === undefined) {
    return JEV_TYPED_DECISION_PROVIDER_NAME;
  }

  const parsed = parseTypedDecisionProvider(raw);
  if (parsed !== raw) {
    throw new Error(
      `--provider must be one of ${TYPED_DECISION_PROVIDER_NAMES.join(', ')}, got "${raw}"`,
    );
  }

  return parsed;
}

function resolveTimeoutMs(_configService: ConfigService): number {
  const flag = readNumberFlag('timeout-ms');
  if (flag !== undefined && flag > 0) {
    return flag;
  }

  const configured = DEFAULT_PLATFORM_FEATURE_SETTINGS.typedDecisionTimeoutMs;

  return Number.isFinite(configured) && configured > 0
    ? configured
    : TYPED_DECISION_DEFAULT_TIMEOUT_MS;
}

async function main(): Promise<void> {
  if (readFlag('mode') === 'media') {
    const configService = new ConfigService();
    const logger = buildLogger();
    await runMediaBenchmark({
      configService,
      decisionProvider: createTypedDecisionProvider(
        resolveProviderName(),
        configService,
        logger,
      ),
      logger,
      readFlag,
      readNumberFlag,
      timeoutMs: resolveTimeoutMs(configService),
    });
    return;
  }

  const fixturePath = readFlag('fixture');
  if (!fixturePath) {
    throw new Error('--fixture=<path to a labelled JSONL file> is required');
  }

  const configService = new ConfigService();
  const provider = createTypedDecisionProvider(
    resolveProviderName(),
    configService,
    buildLogger(),
  );
  const stateFilter = readStateFilter();
  const allRows = loadFixture(fixturePath);
  const rows = applyStateFilter(allRows, stateFilter);
  const timeoutMs = resolveTimeoutMs(configService);
  const scoreTolerance =
    readNumberFlag('score-tolerance') ?? DEFAULT_SCORE_TOLERANCE;
  const descriptionsPath = readFlag('descriptions');
  const descriptions = descriptionsPath
    ? readRecordOrUndefined(JSON.parse(readFileSync(descriptionsPath, 'utf8')))
    : undefined;
  const defaults: BenchmarkDefaults = {
    ...(descriptions
      ? {
          descriptions: Object.fromEntries(
            Object.entries(descriptions).map(([key, value]) => [
              key,
              String(value),
            ]),
          ),
        }
      : {}),
    options: (readFlag('options') ?? '')
      .split(',')
      .map((option) => option.trim())
      .filter(Boolean),
    question: readFlag('question') ?? 'Which label fits this state?',
  };

  const outcomes: BenchmarkOutcome[] = [];
  for (const row of rows) {
    const startedAt = Date.now();
    // Sequential on purpose: a benchmark that batches measures the vendor's
    // concurrency, not the latency a request path would see.
    const answer = await answerRow(provider, row, defaults, timeoutMs);
    outcomes.push({
      expected: row.expected,
      isCorrect:
        answer !== null &&
        isCorrectAnswer(row.expected, answer.value, scoreTolerance),
      latencyMs: Date.now() - startedAt,
      ...(answer === null
        ? {}
        : { confidence: answer.confidence, predicted: answer.value }),
    });
  }

  const answered = outcomes.filter(
    (outcome) => outcome.predicted !== undefined,
  );
  const correct = answered.filter((outcome) => outcome.isCorrect).length;
  const accuracy = answered.length === 0 ? 0 : correct / answered.length;
  const latencies = outcomes.map((outcome) => outcome.latencyMs);

  let report = '\nTyped decision benchmark\n';
  report += `  fixture:   ${fixturePath}\n`;
  report += `  provider:  ${provider.name}\n`;
  report += `  timeout:   ${timeoutMs}ms\n`;
  if (stateFilter) {
    report += `  filter:    state.${stateFilter.key} in ${stateFilter.values.join(', ')}\n`;
    report += `  rows:      ${rows.length} of ${allRows.length} selected\n`;
  } else {
    report += `  rows:      ${rows.length}\n`;
  }
  report += `  answered:  ${formatAccuracy(answered.length, rows.length)}\n`;
  report += `  accuracy:  ${formatAccuracy(correct, answered.length)}\n`;
  report += `  latency:   p50 ${percentile(latencies, 0.5)}ms · p95 ${percentile(latencies, 0.95)}ms\n`;
  report += `\nConfusion matrix\n${renderConfusionMatrix(outcomes)}`;
  report += `\nCalibration (accuracy by confidence bin)\n${renderCalibration(outcomes)}`;

  const minAccuracy = readNumberFlag('min-accuracy');
  if (minAccuracy !== undefined) {
    const isPassing = answered.length > 0 && accuracy >= minAccuracy;
    report += `\nBaseline ${minAccuracy}: ${isPassing ? 'PASS' : 'FAIL'}\n`;
    if (!isPassing) {
      process.exitCode = 1;
    }
  }

  if (answered.length === 0) {
    report += `\nNo answers: the bound provider is "${provider.name}". Pass --provider=jev with a TYPESAFE_API_KEY in the environment to benchmark a real provider.\n`;
  }

  process.stdout.write(report);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Typed decision benchmark failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
