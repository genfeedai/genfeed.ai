/**
 * Always-on agent instructions stay smaller than the checks they used to restate.
 *
 * `AGENTS.md` and the Cursor rule that includes it are loaded into every agent
 * session. The blinded instruction ablation (`scripts/agent-ablation`) found
 * that more text did not help: 18 runs opened no instruction file, and the
 * 1.1 KB root scored highest. This module holds the prune rule, the result,
 * the byte ceiling that keeps the root at the measured size, the paths the
 * ablation dropped, and the checks that replaced the deleted prose.
 *
 *   bun run check:agent-instructions
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readlinkSync, statSync } from 'node:fs';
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
 * Text the ablation dropped. Each path loaded into a session (a skill list, a
 * subagent list, auto-loaded rules) and failed the prune rule. Bring one back
 * only with a new ablation in which the larger set wins by the margin.
 */
export const PRUNED_PATHS = [
  '.agents/skills',
  '.claude/agents',
  '.claude/rules',
  '.claude/skills',
  '.codex/agents',
  '.codex/skills',
  'skills-lock.json',
  // Claude Code reads AGENTS.md only while no CLAUDE.md exists.
  'CLAUDE.md',
] as const;

export const EXPECTED_SYMLINKS: Readonly<Record<string, string>> = {
  '.claude/memory': '../.agents/memory',
  '.codex/memory': '../.agents/memory',
};

const SCHEMA_FIELD_PATTERN = /\b(?:deletedAt|authProviderId)\b/u;
const LINE_COMMENT_PATTERN = /\/\/.*$/u;
const BUN_RUN_PATTERN = /bun run ([a-z][a-z0-9:-]*)/gu;
const BACKTICK_SCRIPT_PATTERN = /`((?:check|dev|test|audit):[a-z0-9:-]+)`/gu;
const BACKTICK_PATTERN = /`([^`\n]+)`/gu;
const TRAILING_SLASH_PATTERN = /\/$/u;
const AT_INCLUDE_PATTERN = /@(\.[A-Za-z0-9_./-]+)/gu;
const PATH_PREFIX_PATTERN =
  /^(?:\.agents|\.cursor|\.github|\.claude|\.codex|apps|packages|scripts|docs|configs|playwright|skills)\//u;
const ROOT_FILE_PATTERN = /^(?:DESIGN\.md|AGENTS\.md|bun\.lock)$/u;
const SKILL_DIR_PATTERN = /^(?:\.agents\/skills|skills)\/([^/]+)\//u;

export type InstructionKind =
  | 'always-on'
  | 'architecture'
  | 'decision-record'
  | 'judgment'
  | 'on-demand-doc'
  | 'product-prompt'
  | 'skill';

export type FileSize = {
  bytes: number;
  file: string;
  kind: InstructionKind;
};

export type InstructionAudit = {
  alwaysOnBytes: number;
  citation: {
    inScope: number;
    reached: number;
    uncitedDocs: FileSize[];
    uncitedSkills: string[];
  };
  inventory: FileSize[];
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

export function mismatchedSymlinks(
  actual: ReadonlyMap<string, string | null>,
  expected: Readonly<Record<string, string>> = EXPECTED_SYMLINKS,
): string[] {
  const violations: string[] = [];

  for (const [file, target] of Object.entries(expected)) {
    const found = actual.get(file);
    if (found !== target) {
      violations.push(
        `${file} must be a symlink to ${target} (found ${found ?? 'nothing'}).`,
      );
    }
  }

  return violations;
}

export function classifyInstructionFile(file: string): InstructionKind {
  if (file === 'AGENTS.md' || file.startsWith('.cursor/rules/')) {
    return 'always-on';
  }
  if (file.startsWith('skills/')) return 'product-prompt';
  if (file.startsWith('.agents/skills/')) return 'skill';
  if (
    file.startsWith('docs/architecture/') ||
    file.startsWith('.agents/memory/architecture/')
  ) {
    return 'architecture';
  }
  if (file.includes('/spec-') || file.startsWith('.agents/memory/spec-')) {
    return 'decision-record';
  }
  if (file.startsWith('.agents/memory/feedback_')) return 'judgment';
  if (
    file.startsWith('.agents/memory/project_') ||
    file.startsWith('.agents/memory/system_')
  ) {
    return 'decision-record';
  }
  return 'on-demand-doc';
}

export function inInstructionScope(file: string): boolean {
  if (!file.endsWith('.md') && !file.endsWith('.mdc')) return false;

  return (
    file === 'AGENTS.md' ||
    file.startsWith('.cursor/rules/') ||
    file.startsWith('.agents/') ||
    file.startsWith('docs/architecture/') ||
    file.startsWith('docs/agent') ||
    file.startsWith('skills/')
  );
}

export function citationsIn(markdown: string, fromFile: string): string[] {
  const citations = new Set<string>();
  const add = (target: string): void => {
    const resolved = resolveCitation(fromFile, target);
    if (resolved) citations.add(resolved);
  };

  for (const target of markdownLinkTargets(markdown)) {
    add(target);
  }
  for (const match of markdown.matchAll(AT_INCLUDE_PATTERN)) {
    const target = match[1];
    if (target) add(target);
  }
  for (const repoPath of backtickRepoPaths(markdown)) {
    citations.add(repoPath);
  }

  return [...citations];
}

export function citationClosure(
  files: ReadonlyMap<string, string>,
  seeds: readonly string[],
): Set<string> {
  const reached = new Set<string>();
  const queue = [...seeds];

  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || reached.has(file)) continue;

    const markdown = files.get(file);
    if (markdown === undefined) continue;
    reached.add(file);

    for (const next of citationsIn(markdown, file)) {
      if (files.has(next)) {
        queue.push(next);
        continue;
      }

      // A mention of a tree root (`.agents/memory`) is not a read of every file
      // under it. Expand only a specific directory, three or more segments deep.
      if (next.split('/').length < 3) continue;

      const prefix = `${next}/`;
      for (const candidate of files.keys()) {
        if (candidate.startsWith(prefix)) queue.push(candidate);
      }
    }
  }

  return reached;
}

export function skillDirectory(file: string): string | null {
  const match = SKILL_DIR_PATTERN.exec(file);
  if (!match?.[1]) return null;
  const root = file.startsWith('skills/') ? 'product' : 'agent';
  return `${root}:${match[1]}`;
}

function markdownLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  let searchFrom = 0;

  while (searchFrom < markdown.length) {
    const open = markdown.indexOf('](', searchFrom);
    if (open === -1) break;

    const close = markdown.indexOf(')', open + 2);
    if (close === -1) break;

    const target = markdown.slice(open + 2, close).trim();
    if (target.length > 0 && !target.includes(' ') && !target.includes('\n')) {
      targets.push(target);
    }

    searchFrom = open + 2;
  }

  return targets;
}

function resolveCitation(fromFile: string, target: string): string {
  const bare = target.split('#')[0]?.split('?')[0] ?? '';
  if (
    bare.length === 0 ||
    bare.startsWith('http://') ||
    bare.startsWith('https://') ||
    bare.startsWith('mailto:')
  ) {
    return '';
  }

  const relative = bare.startsWith('/') ? bare.slice(1) : bare;
  const directory = fromFile.includes('/')
    ? fromFile.slice(0, fromFile.lastIndexOf('/'))
    : '';
  const joined = directory ? `${directory}/${relative}` : relative;
  return normalizeRepoPath(joined);
}

function normalizeRepoPath(repoPath: string): string {
  const parts: string[] = [];

  for (const part of repoPath.split('/')) {
    if (part.length === 0 || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }

  return parts.join('/');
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

function readSymlinks(root: string): Map<string, string | null> {
  const actual = new Map<string, string | null>();

  for (const file of Object.keys(EXPECTED_SYMLINKS)) {
    try {
      actual.set(file, readlinkSync(path.join(root, file)));
    } catch {
      actual.set(file, null);
    }
  }

  return actual;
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
  const inventory: FileSize[] = [];
  const markdown = new Map<string, string>();

  for (const file of tracked) {
    if (!inInstructionScope(file)) continue;
    const source = readRepoFile(root, file);
    const bytes = Buffer.byteLength(source);
    inventory.push({
      bytes,
      file,
      kind: classifyInstructionFile(file),
    });
    markdown.set(file, source);
  }

  inventory.sort(
    (left, right) =>
      right.bytes - left.bytes || left.file.localeCompare(right.file),
  );

  const seeds = ALWAYS_ON_FILES.filter((file) => markdown.has(file));
  const reached = citationClosure(markdown, seeds);
  const uncited = inventory.filter((entry) => !reached.has(entry.file));
  const uncitedDocs = uncited.filter(
    (entry) => entry.kind !== 'skill' && entry.kind !== 'product-prompt',
  );
  const uncitedSkillNames = new Set<string>();

  for (const entry of uncited) {
    const skill = skillDirectory(entry.file);
    if (skill) uncitedSkillNames.add(skill);
  }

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

  violations.push(...mismatchedSymlinks(readSymlinks(root)));

  return {
    alwaysOnBytes,
    citation: {
      inScope: inventory.length,
      reached: reached.size,
      uncitedDocs,
      uncitedSkills: [...uncitedSkillNames].sort(),
    },
    inventory,
    violations,
  };
}

export function renderReport(audit: InstructionAudit): string {
  const byKind = new Map<InstructionKind, { bytes: number; count: number }>();

  for (const entry of audit.inventory) {
    const current = byKind.get(entry.kind) ?? { bytes: 0, count: 0 };
    current.bytes += entry.bytes;
    current.count += 1;
    byKind.set(entry.kind, current);
  }

  const kindLines = [...byKind.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([kind, totals]) => `| ${kind} | ${totals.count} | ${totals.bytes} |`);

  const uncitedDocLines = audit.citation.uncitedDocs
    .slice(0, 40)
    .map((entry) => `- ${entry.file} (${entry.bytes} bytes, ${entry.kind})`);

  const lines = [
    `# Agent instruction audit`,
    ``,
    `## Pre-registered prune rule`,
    ``,
    PRUNE_RULE,
    ``,
    `## Ablation`,
    ``,
    `Medians out of 20: A ${ABLATION_MEDIANS.A}, B ${ABLATION_MEDIANS.B}, C ${ABLATION_MEDIANS.C}. Kept: ${keptConditions(ABLATION_MEDIANS).join(', ')}.`,
    `Pruned and held out: ${PRUNED_PATHS.join(', ')}.`,
    ``,
    `## Always-on bytes`,
    ``,
    `${audit.alwaysOnBytes} measured, ceiling ${ALWAYS_ON_BYTE_CEILING}.`,
    ``,
    `## Inventory by file role`,
    ``,
    `| Role | Files | Bytes |`,
    `| --- | ---: | ---: |`,
    ...kindLines,
    ``,
    [
      `Citation closure reached ${audit.citation.reached} of`,
      `${audit.citation.inScope} in-scope files from the always-on seeds.`,
      'This is link reachability, not a transcript of files an agent opened.',
    ].join(' '),
    ``,
    `## Not linked from the always-on closure`,
    ``,
    `Uncited docs (first ${uncitedDocLines.length} of ${audit.citation.uncitedDocs.length}):`,
    ...uncitedDocLines,
    ``,
    `Uncited skills (${audit.citation.uncitedSkills.length}; loaded by description match, not by a markdown link):`,
    ...audit.citation.uncitedSkills.map((skill) => `- ${skill}`),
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
