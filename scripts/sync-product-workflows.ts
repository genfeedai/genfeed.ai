#!/usr/bin/env bun
/**
 * Pins the public workflows into the monorepo.
 *
 *   bun scripts/sync-product-workflows.ts <path to a clean genfeedai/catalog checkout> <40-character commit>
 *   bun scripts/sync-product-workflows.ts --check
 *
 * It copies every `workflows/<key>/workflow.json` of the catalog into this
 * repository's `workflows/`, records the commit and a SHA-256 per file in
 * `workflows/catalog.lock.json`, and generates
 * `packages/contracts/src/constants/workflow-catalog.generated.ts`,
 * the typed data the API and the store sync read, and
 * `packages/actions/src/registry/mcp-catalog/catalog-workflows.generated.ts`,
 * the key and wording of each workflow MCP lists. `--check` fails when
 * the pinned files, the lock or the generated file disagree. A workflow that
 * names a node type, an input type or an action the app does not know refuses the whole
 * sync, so the previous pin, lock and generated file stay as they were. Change a
 * workflow in genfeedai/catalog, then run this again with the new commit.
 *
 * Every model a workflow node names must be a full key (`owner/name`) that is in
 * the model catalog and not retired. A model approved through the provider catalog has no
 * code entry: pass its key in `GENFEED_APPROVED_MODEL_KEYS` (comma separated).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KNOWN_ACTION_IDS } from '../packages/actions/src/registry/action-registry';
import { UNIFIED_MODEL_CATALOG } from '../packages/contracts/src/constants/model-catalog.constant';
import { workflowCatalogProblems } from '../packages/contracts/src/constants/workflow-catalog.constant';
import { ModelLifecycle } from '../packages/contracts/src/enums/model.enum';

export const SOURCE_REPOSITORY = 'https://github.com/genfeedai/catalog';
/** The folder of the catalog repository that holds the workflows. */
const SOURCE_WORKFLOWS_FOLDER = 'workflows';
const WORKFLOW_FILE = 'workflow.json';
const GIT_SHA_PATTERN = /^[a-f0-9]{40}$/;
const SAFE_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PINNED_DIRECTORY = join(ROOT, 'workflows');
const LOCK_FILE = join(PINNED_DIRECTORY, 'catalog.lock.json');
const GENERATED_FILE = join(
  ROOT,
  'packages/contracts/src/constants/workflow-catalog.generated.ts',
);
const GENERATED_MCP_FILE = join(
  ROOT,
  'packages/actions/src/registry/mcp-catalog/catalog-workflows.generated.ts',
);

export interface WorkflowCatalogLock {
  files: Array<{ path: string; sha256: string }>;
  schemaVersion: 1;
  sourceCommit: string;
  sourceCommittedAt: string;
  sourceRepository: string;
}

function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

function git(source: string, ...args: string[]): string {
  return execFileSync('git', ['-C', source, ...args], {
    encoding: 'utf8',
  }).trim();
}

function validateSource(source: string, commit: string): string {
  if (!GIT_SHA_PATTERN.test(commit))
    throw new Error('A full source commit SHA is required');
  if (
    realpathSync(git(source, 'rev-parse', '--show-toplevel')) !==
    realpathSync(source)
  )
    throw new Error('Source directory must be the repository root');
  const origin = git(source, 'remote', 'get-url', 'origin');
  if (![SOURCE_REPOSITORY, `${SOURCE_REPOSITORY}.git`].includes(origin))
    throw new Error('Wrong source repository');
  if (git(source, 'rev-parse', 'HEAD') !== commit)
    throw new Error('Wrong source revision');
  if (git(source, 'status', '--porcelain', '--untracked-files=all'))
    throw new Error('Source checkout must be clean');
  return new Date(
    git(source, 'show', '-s', '--format=%cI', commit),
  ).toISOString();
}

function workflowPath(key: string): string {
  return `${key}/${WORKFLOW_FILE}`;
}

/**
 * The models a pinned workflow may name: every key of the model catalog with
 * its lifecycle, plus models approved through the provider catalog, which have
 * no code entry. Pass those in `GENFEED_APPROVED_MODEL_KEYS`, comma separated.
 */
export function approvedModels(
  extraKeys: string = process.env.GENFEED_APPROVED_MODEL_KEYS ?? '',
): ReadonlyMap<string, ModelLifecycle> {
  const models = new Map<string, ModelLifecycle>(
    UNIFIED_MODEL_CATALOG.map((entry) => [entry.key, entry.lifecycle]),
  );
  for (const key of extraKeys.split(',')) {
    const approved = key.trim();
    // A catalog entry keeps its lifecycle: an approval cannot un-retire it.
    if (approved && !models.has(approved))
      models.set(approved, ModelLifecycle.AVAILABLE);
  }
  return models;
}

/** The generated module for a pinned catalog: one array, in key order. */
export function renderGenerated(
  keys: readonly string[],
  commit: string,
  committedAt: string,
  readWorkflow: (path: string) => string,
  models: ReadonlyMap<string, ModelLifecycle> = approvedModels(),
): string {
  const items = keys.map((key) => {
    const path = workflowPath(key);
    const workflow = JSON.parse(readWorkflow(path)) as unknown;
    const problems = workflowCatalogProblems(workflow, {
      knownActionIds: KNOWN_ACTION_IDS,
      models,
    });
    if (problems.length > 0) throw new Error(`${path}: ${problems.join('; ')}`);
    if ((workflow as { key: string }).key !== key)
      throw new Error(`${path}: key must match the folder`);
    return workflow;
  });
  return [
    '// biome-ignore-all lint: generated file',
    '// biome-ignore-all format: generated file',
    `// Generated by scripts/sync-product-workflows.ts from genfeedai/catalog@${commit}.`,
    '// Do not edit. Change the workflow in that repository, then run `bun run workflows:sync`.',
    '',
    "import type { WorkflowCatalogWorkflow } from './workflow-catalog.constant';",
    '',
    // What the running build carries, so an admin refresh can tell a newer commit from an older one.
    `export const WORKFLOW_CATALOG_SOURCE = { commit: '${commit}', committedAt: '${committedAt}' } as const;`,
    '',
    // One workflow per line: the readable source is workflows/<key>/workflow.json.
    'export const WORKFLOW_CATALOG_DATA: readonly WorkflowCatalogWorkflow[] = [',
    ...items.map((item) => `  ${JSON.stringify(item)},`),
    '];',
    '',
  ].join('\n');
}

/** The key, name and description of each pinned workflow, as MCP lists them. */
export function renderMcpWorkflows(
  keys: readonly string[],
  readWorkflow: (path: string) => string,
): string {
  return [
    '// biome-ignore-all lint: generated file',
    '// biome-ignore-all format: generated file',
    '// Generated by scripts/sync-product-workflows.ts. Do not edit.',
    '',
    'export const PINNED_CATALOG_WORKFLOWS: Readonly<Record<string, string>> = {',
    ...keys.map((key) => {
      const { description, label } = JSON.parse(
        readWorkflow(workflowPath(key)),
      ) as { description: string; label: string };
      return `  ${JSON.stringify(key)}: ${JSON.stringify(`${label}: ${description}`)},`;
    }),
    '};',
    '',
  ].join('\n');
}

function listKeys(directory: string): string[] {
  return readdirSync(directory)
    .filter((entry) => statSync(join(directory, entry)).isDirectory())
    .filter((entry) => !entry.startsWith('.'))
    .sort();
}

function listPinnedFiles(): string[] {
  return listKeys(PINNED_DIRECTORY).flatMap((key) =>
    readdirSync(join(PINNED_DIRECTORY, key))
      .sort()
      .map((file) => `${key}/${file}`),
  );
}

/** Throws when the pinned files, the lock and the generated module disagree. */
export function checkPins(): void {
  const lock = JSON.parse(
    readFileSync(LOCK_FILE, 'utf8'),
  ) as WorkflowCatalogLock;
  if (lock.schemaVersion !== 1) throw new Error('Unknown lock version');
  if (lock.sourceRepository !== SOURCE_REPOSITORY)
    throw new Error('Lock names the wrong source repository');
  if (!GIT_SHA_PATTERN.test(lock.sourceCommit))
    throw new Error('Lock has no source commit');

  const keys = listKeys(PINNED_DIRECTORY);
  const expected = keys.map(workflowPath);
  if (JSON.stringify(listPinnedFiles()) !== JSON.stringify(expected))
    throw new Error(
      `workflows/ must hold exactly one ${WORKFLOW_FILE} per folder. Run bun run workflows:sync.`,
    );
  if (
    JSON.stringify(lock.files.map((file) => file.path)) !==
    JSON.stringify(expected)
  )
    throw new Error('The lock does not list the pinned files');
  for (const file of lock.files) {
    if (sha256(readFileSync(join(PINNED_DIRECTORY, file.path))) !== file.sha256)
      throw new Error(`${file.path} was edited after it was pinned`);
  }

  const generated = renderGenerated(
    keys,
    lock.sourceCommit,
    lock.sourceCommittedAt,
    (path) => readFileSync(join(PINNED_DIRECTORY, path), 'utf8'),
  );
  if (readFileSync(GENERATED_FILE, 'utf8') !== generated)
    throw new Error(
      'workflow-catalog.generated.ts does not match workflows/. Run bun run workflows:sync.',
    );
  const mcpWorkflows = renderMcpWorkflows(keys, (path) =>
    readFileSync(join(PINNED_DIRECTORY, path), 'utf8'),
  );
  if (readFileSync(GENERATED_MCP_FILE, 'utf8') !== mcpWorkflows)
    throw new Error(
      'catalog-workflows.generated.ts does not match workflows/. Run bun run workflows:sync.',
    );
}

export function syncWorkflows(source: string, commit: string): number {
  const sourceCommittedAt = validateSource(source, commit);
  const sourceFolder = join(source, SOURCE_WORKFLOWS_FOLDER);
  const keys = listKeys(sourceFolder);
  if (keys.length === 0) throw new Error('The catalog holds no workflows');

  const files = new Map<string, Buffer>();
  for (const key of keys) {
    if (!SAFE_NAME_PATTERN.test(key))
      throw new Error(`Unsafe workflow key: ${key}`);
    const path = workflowPath(key);
    if (!existsSync(join(sourceFolder, path)))
      throw new Error(`${path} is missing`);
    files.set(path, readFileSync(join(sourceFolder, path)));
  }
  // Everything that can fail is computed before the first write, so a bad
  // workflow leaves the previous pins, lock and generated file untouched.
  const generated = renderGenerated(keys, commit, sourceCommittedAt, (path) =>
    (files.get(path) as Buffer).toString('utf8'),
  );

  const mcpWorkflows = renderMcpWorkflows(keys, (path) =>
    (files.get(path) as Buffer).toString('utf8'),
  );

  rmSync(PINNED_DIRECTORY, { force: true, recursive: true });
  for (const [path, content] of files) {
    mkdirSync(dirname(join(PINNED_DIRECTORY, path)), { recursive: true });
    writeFileSync(join(PINNED_DIRECTORY, path), content);
  }
  const lock: WorkflowCatalogLock = {
    files: [...files.keys()]
      .sort()
      .map((path) => ({ path, sha256: sha256(files.get(path) as Buffer) })),
    schemaVersion: 1,
    sourceCommit: commit,
    sourceCommittedAt,
    sourceRepository: SOURCE_REPOSITORY,
  };
  writeFileSync(LOCK_FILE, `${JSON.stringify(lock, null, 2)}\n`);
  writeFileSync(GENERATED_FILE, generated);
  writeFileSync(GENERATED_MCP_FILE, mcpWorkflows);
  checkPins();
  return files.size;
}

if (import.meta.main) {
  const [first, second] = process.argv.slice(2);
  if (first === '--check') {
    checkPins();
    process.stdout.write('Workflow pin is consistent\n');
  } else if (first && second) {
    const count = syncWorkflows(resolve(first), second);
    process.stdout.write(`Pinned ${count} workflows at ${second}\n`);
  } else {
    process.stderr.write(
      'Usage: sync-product-workflows.ts <source checkout> <commit> | --check\n',
    );
    process.exit(1);
  }
}
