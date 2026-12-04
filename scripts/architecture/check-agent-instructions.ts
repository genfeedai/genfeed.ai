/**
 * Always-on agent instructions stay smaller than the checks they used to restate.
 *
 * `AGENTS.md` and the Cursor rule that includes it are loaded into every agent
 * session. The blinded instruction ablation (`scripts/agent-ablation`) found
 * that more text did not help: 18 runs opened no instruction file, and the
 * 1.1 KB root scored highest, so the skills, subagents, memory notes, slash
 * commands and glossary were deleted. This module holds the prune rule, the
 * result, the byte ceiling that keeps the root at the measured size, the paths
 * the ablation dropped, and checks that replaced deleted prose.
 *
 *   bun run check:agent-instructions
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Drop the larger instruction set unless its median replicate score beats the
 * smaller set by at least 2 points. A missing or tied score keeps the smaller
 * set. Applied A vs B, then B vs C (`scripts/agent-ablation/protocol.json`).
 */
export const PRUNE_RULE = [
  'Drop the larger instruction set unless its median replicate score',
  'beats the smaller set by at least 2 points. A missing or tied score keeps',
  'the smaller set.',
].join(' ');

/** Medians out of 20 from `scripts/agent-ablation/results.json`. */
export const ABLATION_MEDIANS = { A: 19, B: 19, C: 20 } as const;

export const PRUNE_MARGIN = 2;

/** The conditions the prune rule keeps, given the medians. */
export function keptConditions(medians: {
  A: number;
  B: number;
  C: number;
}): readonly ('A' | 'B' | 'C')[] {
  if (medians.A - medians.B >= PRUNE_MARGIN) return ['A', 'B', 'C'];
  if (medians.B - medians.C >= PRUNE_MARGIN) return ['B', 'C'];
  return ['C'];
}

/** What every agent session loads before it reads anything. */
export const ALWAYS_ON_FILES = [
  'AGENTS.md',
  '.cursor/rules/project-rules.mdc',
] as const;

/** Ceiling for the always-on files, in bytes. Lower it when they shrink. */
export const ALWAYS_ON_BYTE_CEILING = 1_487;

/** How far the ceiling may sit above the measured bytes before the check demands a lower ceiling. */
export const ALWAYS_ON_SLACK_BYTES = 128;

/**
 * Text the ablation dropped: skills, subagents, auto-loaded rules, memory
 * notes, slash commands and the glossary all failed the prune rule. Bring one
 * back only with a new ablation in which the larger set wins by the margin.
 * Decisions of record are ADRs in `docs/architecture`.
 */
export const PRUNED_PATHS = [
  '.agents',
  '.claude/agents',
  '.claude/commands',
  '.claude/memory',
  '.claude/rules',
  '.claude/skills',
  '.codex/agents',
  '.codex/memory',
  '.codex/skills',
  'CONTEXT.md',
  'skills-lock.json',
  // Claude Code reads AGENTS.md only while no CLAUDE.md exists.
  'CLAUDE.md',
] as const;

const SCHEMA_FIELD_PATTERN = /\b(?:deletedAt|authProviderId)\b/u;
const LINE_COMMENT_PATTERN = /\/\/.*$/u;
const BUN_RUN_PATTERN = /bun run ([a-z][a-z0-9:-]*)/gu;
const BACKTICK_SCRIPT_PATTERN = /`((?:check|dev|test|audit):[a-z0-9:-]+)`/gu;
const BACKTICK_PATTERN = /`([^`\n]+)`/gu;
const TRAILING_SLASH_PATTERN = /\/$/u;
const PATH_PREFIX_PATTERN =
  /^(?:\.cursor|\.github|\.claude|\.codex|apps|packages|scripts|docs|configs|playwright|skills)\//u;
const ROOT_FILE_PATTERN = /^(?:DESIGN\.md|AGENTS\.md|bun\.lock)$/u;

export type InstructionAudit = {
  alwaysOnBytes: number;
  violations: string[];
};

export function repositoryRoot(): string {
  return fileURLToPath(new URL('../..', import.meta.url));
}

/** Script names an agent is told to run. Lines that forbid a command are skipped. */
export function mentionedScripts(markdown: string): string[] {
  const names = new Set<string>();

  for (const line of markdown.split('\n')) {
    if (line.includes('Never')) continue;

    for (const match of line.matchAll(BUN_RUN_PATTERN)) {
      const name = match[1];
      if (name) names.add(name);
    }
    for (const match of line.matchAll(BACKTICK_SCRIPT_PATTERN)) {
      const name = match[1];
      if (name) names.add(name);
    }
  }

  return [...names].sort();
}

export function backtickRepoPaths(markdown: string): string[] {
  const paths = new Set<string>();

  for (const match of markdown.matchAll(BACKTICK_PATTERN)) {
    const token = match[1];
    if (!token) continue;
    if (
      token.includes('*') ||
      token.includes('<') ||
      token.includes('{') ||
      token.includes(' ') ||
      token.includes('node_modules')
    ) {
      continue;
    }

    const cleaned = token.replace(TRAILING_SLASH_PATTERN, '');
    if (PATH_PREFIX_PATTERN.test(cleaned) || ROOT_FILE_PATTERN.test(cleaned)) {
      paths.add(cleaned);
    }
  }

  return [...paths].sort();
}

export function findForbiddenSchemaFields(schema: string): string[] {
  const found = new Set<string>();

  for (const line of schema.split('\n')) {
    const code = line.replace(LINE_COMMENT_PATTERN, '');
    const match = SCHEMA_FIELD_PATTERN.exec(code);
    if (match?.[0]) found.add(match[0]);
  }

  return [...found].sort();
}

const BLOCK_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//gu;
const LINE_COMMENT_ONLY_PATTERN = /^\s*\/\/.*$/gmu;
const CSS_STYLESHEET_IMPORT =
  /@import\s+(?:url\(\s*)?['"]@ui-sdk\/core\/web\.css['"]/u;
const JS_STYLESHEET_IMPORT =
  /(?:^|[^@\w])(?:from\s+|import\s*\(?|require\s*\()\s*['"]@ui-sdk\/core\/web\.css['"]/u;

/**
 * A real import of the stylesheet. Naming it in a comment, a diagnostic, or a
 * test fixture is not an import.
 */
export function sourceImportsUiSdkWebCss(
  file: string,
  source: string,
): boolean {
  BLOCK_COMMENT_PATTERN.lastIndex = 0;
  LINE_COMMENT_ONLY_PATTERN.lastIndex = 0;

  const code = source
    .replace(BLOCK_COMMENT_PATTERN, '')
    .replace(LINE_COMMENT_ONLY_PATTERN, '');
  const pattern = file.endsWith('.css')
    ? CSS_STYLESHEET_IMPORT
    : JS_STYLESHEET_IMPORT;

  pattern.lastIndex = 0;
  return pattern.test(code);
}

export function filesImportingUiSdkWebCss(
  files: ReadonlyMap<string, string>,
): string[] {
  const hits: string[] = [];

  for (const [file, source] of files) {
    if (file.endsWith('.md') || file.endsWith('.mdc')) continue;
    if (sourceImportsUiSdkWebCss(file, source)) hits.push(file);
  }

  return hits.sort();
}

/** Pruned paths that a tracked file sits at or under again. */
export function trackedPrunedPaths(
  tracked: readonly string[],
  pruned: readonly string[] = PRUNED_PATHS,
): string[] {
  return pruned.filter((entry) =>
    tracked.some((file) => file === entry || file.startsWith(`${entry}/`)),
  );
}

function listTracked(root: string): string[] {
  return execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
}

function readRepoFile(root: string, file: string): string {
  return readFileSync(path.join(root, file), 'utf8');
}

function collectScriptNames(
  root: string,
  tracked: readonly string[],
): Set<string> {
  const names = new Set<string>();

  for (const file of tracked) {
    if (file.includes('node_modules/') || !file.endsWith('package.json')) {
      continue;
    }

    const parsed = JSON.parse(readRepoFile(root, file)) as {
      scripts?: Record<string, string>;
    };
    for (const name of Object.keys(parsed.scripts ?? {})) {
      names.add(name);
    }
  }

  return names;
}

function listUiSdkWebCssImports(root: string): string[] {
  const result = spawnSync(
    'git',
    [
      'grep',
      '-l',
      '-F',
      '-I',
      '@ui-sdk/core/web.css',
      '--',
      '*.ts',
      '*.tsx',
      '*.js',
      '*.jsx',
      '*.css',
      '*.mjs',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    },
  );

  if (result.status === 1) return [];
  if (result.status !== 0) {
    throw new Error(
      result.stderr || 'git grep failed while scanning for ui-sdk web.css',
    );
  }

  return result.stdout
    .split('\n')
    .filter(Boolean)
    .filter((file) => sourceImportsUiSdkWebCss(file, readRepoFile(root, file)))
    .sort();
}

function alwaysOnMarkdown(root: string): string {
  return ALWAYS_ON_FILES.map((file) => readRepoFile(root, file)).join('\n');
}

function alwaysOnByteCount(root: string): number {
  return ALWAYS_ON_FILES.reduce((total, file) => {
    return total + statSync(path.join(root, file)).size;
  }, 0);
}

export function auditRepository(root: string): InstructionAudit {
  const tracked = listTracked(root);
  const instructions = alwaysOnMarkdown(root);
  const scripts = collectScriptNames(root, tracked);
  const violations: string[] = [];

  const alwaysOnBytes = alwaysOnByteCount(root);
  if (alwaysOnBytes > ALWAYS_ON_BYTE_CEILING) {
    violations.push(
      `Always-on instructions are ${alwaysOnBytes} bytes. The ceiling is ${ALWAYS_ON_BYTE_CEILING}. Delete prose a check already enforces.`,
    );
  } else if (ALWAYS_ON_BYTE_CEILING - alwaysOnBytes > ALWAYS_ON_SLACK_BYTES) {
    violations.push(
      `Always-on ceiling slack is ${ALWAYS_ON_BYTE_CEILING - alwaysOnBytes} bytes. Lower ALWAYS_ON_BYTE_CEILING to ${alwaysOnBytes}.`,
    );
  }

  for (const pruned of trackedPrunedPaths(tracked)) {
    violations.push(
      `${pruned} is back. The instruction ablation dropped it (A ${ABLATION_MEDIANS.A}, B ${ABLATION_MEDIANS.B}, C ${ABLATION_MEDIANS.C} out of 20); restore it only with a new ablation it wins by ${PRUNE_MARGIN} points.`,
    );
  }

  for (const name of mentionedScripts(instructions)) {
    if (!scripts.has(name)) {
      violations.push(
        `Always-on instructions tell agents to run "${name}", and no package.json script has that name.`,
      );
    }
  }

  for (const repoPath of backtickRepoPaths(instructions)) {
    const absolute = path.join(root, repoPath);
    try {
      statSync(absolute);
    } catch {
      violations.push(
        `Always-on instructions cite \`${repoPath}\`, and that path does not exist.`,
      );
    }
  }

  for (const file of tracked) {
    if (!file.endsWith('.prisma')) continue;
    const fields = findForbiddenSchemaFields(readRepoFile(root, file));
    for (const field of fields) {
      violations.push(
        `${file} declares \`${field}\`. Soft-delete is isDeleted. users.id is the user reference. Do not add authProviderId or deletedAt.`,
      );
    }
  }

  for (const file of listUiSdkWebCssImports(root)) {
    violations.push(
      [
        `${file} imports @ui-sdk/core/web.css.`,
        'Style ui-sdk parts with DESIGN.md tokens.',
        'The stylesheet restyles bare a, hr, code and kbd and follows the OS',
        'colour scheme instead of data-theme.',
      ].join(' '),
    );
  }

  return { alwaysOnBytes, violations };
}

export function renderReport(audit: InstructionAudit): string {
  const lines = [
    `# Agent instructions`,
    ``,
    `Prune rule: ${PRUNE_RULE}`,
    `Ablation medians out of 20: A ${ABLATION_MEDIANS.A}, B ${ABLATION_MEDIANS.B}, C ${ABLATION_MEDIANS.C}. Kept: ${keptConditions(ABLATION_MEDIANS).join(', ')}.`,
    `Pruned and held out: ${PRUNED_PATHS.join(', ')}.`,
    `Always-on bytes: ${audit.alwaysOnBytes} measured, ceiling ${ALWAYS_ON_BYTE_CEILING}.`,
    ``,
  ];

  if (audit.violations.length > 0) {
    lines.push(
      `## Violations`,
      ``,
      ...audit.violations.map((item) => `- ${item}`),
      ``,
    );
  }

  return lines.join('\n');
}

function isDirectRun(): boolean {
  if (import.meta.main === true) return true;

  return process.argv[1]?.endsWith('check-agent-instructions.ts');
}

if (isDirectRun()) {
  const audit = auditRepository(repositoryRoot());
  process.stdout.write(`${renderReport(audit)}\n`);

  if (audit.violations.length > 0) {
    process.stderr.write(`${audit.violations.join('\n')}\n`);
    process.exit(1);
  }
}
