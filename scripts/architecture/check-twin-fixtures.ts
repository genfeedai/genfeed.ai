import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  findValueViolations,
  formatViolations,
  type RecordingViolation,
} from '../../playwright/e2e/utils/recorded-api/recording';

/**
 * Provider twin fixtures are committed to a public repository, so they hold
 * seeded fixture data only, the same bar as the e2e recordings (#7426): no
 * token, key, real email or production hostname. Binary media is not scanned.
 */

export const TWIN_FIXTURES_DIRECTORY = 'packages/twins/fixtures';

const QUOTES = /^["']|["',]$/gu;

const BINARY_EXTENSIONS = new Set([
  '.gif',
  '.jpeg',
  '.jpg',
  '.mp3',
  '.mp4',
  '.png',
  '.wav',
  '.webm',
  '.webp',
]);

const ASSIGNMENT_LINE = /^\s*["']?([A-Za-z0-9_.-]+)["']?\s*[=:]\s*(\S.*?)\s*$/u;

/** `api_key=value` or `password: value` lines of a plain text fixture. */
function assignmentViolations(
  text: string,
  file: string,
): RecordingViolation[] {
  const violations: RecordingViolation[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    const match = ASSIGNMENT_LINE.exec(line);
    if (match === null) {
      continue;
    }
    const [, key, value] = match;
    for (const violation of findValueViolations(
      { [key]: value.replace(QUOTES, '') },
      `${file}:${index + 1}`,
    )) {
      if (violation.reason.includes('holds a value')) {
        violations.push(violation);
      }
    }
  }
  return violations;
}

export interface TwinFixtureCheckResult {
  fileCount: number;
  violations: Array<RecordingViolation & { file: string }>;
}

function listFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

export function checkTwinFixtures(
  options: { files?: string[]; rootDir?: string } = {},
): TwinFixtureCheckResult {
  const rootDir = options.rootDir ?? process.cwd();
  const files = (
    options.files ?? listFiles(path.join(rootDir, TWIN_FIXTURES_DIRECTORY))
  ).filter((file) => !BINARY_EXTENSIONS.has(path.extname(file).toLowerCase()));

  const violations: TwinFixtureCheckResult['violations'] = [];
  for (const file of files) {
    const relative = path.relative(rootDir, file).replaceAll('\\', '/');
    const text = readFileSync(file, 'utf8');
    let value: unknown = text;
    if (path.extname(file).toLowerCase() === '.json') {
      try {
        value = JSON.parse(text);
      } catch (error) {
        violations.push({
          file: relative,
          location: relative,
          reason: `not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        });
        continue;
      }
    }
    const found =
      typeof value === 'string'
        ? [
            ...findValueViolations(value, relative),
            ...assignmentViolations(value, relative),
          ]
        : findValueViolations(value, relative);
    for (const violation of found) {
      violations.push({ ...violation, file: relative });
    }
  }
  return { fileCount: files.length, violations };
}

function isMainModule(): boolean {
  const entryPoint = process.argv[1];
  return Boolean(entryPoint) && path.resolve(entryPoint) === __filename;
}

if (isMainModule()) {
  const stagedFiles = process.argv.slice(2).map((file) => path.resolve(file));
  const result = checkTwinFixtures(
    stagedFiles.length > 0 ? { files: stagedFiles } : {},
  );

  if (result.violations.length > 0) {
    console.error('Provider twin fixtures must hold fixture data only:');
    console.error(formatViolations(result.violations));
    process.exit(1);
  }
  console.log(
    `Twin fixture guard passed: ${result.fileCount} fixture file(s) hold fixture data only.`,
  );
}
